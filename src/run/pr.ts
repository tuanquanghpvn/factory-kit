// The end of an accepted change: the draft pull request, or the answers on the one that was reviewed.
import fs from 'node:fs';
import { config } from '../lib/config.ts';
import { readJson, remove } from '../lib/files.ts';
import { replaceResult } from '../lib/goal.ts';
import { gh, ghMust, viewPr } from '../lib/github.ts';
import { exit, log, say } from '../lib/io.ts';
import { fcmd, inData, LABEL } from '../lib/kit.ts';
import { notify } from '../lib/news.ts';
import { answersForPr, byAgent, dropParked, issueAnswers } from '../lib/parked.ts';
import { gitMust, run } from '../lib/proc.ts';
import { finishSaved } from '../lib/saved.ts';
import { findingsForPr, readPasses } from '../lib/reviewers.ts';
import type { RunJson } from '../lib/run-json.ts';
import { trialForPr } from '../lib/tester.ts';
import { conventionalTitle, detailsBlock, fence, replaceRegion, sanitizeAgentText, scrubSecrets } from '../lib/text.ts';
import { prompt } from './agent.ts';
import type { Build } from './build.ts';
import { recordApprovedChanges } from './checks.ts';
import { passesFile } from './findings.ts';
import { handBack } from './handback.ts';
import { responseMark } from '../steward/people.ts';
import { goalSection, measureLine, measuredHead, reviewedResult, roundLine } from './journal.ts';
import { endLabel, sayMove, type Ended } from './labels.ts';
import { sharedPictures } from './pictures.ts';
import { openPrs } from './plan.ts';
import { notPushed, stewardReply, stillWanted } from './steward.ts';
import { summaryRegion } from './summary.ts';
import { answerCount, bugDir, headOf, inContext, inRun, outcome, record, removeWorktree, sha12, step, stopPoint, textOf, type HumanReview, type Run } from './run.ts';

const reviewersSection = (r: Run): string => findingsForPr(r.reviewers.store, readPasses(passesFile(r)), headOf(r));
/** Can push its pictures (PR_PICTURES): once for a pull request or an answer. */
const testerSection = (r: Run): string => (r.tester.trial ? trialForPr(r.tester.trial, sharedPictures(r, r.tester.trial)) : '');
const markVerified = (r: Run): boolean => gh(['pr', 'edit', r.pr, '--add-label', LABEL.verified], { stderr: 'drop' }) !== null;
/** GitHub shows that it is the human's turn. A stop that comes meanwhile hands the issue back, and the
 *  next run finishes. */
async function toReview(r: Run): Promise<Ended> {
  await stopPoint(r);
  // After a round of the steward it waits for the same review as before: with the label put on again, what
  // people wrote meanwhile would count as dealt with.
  const ended = endLabel(r, [LABEL.progress], r.steward ? null : LABEL.review);
  await stopPoint(r);
  r.stage = 'done';
  return ended;
}

/** What goes to GitHub is the commit that was measured. */
function asMeasured(r: Run): void {
  const sha = r.task.goal ? measuredHead(r) : '';
  if (sha && headOf(r) !== sha) {
    handBack(r, `The branch is at \`${sha12(headOf(r))}\`, and the runner measured and verified \`${sha12(sha)}\`: something changed it since. Nothing was pushed. Look at \`${r.worktree}\`.`, 'verifier_changed_branch');
  }
}

// ---- the draft pull request ----------------------------------------------------------------------
export async function openPr(r: Run, b: Build): Promise<void> {
  await step(r, '10. draft pull request');
  asMeasured(r);
  // A run before this one may have opened it: GitHub takes one open pull request for a branch, so that
  // one is updated. Its description goes first and the push last: with this commit on it, the next run
  // would take it for finished (r.finishOnly).
  r.pr = (openPrs(r) ?? exit(1))[0]?.url ?? '';
  const push = async (): Promise<void> => {
    gitMust(['push', '-q', 'origin', `HEAD:refs/heads/${r.branch}`], r.worktree);
    await stopPoint(r);
  };
  if (!r.pr) await push();
  recordApprovedChanges(r);
  const { title, region } = summaryRegion(r, b);
  if (title) log(`  PR title from the verifier's summary: ${title}`);
  const target = prBase(r);
  const file = inRun(r, 'pr-body.scrubbed.md');
  fs.writeFileSync(file, prBody(r, b, region, target.note));
  const fields = ['--base', target.base, '--title', conventionalTitle(({ feature: 'feat', bug: 'fix', goal: 'perf' } as const)[r.task.kind], title || r.title), '--body-file', file];
  if (r.pr) {
    log(`${r.pr} is open already: updating it`);
    ghMust(['pr', 'edit', r.pr, ...fields]);
    await stopPoint(r);
    await push();
  } else {
    r.pr = ghMust(['pr', 'create', '--draft', '--head', r.branch, ...fields]).trim();
    await stopPoint(r);
  }
  await finish(r, headOf(r), r.round - r.reviewTurns, r.checks.diff);
}

