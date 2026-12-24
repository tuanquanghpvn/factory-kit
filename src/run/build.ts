// Phase 2 of a bug, a feature, a goal and a review round: build, check, let the reviewers read it and the tester
// try it, verify.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../lib/config.ts';
import { isFile } from '../lib/files.ts';
import { log } from '../lib/io.ts';
import { byAgent } from '../lib/parked.ts';
import { principlesAt, principlesNote } from '../lib/principles.ts';
import { addNotes, findingsAsked, openFindings, reviewerNames } from '../lib/reviewers.ts';
import { linesOf, sanitizeAgentText } from '../lib/text.ts';
import { writeIn } from '../lib/worktree-files.ts';
import { agentTurn, checkBudget, prompt, recordRound, statusOf, stopBuild } from './agent.ts';
import { checkGoal, pursue } from './attempts.ts';
import { checkBuild, fix, isFatal, passes, stopWhenFatal } from './checks.ts';
import { carryFindings, committedSinceReview, giveFindings, recordFindings, verifierNote } from './findings.ts';
import { handBack } from './handback.ts';
import { answersPath, contextFile, giveAnswers, giveGuidance } from './inputs.ts';
import { measureLine } from './journal.ts';
import { passTitle, reviewersDue, reviewPass, verify } from './review.ts';
import { FINAL_IMPLEMENT } from './rules.ts';
import { stewardNote } from './steward.ts';
import { testerDue, tryApp } from './tester.ts';
import { answerCount, bugDir, inContext, inRun, inWorktree, isResumedBuild, lastLine, parkedDir, record, sha12, step, uncommitted, type HumanReview, type Run } from './run.ts';

export interface Build {
  role: 'implementer' | 'fixer';
  firstPrompt: string; verifyPrompt: string;
  inputs: string;           // what the agent reads, in words
  reviewerInputs: string;   // the same for the reviewers, and the turns that answer them
  method: string;           // how saved work goes on
  values: Record<string, string>;   // for every prompt of this phase, and the PR
  notes: string;            // the agent's own account, for the PR
  verdict: string;          // the verifier's report, for the PR
}

/** The human's answers as an input, in words; the file itself says what the agent's are worth. */
const answersInput = (r: Run, file: string): string =>
  `the human's answers on the issue \`${file}\`, binding for what they answer${byAgent(r.answers).length ? ' (an answer of the agent in it only repeats the source it names)' : ''}`;

/** Ends the run when the change is not accepted within its rounds. */
export async function build(r: Run): Promise<Build> {
  const b = r.phase === 'review' ? planAnswers(r, r.human!) : r.phase === 'fix' ? planFix(r) : r.phase === 'goal' ? planAttempts(r) : planFeature(r);
  r.agent.role = b.role;
  log(`principles on the base commit: ${principlesAt(r.baseSha, r.worktree).map((p) => `${p.role} (${p.path})`).join(', ') || 'none'}`);
  b.values['PRINCIPLES_NOTE'] = principlesNote(b.role, r.baseSha, r.worktree);
  if (isResumedBuild(r)) continueWork(r, b);
  if (r.phase === 'review') carryFindings(r);
  noteAnswers(r);
  r.agent.feedback = '';
  giveFindings(r);
  for (r.round = 1; r.round <= r.roundLimit; r.round++) {
    const next = await oneRound(r, b);
    if (next === 'accepted') return b;
    r.turn = next;
    if (next === 'findings') { r.roundLimit++; r.reviewTurns++; }
  }
  return handBack(r, `Not accepted after ${r.roundLimit} round(s). The last findings were:\n\n${r.agent.feedback}`, 'rounds_exhausted');
}

// ---- what each phase starts with --------------------------------------------------------------
const bugValues = (r: Run): Record<string, string> => ({
  BUG_PATH: contextFile('bug.md'), ROOTCAUSE_PATH: contextFile('rootcause.md'), GUIDANCE_PATH: contextFile('guidance.md'),
  ROOTCAUSE_STATUS: r.bug.status, LOCKED_TESTS: lockedList(r) || 'none', INVESTIGATE_BASE: r.bug.investigateBase,
});
const lockedList = (r: Run): string => r.bug.locked.map((t) => `\`${t}\``).join(', ');
const featureValues = ({ task }: Run): Record<string, string> => ({ SPEC_PATH: task.spec, PLAN_PATH: task.plan, EXEC_SKILL: task.skill });

