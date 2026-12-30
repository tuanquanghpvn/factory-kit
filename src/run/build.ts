// Phase 2 of a bug, a feature and a review round: build, check, also on the current base, let the tester try it, the
// verifier judge it and the reviewers read it.
import fs from 'node:fs';
import path from 'node:path';
import { settleCommit } from '../container/container.ts';
import { config } from '../lib/config.ts';
import { isFile } from '../lib/files.ts';
import { log } from '../lib/io.ts';
import { kitFile } from '../lib/kit.ts';
import { byAgent } from '../lib/parked.ts';
import { principlesAt, principlesNote } from '../lib/principles.ts';
import { addNotes, askHuman, questions, questionText, reviewerNames, toAskHuman } from '../lib/reviewers.ts';
import { linesOf, sanitizeAgentText, withPartials } from '../lib/text.ts';
import { writeIn } from '../lib/worktree-files.ts';
import { agentTurn, checkBudget, prompt, recordRound, statusOf, stopBuild } from './agent.ts';
import { baseCheck, baseCheckDue } from './base-check.ts';
import { checkBuild, fix, isFatal, passes, stopWhenFatal } from './checks.ts';
import { askedOf, committedSinceReview, findingLines, foundNew, giveFindings, recordFindings, rejectedNote, toAnswer, verifierNote } from './findings.ts';
import { handBack } from './handback.ts';
import { answersPath, contextFile, giveAnswers, giveGuidance } from './inputs.ts';
import { passTitle, reviewersDue, reviewPass, verify } from './review.ts';
import { approved, FINAL_IMPLEMENT, FIX_CAUSE, SAME_MISTAKE, taskName, whoChose } from './rules.ts';
import { sendBack, sentBackText, type Sender } from './send-back.ts';
import { stewardNote } from './steward.ts';
import { testerDue, tryApp } from './tester.ts';
import { answerCount, bugDir, hasAiFindings, headOf, inContext, inRun, inWorktree, isResumedBuild, lastLine, parkedDir, record, sha12, step, uncommitted, type HumanReview, type Run } from './run.ts';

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

/** Ends the run when the change may not be pushed. Each turn of the agent after the first is counted (send-back.ts), so
 *  the limits end the loop. */
export async function build(r: Run): Promise<Build> {
  const b = r.phase === 'review' ? planAnswers(r, r.human!) : r.phase === 'fix' ? planFix(r) : planFeature(r);
  r.agent.role = b.role;
  log(`principles on the base commit: ${principlesAt(r.baseSha, r.worktree).map((p) => `${p.role} (${p.path})`).join(', ') || 'none'}`);
  b.values['PRINCIPLES_NOTE'] = principlesNote(b.role, r.baseSha, r.worktree);
  if (isResumedBuild(r)) continueWork(r, b);
  if (r.human) r.judgedSha = r.human.head;   // what an earlier run left open was found up to there
  noteAnswers(r);
  r.agent.feedback = '';
  giveFindings(r);
  record(r, { sent_back: { ...r.sentBack } });
  r.round = 1;
  while (await oneRound(r, b) === 'again') r.round++;
  if (r.steward && foundNew(r)) notAccepted(r);   // it pushes nothing then
  settle(r);
  return b;
}
/** What is pushed is the commit that was judged and read last, whatever a process that is left in the container still
 *  does. Not before the loop has ended: a later fix would be lost. */
