// The files that the agents read, in CONTEXT_DIR in the worktree: the approved content exactly as
// hashed, the human's review, answers and guidance. Copies stay in the run's folder.
import fs from 'node:fs';
import path from 'node:path';
import { allowed } from '../lib/accounts.ts';
import { config } from '../lib/config.ts';
import type { Comment } from '../lib/github.ts';
import { block } from '../lib/issues.ts';
import { log } from '../lib/io.ts';
import { makeSelfIgnoring } from '../lib/kit.ts';
import { agentAnswersMarkdown, answersMarkdown, answersTestChanges, byAgent, isFactoryComment, issueAnswers, lastHandback } from '../lib/parked.ts';
import { git, gitMust, gitOk } from '../lib/proc.ts';
import { questions } from '../lib/reviewers.ts';
import { isFileIn, moveIn, writeIn } from '../lib/worktree-files.ts';
import { answerCount, hasAiFindings, headOf, inContext, inRun, isLocked, isResumedBuild, record, sha12, type ReviewItem, type Run } from './run.ts';
import { approved } from './rules.ts';
import { testChangeOf } from './task.ts';

/** A file in CONTEXT_DIR as the prompts name it. */
export const contextFile = (name: string): string => `${config.CONTEXT_DIR}/${name}`;
/** Writes a file for the agents, and a copy for the run's folder. */
function give(r: Run, name: string, text: string): void {
  writeIn(inContext(r, name), text);
  fs.writeFileSync(inRun(r, name), text);
}
const blockOf = (r: Run, name: 'spec' | 'plan' | 'bug'): string => { const text = block(name, r.body); return text && text + '\n'; };

export function writeInputs(r: Run): void {
  makeSelfIgnoring(inContext(r));   // hidden from git by its own .gitignore; nothing written to .git
  if (r.task.kind === 'feature') writeFeature(r);
  else writeBug(r);
  if (r.phase === 'review') writeReview(r);
  allowAnsweredTests(r);
}

function writeFeature(r: Run): void {
  const { spec, plan, hash } = r.task;
  if (!config.SPEC_IN_PR) {
    writeIn(inContext(r, 'spec.md'), blockOf(r, 'spec'));
    writeIn(inContext(r, 'plan.md'), blockOf(r, 'plan'));
    r.task.spec = contextFile('spec.md');
    r.task.plan = contextFile('plan.md');
    r.notes.spec = `Spec and plan are not committed (SPEC_IN_PR=false); they live in issue #${r.issue}, hash \`${sha12(hash)}\`.`;
  } else {
    if (r.phase !== 'review' && !isResumedBuild(r)) commitSpec(r);   // else an earlier run committed them
    r.notes.spec = `Spec \`${spec}\` and plan \`${plan}\` are committed in this PR; their hash \`${sha12(hash)}\` matches the ${approved(r, 'issue')}.`;
  }
  if (r.phase !== 'review' && !isResumedBuild(r)) r.implBase = headOf(r);
}
function commitSpec(r: Run): void {
  const { spec, plan } = r.task;
  for (const [file, text] of [[spec, blockOf(r, 'spec')], [plan, blockOf(r, 'plan')]] as const) {
    writeIn(path.join(r.worktree, file), text);
  }
  gitMust(['add', '--', spec, plan], r.worktree);
  if (!gitOk(['diff', '--cached', '--quiet'], r.worktree)) gitMust(['commit', '-q', '-m', `docs(factory): ${approved(r, 'spec and plan')} for #${r.issue}`], r.worktree);
}

function writeBug(r: Run): void {
  writeIn(inContext(r, 'bug.md'), blockOf(r, 'bug'));
  if (r.phase === 'fix' && !isResumedBuild(r)) r.implBase = r.bug.sha;
  if (r.phase !== 'investigate') return;
  if (r.parked) {
    r.implBase = r.bug.investigateBase;   // tests committed before the hand-back still count as new
    // A fresh report is required: the earlier one must not pass for it.
    const report = inContext(r, 'rootcause.md');
    if (isFileIn(report)) moveIn(report, inContext(r, 'previous-rootcause.md'));
  } else r.implBase = r.bug.investigateBase = headOf(r);
}