function planFeature(r: Run): Build {
  const inputs = `the spec \`${r.task.spec}\` and the plan \`${r.task.plan}\``;
  return {
    role: 'implementer', firstPrompt: 'feature-implement.md', verifyPrompt: 'verify-feature.md', inputs, reviewerInputs: inputs, notes: '', verdict: '',
    values: featureValues(r),
    method: `Continue the plan from its first unfinished task, with the \`superpowers:${r.task.skill}\` skill. The human already chose this execution method; do not ask again. If superpowers skills are not available, execute the plan task by task yourself.`,
  };
}

function planFix(r: Run): Build {
  writeIn(inContext(r, 'rootcause.md'), fs.readFileSync(path.join(bugDir(r), 'rootcause.md')));
  const guidance = `\`${contextFile('guidance.md')}\``;
  let inputs = `the bug report \`${contextFile('bug.md')}\`, the root cause report \`${contextFile('rootcause.md')}\``;
  if (isResumedBuild(r)) { /* the answers are the guidance: continueWork */ }
  else if (answerCount(r)) {   // they go on to what was written after the root cause
    giveAnswers(r);
    inputs += `, ${answersInput(r, contextFile('guidance.md'))}`;
  } else {
    giveGuidance(r, r.bug.at);
    inputs += `, the guidance ${guidance}`;
  }
  inputs += `; the locked regression tests ${lockedList(r)} must pass unchanged`;
  const values = bugValues(r);
  if (isResumedBuild(r)) values['TEST_RULE'] = `Do not modify the locked regression tests ${lockedList(r)}. ${r.notes.testRule}`;   // as prompts/bug-fix.md says
  return {
    role: 'fixer', firstPrompt: 'bug-fix.md', verifyPrompt: 'verify-bug.md', inputs, reviewerInputs: inputs, values, notes: '', verdict: '',
    method: 'Continue the fix with `superpowers:systematic-debugging`, Phase 4, steps 2 to 5: a single fix at the root cause, no bundled refactoring, with the locked regression tests as your failing tests. '
      + 'If a fix does not work, return to the evidence before trying another. After three more failed fixes, stop (`blocked`, with a reason that starts with `architecture:`): the skill treats that as an architecture question for the human. Remove any temporary logging before you finish.',
  };
}

const goalValues = (r: Run): Record<string, string> => ({
  GOAL_PATH: contextFile('goal.md'), JOURNAL_PATH: contextFile('journal.md'), GUIDANCE_PATH: contextFile('guidance.md'),
  LOCKED_FILES: lockedList(r) || 'no file was named', MEASURE_COMMAND: r.task.goal?.command ?? '', MEASUREMENT_STATUS: r.bug.sha ? r.bug.status : 'there before this work',
});

function planAttempts(r: Run): Build {
  const values = goalValues(r);
  const inputs = `the goal \`${values['GOAL_PATH']}\` and every attempt so far \`${values['JOURNAL_PATH']}\`; what measures it (${values['LOCKED_FILES']}) must stay as it is`;
  let guidance = '';
  if (r.bug.sha || isResumedBuild(r)) {
    if (isResumedBuild(r) || answerCount(r)) giveAnswers(r);
    else giveGuidance(r, r.bug.at);
    guidance = `- What the human wrote on the issue, binding for what it answers: \`${contextFile('guidance.md')}\``;
  }
  if (isResumedBuild(r)) values['TEST_RULE'] = `Do not change what measures the goal: ${values['LOCKED_FILES']}. ${r.notes.testRule}`;
  return {
    role: 'implementer', firstPrompt: 'goal-attempt.md', verifyPrompt: 'verify-goal.md', inputs, reviewerInputs: inputs, notes: '', verdict: '',
    values: { ...values, GUIDANCE_NOTE: guidance },
    method: 'The attempts at the goal are over: try no new one. Deal with the findings that stopped the work, and keep the gain: the runner measures again.',
  };
}