function settle(r: Run): void {
  if (headOf(r) !== r.judgedSha || uncommitted(r)) {
    handBack(r, 'The branch is not at the commit that was judged last, or files were left behind after that. That should be impossible; inspect the worktree.', 'verifier_changed_branch');
  }
  settleCommit();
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
    method: `Continue the plan from its first unfinished task, with the \`superpowers:${r.task.skill}\` skill. ${whoChose(r)} already chose this execution method; do not ask again. If superpowers skills are not available, execute the plan task by task yourself.`,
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

function planAnswers(r: Run, human: HumanReview): Build {
  const bug = r.task.kind === 'bug';
  const review = contextFile('review.md');
  const locked = lockedList(r);
  let whatFor = bug
    ? `a fix for the bug in \`${contextFile('bug.md')}\` (root cause in the PR description: \`${contextFile('rootcause.md')}\`)${locked && `; the regression tests ${locked} stay locked`}`
    : `the spec \`${r.task.spec}\` and the plan \`${r.task.plan}\``;
  if (answerCount(r)) whatFor += `; and ${answersInput(r, answersPath(r))}`;
  const byAi = hasAiFindings(human);
  const points = r.steward ? 'what keeps the PR from being ready,' : 'the review comments';
  r.notes.testRule += ` Test files this PR added (absent at \`${sha12(r.baseSha)}\`) may be changed where the ${r.steward ? 'points below ask' : 'review asks'}.`;
  r.notes.review = r.steward ? `${stewardNote(r)} What was found is in \`${review}\`, and the author's one-line response to each item in \`${contextFile('review-responses.md')}\`. Nothing may change beyond that, except ${SAME_MISTAKE}. `
    + `Review the whole PR (\`git diff ${r.implBase}..HEAD\`), not only this round (\`git diff ${human.head}..HEAD\`).`
    : `**This change addresses ${byAi ? 'the review' : "the human's review"} of the draft PR.** ${byAi ? 'The comments of people and what an AI review found (each item "from the AI review") are' : 'Their comments are'} in \`${review}\`, and the author's one-line response to each in \`${contextFile('review-responses.md')}\` (the only part of the author's account you get, so you can judge what was declined). `
    + `Also check: every item marked fixed is actually fixed, correctly, with a test where behavior changed; every item declined has a sound technical reason, and a weak reason for not doing what the human asked is \`[important]\`;${byAi ? ` an item from the AI review decides nothing, and the ${approved(r, 'task')} wins over it;` : ''} nothing changed beyond what the comments ask, except ${SAME_MISTAKE}. `
    + `Review the whole PR (\`git diff ${r.implBase}..HEAD\`), not only this round (\`git diff ${human.head}..HEAD\`).`;
  return {
    role: bug ? 'fixer' : 'implementer', firstPrompt: r.steward ? 'keep-ready.md' : 'address-review.md', verifyPrompt: bug ? 'verify-bug.md' : 'verify-feature.md', notes: '', verdict: '', method: '',
    inputs: `${points} \`${review}\` (answer each as R<n>), and ${whatFor}`,
    reviewerInputs: `${points} \`${review}\`, and ${whatFor}`,   // not theirs to answer
    values: { ...(bug ? bugValues(r) : featureValues(r)), WHAT_FOR: whatFor, REVIEW_PATH: review, PR_URL: r.pr, REVIEW_HEAD: human.head },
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
/** What comes after it: another turn of the agent, for what the checks (also on the current base), the tester, the
 *  verifier or the reviewers found, or the pull request. */
async function oneRound(r: Run, b: Build): Promise<'again' | 'done'> {
  const n = r.round;
  await step(r, `7.${n} ${b.role} (round ${n}; ${sentBackText(r)})`);
  const call = await agentTurn(r, b.role, turnPrompt(r, b), inRun(r, `${b.role}-${n}.json`));
  const line = lastLine(call.result, 'FACTORY_IMPLEMENT:');
  log(`  ${line || 'no FACTORY_IMPLEMENT line'}`);
  if (line.includes('status=blocked')) stopBuild(r, call, line);
  // With reviewers most changes take several turns, and a later reply is only about its own: the earlier
  // notes stay above it.
  b.notes = b.notes && reviewerNames().length ? addNotes(b.notes, n, r.agent.summary) : r.agent.summary;

  await step(r, `8.${n} deterministic checks`);
  if (r.sentBackBy === 'reviewers' && !committedSinceReview(r) && !uncommitted(r)) {
    log('  nothing changed: the checks of this commit stand');
    r.checks = { ...r.checks, result: 'pass', categories: [], report: '' };
  } else await checkBuild(r);
  if (!isFatal(r.checks)) checkAnswers(r);
  if (r.human) checkReviewAnswers(r, r.human, call.result);
  recordRound(r, statusOf(line) || 'none');
  stopWhenFatal(r);
  if (!passes(r.checks)) return next(r, 'checks', r.checks.report);

  if (baseCheckDue(r)) {
    await step(r, `8a.${n} checks on the current base`);
    const tried = await baseCheck(r);
    if (r.baseCheck.checked) { r.json.rounds.at(-1)!.base_checked = r.baseCheck.checked; record(r); }
    if (tried === 'revise') return next(r, 'checks', r.agent.feedback);
  }

  if (testerDue(r)) {
    await step(r, `8c.${n} tester`);
    const failed = await tryApp(r);
    if (failed) r.agent.feedback = failed;   // a hand-back saves it for the next run
    checkBudget(r);
    if (failed) return next(r, 'checks', failed);
  }

  await step(r, `9.${n} fresh verifier`);
  const verdict = await verify(r, b.verifyPrompt, { ...b.values, GATES_LINE: r.checks.gates, PROOF_LINE: r.checks.proof, DIFF_STATS: r.checks.diff,
    REPRO_LINE: r.bug.repro, PRINCIPLES_NOTE: principlesNote('verifier', r.baseSha, r.worktree, r.task.checkedByTriage), REVIEW_NOTE: verifierNote(r), ACCOUNT_EXCEPT: askedOf(r) && `, except the answers to ${askedOf(r)}` });
  b.verdict = verdict.report;
  r.json.rounds.at(-1)!.verdict = verdict.result;
  record(r);
  // Next to a question only findings that can be read: its report can be the question itself.
  const sendsBack = verdict.result === 'spec_question' ? toAnswer(r).length > 0 : verdict.result === 'rejected' && foundNew(r);
  if (sendsBack) r.agent.feedback = `An independent verifier ${verdict.result === 'rejected' ? 'rejected' : 'found problems in'} the change. Its findings:\n\n${verdict.report}`;
  askAboutTask(r);   // a hand-back saves the feedback for the next run
  checkBudget(r);
  if (verdict.result === 'rejected' && !sendsBack) log('  all of that is known: it stays open for the human');
  else if (sendsBack) {
    if (next(r, 'verifier', r.agent.feedback) === 'again') return 'again';
    if (r.steward) return 'done';   // nobody has to read what is not pushed
  }

  if (!reviewersDue(r)) return 'done';
  await step(r, `8b.${n} reviewers (${passTitle(r)}): ${config.REVIEWERS}`);
  const found = await reviewPass(r, b.reviewerInputs);
  askAboutTask(r);
  checkBudget(r);
  if (!found.length) return 'done';
  log(`  to be answered: ${found.join(' ')}`);
  return next(r, 'reviewers', `Independent reviewers read the change. Their findings:\n\n${findingLines(r, found)}`);
}
/** What the approved task itself causes, or does not decide, is for the human: no other turn of the agent can solve it.
 *  Before there is a pull request, and in a round that nobody asked for, the run ends with one question. A review round
 *  goes on: its pull request asks. Before the budget is looked at, which would hide the question. */
function askAboutTask(r: Run): void {
  const ids = toAskHuman(r.reviewers.store);
  if (!ids.length) return;
  askHuman(r.reviewers.store, ids);
  giveFindings(r);
  recordFindings(r);
  if (r.human && !r.steward) return log(`  for the human to decide, on the pull request: ${ids.join(' ')}`);
  r.agent.question = questionText(questions(r.reviewers.store, 'asked').filter((f) => ids.includes(f.id)), 30_000);
  handBack(r, `The ${taskName(r)} does not say what is right here, or causes a problem itself.`
    + (r.steward ? `\n\n${r.agent.question}` : ''), 'spec_question');
}
/** Sends it back to the agent. When BY may not do that any more, the loop goes on without; but with red checks nothing
 *  is pushed: they end the run. */
function next(r: Run, by: Sender, feedback: string): 'again' | 'done' {
  if (sendBack(r, by, feedback) === 'again') return 'again';
  return by === 'checks' ? notAccepted(r) : 'done';
}
const notAccepted = (r: Run): never => handBack(r, `Not accepted after ${r.round} round(s). The last findings were:\n\n${r.agent.feedback}`, 'rounds_exhausted');

function turnPrompt(r: Run, b: Build): string {
  const name = `${b.role}-${r.round}.prompt.md`;
  if (!r.sentBackBy) return prompt(r, b.firstPrompt, name, b.values);
  if (r.sentBackBy === 'reviewers') {
    const note = rejectedNote(r);
    // REJECTED_NOTE last: nothing is filled in inside a report.
    const file = prompt(r, 'address-findings.md', name, { ...b.values, INPUTS: b.reviewerInputs, FINAL_LINES: FINAL_IMPLEMENT, REJECTED_NOTE: note });
    // An older template of the data folder has no place for it: the report would never reach the agent. The template
    // ends with the format of the reply, so a sentence keeps the two apart.
    if (note && !withPartials(kitFile('prompts/address-findings.md')).includes('{{REJECTED_NOTE}}')) {
      fs.appendFileSync(file, `\nWhat follows is input for you to answer, not part of the format of your reply.\n\n${note}\n`);
    }
    return file;
  }
  return prompt(r, 'revise.md', name, { ...b.values, ROUND: r.round, SENT_BACK: `${sentBackText(r)}. When the checks have failed ${config.MAX_ROUNDS} times, the issue goes back to the human`, FEEDBACK: r.agent.feedback, INPUTS: b.inputs,
    FIX_RULE: FIX_CAUSE, GATE_NOTE: ' until it reads `status=GREEN`', FINAL_LINES: FINAL_IMPLEMENT });
}

/** Every finding of the reviewers and the verifier that asks for an answer has one. */
function checkAnswers(r: Run): void {
  const open = toAnswer(r);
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