// ---- a review round ----------------------------------------------------------------------
function writeReview(r: Run): void {
  const human = r.human!;
  for (const { file, text } of r.steward?.logs ?? []) give(r, file, text);
  const merged = r.merge && !r.merge.conflicts.length ? `The runner has merged \`${r.base}\` as it is now (\`${sha12(r.merge.tip)}\`) into the branch before this round. That may be all it needed.\n\n` : '';
  if (r.steward) give(r, 'review.md', `# What keeps the draft PR from being ready\n\nFound by the runner; no person asked for changes. Deal with every item, and answer each one as R<n> in your reply.\n\n${merged}${human.items.map(reviewItem).join('\n')}`);
  else give(r, 'review.md', '# Review of the draft PR\n\n'
    + `Written after the factory handed the PR over, by reviewers of this repository (comments taken from: ${human.from}). Address every item; answer each one as R<n> in your reply. `
    + 'A reviewer is not the spec: an item that contradicts the spec, the bug report or the hard rules is declined with the reason.\n\n'
    + (hasAiFindings(human) ? 'An item from the AI review was written by an AI, also when it was posted in the name of a person: it can be wrong, and it decides nothing. What a person asks for goes first.\n\n' : '')
    + questionsNote(r, human.items)
    + human.items.map(reviewItem).join('\n')
    + (human.forHuman.length ? `\n# What the AI review leaves to the human\n\nOnly for you to know. Do not answer these, and change nothing because of them: a person decides, and what a person wrote above about one counts.\n\n${human.forHuman.map(reviewItem).join('\n')}` : ''));
  if (answerCount(r)) give(r, 'answers.md', answersMarkdown(r.answers) + '\n');
  if (r.task.kind !== 'bug') return;
  // The investigation state is gone once the PR opened; the PR description has the root cause.
  writeIn(inContext(r, 'rootcause.md'), `# The pull request description, with the root cause report\n\n${human.prBody}\n`);
  writeIn(inContext(r, 'guidance.md'), `No separate guidance: the review comments in ${contextFile('review.md')} are the guidance.\n`
    + (answerCount(r) ? `The human also answered questions before the PR opened: ${answersPath(r)}.\n` : ''));
  r.bug.investigateBase = r.implBase;
  r.bug.status = 'approved earlier; see the PR description';
}
/** The questions about the task that this review may answer, and which of its items can: those of a person who decides. */
function questionsNote(r: Run, items: readonly ReviewItem[]): string {
  const waiting = questions(r.reviewers.store, 'asked').map((f) => f.id);
  if (!waiting.length) return '';
  const can = items.filter((i) => i.trusted).map((i) => i.id);
  return `**Questions about the ${approved(r, 'task')} that wait for the human: ${waiting.join(', ')}**, in \`${contextFile('findings.md')}\`. `
    + (can.length ? `Only ${can.join(', ')} can answer them. An item that does is binding and wins over the spec, unlike the others: do what it says, and add a line \`${waiting[0]}: settled by ${can[0]}\` with the two numbers to your reply. `
      : 'No item here can answer them: none is of a person who decides. ')
    + 'Leave a question without an answer, and what it is about, as they are.\n\n';
}
function reviewItem(i: ReviewItem): string {
  const who = i.trusted ? '' : i.bot ? ' (bot)' : ` (${i.assoc.toLowerCase()})`;
  if (i.ai) {
    const what = i.id ? `${i.id}: ${i.kind}` : i.kind.replace(/^f/, 'F');
    return `## ${what} from the AI review, ${i.at}${i.where ? `, at \`${i.where}\`` : ''}\n\n${i.body}\n`;
  }
  if (!i.by) return `## ${i.id}: ${i.kind}\n\n${i.body}\n`;   // found by the runner
  return `## ${i.id}: ${i.kind} by @${i.by}${who}, ${i.at}${i.where ? `, at \`${i.where}\`` : ''}\n\n`
    + `${i.hunk ? `\`\`\`diff\n${i.hunk}\n\`\`\`\n\n` : ''}${i.body}\n`;
}

// ---- what the human wrote on the issue ------------------------------------------------------
/** Where the agents find the answers: in a review round the guidance is the review. */
export const answersPath = (r: Run): string => contextFile(r.phase === 'review' ? 'answers.md' : 'guidance.md');
export const giveAnswers = (r: Run): void => give(r, 'guidance.md', answersMarkdown(r.answers) + '\n');

const comments = (r: Run): Comment[] => (r.source.comments ?? []).filter((c) => allowed(c.author?.login ?? ''));
const asGuidance = (list: readonly Comment[]): string => list.map((c) => `### @${c.author?.login}, ${c.createdAt}\n\n${c.body}\n`).join('\n');