/** Where a stacked pull request goes, and what it says about that. */
function prBase(r: Run): { base: string; note: string } {
  if (!r.stackedOn) return { base: r.base, note: '' };
  const on = r.stackedPr || `\`${r.stackedOn}\``;
  // Its branch can be gone when the work waited for an answer: that pull request merged. 2: no such
  // branch; anything else is git's own trouble.
  if (r.base !== r.trunk && run('git', ['ls-remote', '--exit-code', '--heads', 'origin', `refs/heads/${r.stackedOn}`], { stderr: 'drop' }).code === 2) {
    log(`\`${r.stackedOn}\` is gone from origin: the pull request targets ${r.trunk}, and factory restack moves it there`);
    return { base: r.trunk, note: `**Stacked on ${on}**: its branch \`${r.stackedOn}\` is gone from origin, so this one targets \`${r.trunk}\`. It can show changes of that pull request too, until \`factory restack\` (the watch runs it) moves it.` };
  }
  return { base: r.base, note: `**Stacked on ${on}**: merge that pull request first. This one targets its branch \`${r.stackedOn}\` and shows only its own changes; once it merges, \`factory restack\` (the watch runs it) moves this one onto \`${r.trunk}\`.` };
}

const ANSWERS = '<!-- factory-answers -->';
const AGENT_ANSWERS = '<!-- factory-agent-answers -->';
const REVIEWERS = '<!-- factory-reviewers -->';
const TESTER = '<!-- factory-tester -->';
const GOAL = '<!-- factory-goal-result -->';