function planAnswers(r: Run, human: HumanReview): Build {
  const bug = r.task.kind === 'bug';
  const goal = r.task.kind === 'goal';
  const review = contextFile('review.md');
  const locked = lockedList(r);
  let whatFor = bug
    ? `a fix for the bug in \`${contextFile('bug.md')}\` (root cause in the PR description: \`${contextFile('rootcause.md')}\`)${locked && `; the regression tests ${locked} stay locked`}`
    : goal ? `the goal \`${contextFile('goal.md')}\` (every attempt is in the PR description: \`${contextFile('journal.md')}\`); what measures it (${locked || 'no file was named'}) stays locked, and the runner measures again before it pushes`
    : `the spec \`${r.task.spec}\` and the plan \`${r.task.plan}\``;
  if (answerCount(r)) whatFor += `; and ${answersInput(r, answersPath(r))}`;
  const points = r.steward ? 'what keeps the PR from being ready,' : 'the review comments';
  r.notes.testRule += ` Test files this PR added (absent at \`${sha12(r.baseSha)}\`) may be changed where the ${r.steward ? 'points below ask' : 'review asks'}.`;
  r.notes.review = r.steward ? `${stewardNote(r)} What was found is in \`${review}\`, and the author's one-line response to each item in \`${contextFile('review-responses.md')}\`. Nothing may change beyond that. `
    + `Review the whole PR (\`git diff ${r.implBase}..HEAD\`), not only this round (\`git diff ${human.head}..HEAD\`).`
    : `**This change addresses the human's review of the draft PR.** Their comments are in \`${review}\`, and the author's one-line response to each in \`${contextFile('review-responses.md')}\` (the only part of the author's account you get, so you can judge what was declined). `
    + 'Also check: every item marked fixed is actually fixed, correctly, with a test where behavior changed; every item declined has a sound technical reason, and a weak reason for not doing what the human asked is `[important]`; nothing changed beyond what the comments ask. '
    + `Review the whole PR (\`git diff ${r.implBase}..HEAD\`), not only this round (\`git diff ${human.head}..HEAD\`).`;
  return {
    role: bug ? 'fixer' : 'implementer', firstPrompt: r.steward ? 'keep-ready.md' : 'address-review.md', verifyPrompt: bug ? 'verify-bug.md' : goal ? 'verify-goal.md' : 'verify-feature.md', notes: '', verdict: '', method: '',
    inputs: `${points} \`${review}\` (answer each as R<n>), and ${whatFor}`,
    reviewerInputs: `${points} \`${review}\`, and ${whatFor}`,   // not theirs to answer
    values: { ...(bug ? bugValues(r) : goal ? goalValues(r) : featureValues(r)), WHAT_FOR: whatFor, REVIEW_PATH: review, PR_URL: r.pr, REVIEW_HEAD: human.head },
  };
}

/** The first prompt of saved work: where it stands, why it stopped and what the human said since. */
function continueWork(r: Run, b: Build): void {
  const { PARKED_RUN: run, PARKED_REASON: reason, PARKED_AT: at } = r.parked!;
  const guidance = contextFile('guidance.md');
  giveAnswers(r);
  for (const to of [inContext(r, 'handback.md'), inRun(r, 'handback.md')]) writeIn(to, fs.readFileSync(path.join(parkedDir(r), 'reason.md')));
  b.inputs = b.reviewerInputs = `${b.inputs}; ${answersInput(r, guidance)}`;
  log(`answers on the issue since the first hand-back: ${answerCount(r)}`);
  const agents = byAgent(r.answers).length;
  record(r, { resumed: { run, reason, answers: answerCount(r), ...(agents ? { by_agent: agents } : {}) } });
  // With .resumed: from here on the findings of that run are this one's (factory history stats).
  if (isFile(r.reviewers.store)) recordFindings(r);
  const range = `${r.implBase}..HEAD`;
  const older = Number(inWorktree(r, ['rev-list', '--count', range])) - 30;
  b.firstPrompt = 'resume.md';
  // COMMITS last: nothing is filled in inside a commit message.
  b.values = { ...b.values, INPUTS: b.inputs, GUIDANCE_PATH: guidance, HANDBACK_PATH: contextFile('handback.md'), METHOD: b.method, TREE_NOTE: r.treeNote,
    PARKED_AT: at, STOPPED_WHY: `reason: \`${reason}\``, FINAL_LINES: FINAL_IMPLEMENT,
    COMMITS: (inWorktree(r, ['log', '--oneline', '-n', '30', range]) ?? '') + (older > 0 ? `\n... and ${older} older commit(s) not shown` : '') };
}