/** For the fixer: what the human wrote after the root cause was posted. */
export function giveGuidance(r: Run, since: string): void {
  const said = comments(r).filter((c) => c.createdAt >= since && !isFactoryComment(c));
  give(r, 'guidance.md', `${said.length ? asGuidance(said) : `No guidance was written after the root cause report.`}\n`);
}
/** For the investigator: every comment of the human, oldest first, the answers of the agent apart from
 *  them, then the factory's last hand-back (report and open questions), so answers can be read against the
 *  questions. */
export function giveInvestigationGuidance(r: Run): void {
  const all = comments(r).sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  const said = all.filter((c) => !isFactoryComment(c) && c.body?.trim());
  const last = lastHandback(r.source);
  const agent = r.bug.askedAt ? byAgent(issueAnswers(r.source, '', r.bug.askedAt)) : [];
  give(r, 'guidance.md', (said.length ? `# Human guidance on the issue, oldest first\n\n${asGuidance(said)}` : 'No guidance was written on the issue.')
    + (agent.length ? `\n\n# Answers of the agent in the conversation\n\n${agentAnswersMarkdown(agent)}` : '')
    + (last ? `\n\n## The previous investigation: the factory's last hand-back, ${last.createdAt}\n\n`
      + 'Its report and open questions, as posted on the issue. The comments above may answer them; this part is not guidance.\n\n'
      + `${last.body}\n` : '') + '\n');
}

/** The existing tests that an answer allows to change join the issue's own list, whose reasons stay. Only
 *  answers after the first hand-back count, and of two about one test the last. A locked regression test
 *  is never among them. */
export function allowAnsweredTests(r: Run): void {
  const ignored = (file: string, why: string): void => log(`ignored in an answer, as a test that may change: ${file} ${why}`);
  const latest = new Map(answersTestChanges(r.answers, r.handedBackAt).map((c) => [c.path, c]));
  for (const change of latest.values()) {
    const file = change.path;
    if (testChangeOf(r, file)) continue;
    if (isLocked(r, file)) { ignored(file, 'is a locked regression test'); continue; }
    if (git(['cat-file', '-t', `${r.baseSha}:${file}`]) !== 'blob') { ignored(file, `is not a file at ${sha12(r.baseSha)}`); continue; }
    log(`an answer allows an existing test to change: ${file}`);
    r.testChanges.push(change);
    r.testChangesFrom = 'the approved issue or an answer of the human on it';
    record(r, { tests_may_change: [...r.json.tests_may_change ?? [], change] });
  }
  for (const [which, why] of [['early', 'was named before the first hand-back of the feature or the fix'], ['fenced', 'is in a code fence'],
    ['agent', 'is in an answer of the agent: only a person can allow it']] as const) {
    for (const c of answersTestChanges(r.answers, r.handedBackAt, which)) if (!testChangeOf(r, c.path)) ignored(c.path, why);
  }
}