function prBody(r: Run, b: Build, region: string, stackNote: string): string {
  const { task, checks: c } = r;
  const bug = task.kind === 'bug';
  const agents = byAgent(r.answers).length;
  const answers = answerCount(r) > agents ? answersForPr(r.answers, r.issue) : null;
  const agentAnswers = agents ? answersForPr(r.answers, r.issue, 'agent', 10000) : null;
  // The reviewers' section is outside the summary region, so a review round leaves it as it is.
  const reviewers = reviewersSection(r);
  const tester = testerSection(r);
  const sections = [
    ...(answers === null ? [] : [`## Answered during the run\n\nQuestions the factory asked on #${r.issue}, and what the human wrote there.\n\n${ANSWERS}`]),
    ...(agentAnswers === null ? [] : [`## Answered by the agent, not by a person\n\nThe agent in the conversation answered these questions on #${r.issue} from what is written already. Check that each answer follows from its source.\n\n${AGENT_ANSWERS}`]),
    ...(c.approved.length ? [approvedChanges(r)] : []),
    ...(tester ? [TESTER] : []),
    ...(reviewers ? [REVIEWERS] : []),
  ];
  const file = prompt(r, `pr-body-${task.kind}.md`, 'pr-body.md', {
    ...b.values, ROUND: r.round, GATES_LINE: c.gates, PROOF_LINE: c.proof, DIFF_STATS: c.diff, REPRO_LINE: r.bug.repro,
    ...(task.goal ? { MEASURE_LINE: measureLine(r), GOAL_RESULT: GOAL } : {}),
    ORIGIN_LINE: task.origin && `\nFixes #${task.origin}`, SPEC_NOTE: r.notes.spec,
    ROOTCAUSE: bug ? sanitizeAgentText(textOf(inContext(r, 'rootcause.md'))).replace(/^#/gm, '##') : '',
    RUN_ID: r.id, RUN_DIR: r.dir, VERIFY_FINDINGS: b.verdict, IMPL_SUMMARY: b.notes || '_(none)_', SUMMARY_REGION: region,
    CONTRACT_DETAILS: task.contract ? detailsBlock(`Task contract <code>${task.contract.id}</code> (<code>${task.contract.path}</code>)`, fence(task.contract.yaml, 'yaml', 20_000)) : '',
    CONTRACT_LINE: c.contract, STACK_NOTE: stackNote, TRUNK: r.trunk, STACKED_ON: r.stackedOn,
    // Last: nothing is filled in inside a reason, which can be the human's words.
    TEST_CHANGES: sections.join('\n\n'),
  });
  // The answers, the reviewers' findings and the tester's report go in at the end: nothing is filled in or squeezed in them.
  const body = scrubSecrets(textOf(file).replace(/\n{3,}/g, '\n\n')
    .replace(/^<!-- factory-(answers|agent-answers|reviewers|tester|goal-result) -->$/gm, (mark, name) =>
      (name === 'answers' ? answers ?? mark : name === 'agent-answers' ? agentAnswers ?? mark : name === 'tester' ? tester : name === 'goal-result' ? (task.goal ? goalSection(r) : mark) : reviewers)));
  if (!answerCount(r)) return body;
  // For review rounds: the saved state is gone by then. Set here, so that a repository's own template
  // gets it too.
  const handedBack = r.handedBackAt && ` handed_back=${r.handedBackAt}`;
  const range = `${r.answersFrom}..${r.answers.findLast((s) => s.kind === 'answer')?.at ?? ''}`;
  return body.replace(/([^]*<!-- factory-pr:v1)( [^>]*?)(?= locked_tests=)/, (_, before: string, fields: string) => `${before}${handedBack}${fields} answers=${range}`);
}

function approvedChanges(r: Run): string {
  const from = r.testChangesFrom;
  return `## Existing tests changed (approved in #${r.issue})

Allowed by ${from}. Every other existing test, and every other file that configures the checks, is unchanged (checked by the runner).

| File | Change | Reason given in ${from} |
|---|---|---|
${r.checks.approved.map((a) => `| \`${a.path}\` | ${a.change} | ${a.reason.replaceAll('|', '\\|')} |`).join('\n')}`;
}

/** Everything after the pull request is open. A run that ends before the stage is "done" is continued by
 *  one that does only this (finishOpenPr). */
async function finish(r: Run, head: string, rounds: number | null, diff: string): Promise<void> {
  if (!markVerified(r)) log(`  (could not add ${LABEL.verified} to the PR)`);
  const ended = await toReview(r);
  dropParked(r.issue);
  finishSaved(r.issue, r.pr);
  record(r, { pr_url: r.pr, head_sha: head, rounds_to_accept: rounds, diff });
  outcome(r, 'pr_opened', 'none', r.pr);
  if (config.REMOVE_WORKTREE_ON_SUCCESS) removeWorktree(r);
  if (r.task.kind !== 'feature') remove(bugDir(r));
  log(`draft PR: ${r.pr}`);
  sayMove(r, ended, LABEL.review, 'review, then merge, request changes, or close.');
  notify('Factory: draft PR ready', `#${r.issue} ${r.title}`, { link: r.pr });
  say(r.pr);
}
/** For a run whose pull request the run before it had opened (r.finishOnly). */
export async function finishOpenPr(r: Run): Promise<void> {
  await step(r, '10. draft pull request');
  const p = r.parked!;
  if (issueAnswers(r.source, p.PARKED_RUN, p.PARKED_AT).some((s) => s.kind === 'answer')) {
    log(`what you wrote on the issue since is not in the pull request: say it there, and put ${LABEL.changes} on the issue`);
  }
  // How the work got there is in the run that opened it. Turns that answered reviewers do not count as
  // rounds.
  const rounds = readJson<Partial<RunJson>>(inData('runs', p.PARKED_RUN, 'run.json'))?.rounds ?? [];
  const last = rounds.at(-1);
  const count = last?.round ? last.round - rounds.filter((x) => x.turn === 'findings').length : null;
  await finish(r, p.PARKED_SHA, count, last?.diff ?? '');
}