/** What the reviewers and the verifier have to know about the human's answers. */
function noteAnswers(r: Run): void {
  if (!answerCount(r)) return;
  const over = r.task.kind === 'bug' ? 'the bug report and the root cause report'
    : r.task.kind === 'goal' ? 'the text of the goal (never over its target, measurement and limits)'
    : r.task.contract ? 'the spec, the plan and the task contract with its acceptance criteria' : 'the spec and the plan';
  const agents = byAgent(r.answers).length;
  if (agents) {
    r.notes.review += `${r.notes.review && '\n\n'}**The agent in the conversation answered questions while this was built, not a person** (${agents}, marked in \`${answersPath(r)}\`). `
      + `Such an answer is no decision: it may only repeat the source it names and quotes, and it wins over nothing. Compare it with ${over}: work that follows an answer which goes beyond its source, or against them, is \`[important]\`. It allows no existing test to change.`;
  }
  if (agents === answerCount(r)) return;
  r.notes.review += `${r.notes.review && '\n\n'}**The human answered questions while this was built.** What the factory asked on the issue, and what the human wrote there, is in \`${answersPath(r)}\`. `
    + `The answers are binding, and win over ${over} where they answer something: work that follows an answer is not a deviation, and work that goes against one is \`[important]\`. `
    + 'An answer cannot allow changes to protected paths, locked tests or existing tests not named below: not following it there is right. The questions are only context.';
}

// ---- one round -------------------------------------------------------------------------------
/** What comes after it: nothing, or a turn for the findings of the checks, the tester or the verifier (revise), or
 *  for those of the reviewers. */
async function oneRound(r: Run, b: Build): Promise<'accepted' | 'revise' | 'findings'> {
  const n = r.round;
  await step(r, `7.${n} ${b.role} (round ${n}/${r.roundLimit})`);
  // The attempts at a goal are many turns, each one judged by itself.
  const pursued = r.phase === 'goal' && r.turn === 'first' ? await pursue(r, b) : '';
  const call = pursued ? null : await agentTurn(r, b.role, turnPrompt(r, b), inRun(r, `${b.role}-${n}.json`));
  const line = call ? lastLine(call.result, 'FACTORY_IMPLEMENT:') : `FACTORY_IMPLEMENT: status=${pursued}`;
  if (call) log(`  ${line || 'no FACTORY_IMPLEMENT line'}`);
  if (call && line.includes('status=blocked')) stopBuild(r, call, line);
  // With reviewers most changes take several turns, and a later reply is only about its own: the earlier
  // notes stay above it.
  if (call) b.notes = b.notes && (reviewerNames().length || r.phase === 'goal') ? addNotes(b.notes, n, r.agent.summary) : r.agent.summary;

  await step(r, `8.${n} deterministic checks`);
  if (r.turn === 'findings' && !committedSinceReview(r) && !uncommitted(r)) {
    log('  nothing changed: the checks of this commit stand');
    r.checks = { ...r.checks, result: 'pass', categories: [], report: '' };
  } else await checkBuild(r);
  await checkGoal(r);
  if (!isFatal(r.checks)) checkAnswers(r);
  if (r.human && call) checkReviewAnswers(r, r.human, call.result);
  recordRound(r, statusOf(line) || 'none');
  stopWhenFatal(r);
  if (!passes(r.checks)) {
    log('  not accepted; feeding the findings back');
    r.agent.feedback = r.checks.report;
    return 'revise';
  }

  if (reviewersDue(r)) {
    await step(r, `8b.${n} reviewers (${passTitle(r)}): ${config.REVIEWERS}`);
    await reviewPass(r, b.reviewerInputs);
    checkBudget(r);
    const open = openFindings(r.reviewers.store);
    if (open.length) { log(`  to be answered: ${open.join(' ')}`); return 'findings'; }
  }

  if (testerDue(r)) {
    await step(r, `8c.${n} tester`);
    const failed = await tryApp(r);
    if (failed) r.agent.feedback = failed;   // a hand-back saves it for the next run
    checkBudget(r);
    if (failed) { log('  not accepted; feeding the findings back'); return 'revise'; }
  }

  await step(r, `9.${n} fresh verifier`);
  const verdict = await verify(r, b.verifyPrompt, { ...b.values, GATES_LINE: r.checks.gates, PROOF_LINE: r.checks.proof, DIFF_STATS: r.checks.diff,
    REPRO_LINE: r.bug.repro, MEASURE_LINE: r.task.goal ? measureLine(r) : '', PRINCIPLES_NOTE: principlesNote('verifier', r.baseSha, r.worktree), REVIEW_NOTE: verifierNote(r), ACCOUNT_EXCEPT: findingsAsked(r.reviewers.store) ? ', except the answers to the reviewers\' findings' : '' });
  b.verdict = verdict.findings;
  r.json.rounds.at(-1)!.verdict = verdict.accepted ? 'accepted' : 'rejected';
  record(r);
  if (!verdict.accepted) r.agent.feedback = `An independent verifier rejected the change. Its findings:\n\n${verdict.findings}`;
  checkBudget(r);   // a hand-back saves the feedback for the next run
  return verdict.accepted ? 'accepted' : 'revise';
}

function turnPrompt(r: Run, b: Build): string {
  const name = `${b.role}-${r.round}.prompt.md`;
  if (r.turn === 'first') return prompt(r, b.firstPrompt, name, b.values);
  if (r.turn === 'findings') return prompt(r, 'address-findings.md', name, { ...b.values, INPUTS: b.reviewerInputs, FINAL_LINES: FINAL_IMPLEMENT });
  return prompt(r, 'revise.md', name, { ...b.values, ROUND: r.round, FEEDBACK: r.agent.feedback, INPUTS: b.inputs,
    GATE_NOTE: ' until it reads `status=GREEN`', FINAL_LINES: FINAL_IMPLEMENT });
}

/** Every finding of the reviewers that asks for an answer has one. */
function checkAnswers(r: Run): void {
  const open = openFindings(r.reviewers.store);
  if (open.length) {
    fix(r.checks, 'findings_unanswered', `Answer every finding in \`${contextFile('findings.md')}\` in your reply, one line each (\`F1: fixed — ...\`, \`F2: declined — <reason>\`). "fixed" needs a commit. Missing: ${open.join(' ')}.`);
  }
}
/** Every review item gets an answer: fixed, declined (with the reason) or answered. The latest one counts:
 *  a turn that answers the reviewers need not repeat them. */
function checkReviewAnswers(r: Run, human: HumanReview, reply: string): void {
  for (const l of linesOf(reply)) {
    const m = /^(R[0-9]+): ((?:fixed|declined|answered)(?: .*)?)$/.exec(l);
    if (m) human.answers.set(m[1]!, m[2]!);
  }
  if (human.answers.size) {
    writeIn(inContext(r, 'review-responses.md'), sanitizeAgentText([...human.answers].map(([id, text]) => `${id}: ${text}`).join('\n')) + '\n');
  }
  const missing = human.items.filter((i) => !human.answers.has(i.id)).map((i) => i.id);
  if (missing.length && !isFatal(r.checks)) {
    fix(r.checks, 'review_items_unanswered', `Answer every review item in your reply, one line each (\`R1: fixed — ...\`, \`R2: declined — <reason>\`, \`R3: answered — ...\`). Missing: ${missing.join(' ')}.`);
  }
}