// ---- after a review round --------------------------------------------------------------------------
export async function updatePr(r: Run, b: Build): Promise<void> {
  await step(r, '10. update the pull request');
  asMeasured(r);
  const human = r.human!;
  if (r.steward) await stillWanted(r);
  const push = run('git', ['push', '-q', 'origin', `HEAD:refs/heads/${r.branch}`], { cwd: r.worktree, ...(r.steward ? { stderr: 'keep' } : {}) });
  if (push.code !== 0) {
    await stopPoint(r);
    if (r.steward) notPushed(r, push.stderr);
    handBack(r, `Could not push to \`${r.branch}\`: it moved on origin while the factory worked (someone pushed to the PR). The PR is unchanged. To retry: \`${fcmd('release')} ${r.issue}\` (keeps the PR), then put \`${LABEL.changes}\` back.`, 'branch_moved');
  }
  await stopPoint(r);
  const reply = inRun(r, 'review-reply.md');
  fs.writeFileSync(reply, r.steward ? stewardReply(r) : scrubSecrets(reviewReply(r, human)));   // keeps its marker: never read back as review
  if (gh(['pr', 'comment', r.pr, '--body-file', reply]) === null) log('  (could not comment on the PR)');
  markVerified(r);
  updateDescription(r, b);
  const ended = await toReview(r);
  recordApprovedChanges(r);
  const count = (what: string): number => [...human.answers.values()].filter((t) => t.startsWith(what)).length;
  record(r, { head_sha: headOf(r), rounds_to_accept: r.round, diff: r.checks.diff,
    review: { items: human.items.length, fixed: count('fixed'), declined: count('declined'), answered: count('answered') } });
  outcome(r, 'pr_updated', 'none', r.pr);
  if (config.REMOVE_WORKTREE_ON_SUCCESS) removeWorktree(r);
  log(`PR updated: ${r.pr}`);
  sayMove(r, ended, LABEL.review, 'read the answers on the PR, then merge, comment again, or close.');
  notify(r.steward ? 'Factory: a pull request was repaired' : 'Factory: review addressed', `#${r.issue} ${r.title}`, { link: r.pr });
  say(r.pr);
}

function reviewReply(r: Run, human: HumanReview): string {
  const firstLine = (body: string): string => {
    const line = [...(body.split('\n')[0] ?? '')];
    return line.length > 120 ? `${line.slice(0, 117).join('')}...` : line.join('');
  };
  const items = human.items.map((i) => `- **${i.id}** ${i.kind}${i.by && ` by @${i.by}`}${i.where ? ` at \`${i.where}\`` : ''}: _${firstLine(i.body)}_\n  → ${human.answers.get(i.id) ?? 'no answer'}`);
  const evidence = `${r.checks.gates}\n${r.checks.proof}\nFACTORY_VERIFY: verdict=accepted (fresh session, round ${r.round} of ${r.roundLimit})`;
  const reviewers = [testerSection(r), reviewersSection(r)].filter(Boolean).join('\n\n');
  return `${responseMark(human.gathered, headOf(r))}\n**Factory addressed your review.**\n\n${items.join('\n')}\n\n**Evidence** (runner, not agent):\n\n${fence(evidence, 'text')}\n\n`
    + `${roundLine(r)}- Whole PR: ${r.checks.diff}\n- This round: \`${sha12(human.head)}..${sha12(headOf(r))}\`\n- Run \`${r.id}\`\n\n`
    + `If this settles your review, approve or merge as usual. If not, comment again and put \`${LABEL.changes}\` back.\n${reviewers && `\n${reviewers}\n`}`;
}

/** The description describes the PR as it is now, not as it was first opened. */
function updateDescription(r: Run, b: Build): void {
  const { region } = summaryRegion(r, b, `Updated after ${r.steward ? 'a round of the steward' : 'review'} (run \`${r.id}\`): this part describes the whole PR as it is now.`);
  const summed = replaceRegion(viewPr(r.pr, ['body'])?.body ?? '', scrubSecrets(region));
  const result = reviewedResult(r);
  const body = summed !== null && result ? replaceResult(summed, scrubSecrets(result)) : summed;
  if (body === null) { log('  the PR description has no summary region (opened by an older factory): left as it is'); return; }
  const file = inRun(r, 'pr-body.md');
  fs.writeFileSync(file, body);
  log(gh(['pr', 'edit', r.pr, '--body-file', file], { stderr: 'drop' }) !== null ? '  PR description updated' : '  (could not update the PR description)');
}
