// factory-batch answer: posts the human's words on an issue that was handed back, puts its label back
// and runs it next. With --by-agent the words are those of the agent in the conversation, marked as such
// and with their source. Everything is checked before the first write.
import fs from 'node:fs';
import path from 'node:path';
import { agentAnswerComment, type Source } from '../lib/agent-answers.ts';
import { byAi } from '../lib/ai-comment.ts';
import { distrusted, notApproved, rootCauseApproved } from '../lib/approval.ts';
import { config, readEnv } from '../lib/config.ts';
import { commentOn, hasLabel, lastLabeled, setLabel, viewIssue, type Issue } from '../lib/github.ts';
import { checkTestChange } from '../lib/issues.ts';
import { die, err, say } from '../lib/io.ts';
import { fcmd, inData, kit, LABEL } from '../lib/kit.ts';
import { answersTestChanges, dropEditedComments, handbackAt, issueAnswers, questionOn, ranHere, saidSince, savedStateOf } from '../lib/parked.ts';
import { sleep } from '../lib/proc.ts';
import { bringSaved, goneElsewhere, settleSaved } from '../lib/saved.ts';
import { sharing } from '../lib/saved-ref.ts';
import { linesOf, oneLine, scrubSecrets } from '../lib/text.ts';
import { startBatch } from './control.ts';
import { queueAnswered } from './queue.ts';
import { checkSource, parseSource } from './source.ts';
import { currentBatch, has, isActive, textOf, workerPid } from './state.ts';
import { bodyFile, quotedQuestion, refuseCredentials, requireCounted, requireCountedAuthor, textOption, unknownOption } from './words.ts';

/** AGENT: the source of an answer that the agent of the conversation gives by itself; null for a person's. */
export interface Answer { text: string; testChanges: string[]; agent: Source | null }
type Waiting = Pick<Issue, 'comments' | 'title' | 'body' | 'author'>;

/** The options after the issue number. FOLDER: where the command was called. */
export function parseAnswer(args: string[], folder: string): Answer {
  const testChanges: string[] = [];
  let read: (() => string) | null = null;
  let byAgent = false;
  let source: string | null = null;
  for (let a = args.shift(); a !== undefined; a = args.shift()) {
    if (a === '--test-change') { testChanges.push(oneLine(args.shift() ?? die(`${a} needs "PATH: REASON"`))); continue; }
    if (a === '--by-agent') { byAgent = true; continue; }
    if (a === '--source') { source = args.shift() ?? die(`${a} needs "WHERE: QUOTE"`); continue; }
    const text = textOption(a, args, folder) ?? unknownOption(a);
    if (read) die('the answer is one text: put it in quotes, or use --file');
    read = text;
  }
  if (source !== null && !byAgent) die('--source goes with --by-agent only: nothing was posted');
  if (byAgent && source === null) die('--by-agent needs --source "WHERE: QUOTE": an answer that is not written anywhere is for a person to give. Nothing was posted');
  if (byAgent && testChanges.length) die('--by-agent cannot allow a test to change: that is for a person to decide. Nothing was posted');
  return { text: read?.() ?? '', testChanges, agent: source === null ? null : parseSource(source) };
}

export async function answer(n: number, { text, testChanges, agent }: Answer): Promise<void> {
  if (agent && config.AGENT_ANSWERS !== 'sourced') {
    die("--by-agent: AGENT_ANSWERS is off, so a person has to answer. Nothing was posted. AGENT_ANSWERS=sourced in the hub's config.conf allows it");
  }
  let issue = waitingIssue(n);
  // Its run sets the label first. Until it has ended, the question may not be on the issue yet, and a
  // batch would skip the issue as already running.
  if (stillEnding(n)) {
    for (let i = 0; i < 30 && stillEnding(n); i++) await sleep(1000);
    if (stillEnding(n)) die(`the run that handed #${n} back is still ending: nothing was posted. Try again in a moment`);
    issue = waitingIssue(n);
  }
  if (!kit.remote) settleSaved(true);
  if (!kit.remote && sharing() && savedStateOf(n) === null) bringForAnswer(n, issue, agent !== null);
  const file = kit.remote || goneElsewhere(n) ? null : savedStateOf(n);
  const saved = file === null ? null : readEnv(file, ['PARKED_RUN', 'PARKED_AT', 'PARKED_PHASE', 'PARKED_REASON', 'SAVED_HANDED_BACK_AT', 'SAVED_IMPL_BASE', 'SAVED_TRUNK', 'SAVED_ROOTCAUSE_STATUS']);
  if (file === null || !saved) { answerElsewhere(n, issue, { text, testChanges, agent }); return; }
  requireCountedAuthor(agent !== null);
  if (dropEditedComments(issue) === null) die(`could not read who edited a comment on #${n}: nothing was posted. Try again`);

  const words = /\S/.test(text) ? text : testChanges.length ? '' : die('the answer is empty: nothing was posted');
  requireCounted(words);
  if (testChanges.length) requireAsked(n, issue, file, saved.SAVED_HANDED_BACK_AT || handbackAt(issue, saved.PARKED_RUN));
  const testLines = testLinesOf(n, testChanges, saved.SAVED_IMPL_BASE);
  // The label approves an issue of the factory's own account: not what this person has not seen.
  const unseen = agent ? null : notApproved(n);
  if (unseen) die(`${unseen} Nothing was posted: read the issue on GitHub, answer there in a comment, then put ${LABEL.ready} on it`);
  if (agent) {
    requireAgentMay(n, issue, saved);
    if (countedChanges(words)) die('the text names a test that may change, which only a person can allow: nothing was posted');
    checkSource(agent, n, issue, saved.SAVED_TRUNK);
  }
  refuseCredentials([words, testLines, agent?.quote ?? ''].join('\n'));

  // The question as it stands on the issue, so that the runner knows the quote and drops it (see
  // issueAnswers).
  const asked = issueAnswers(issue, saved.PARKED_RUN, saved.PARKED_AT).filter((s) => s.kind === 'question').at(-1)?.body.split('\n')
    ?? linesOf(scrubSecrets(readQuestion(file), { quiet: true }));
  const body = agent ? byAi('note', agentAnswerComment(quotedQuestion(asked), agent, words)) : commentText(asked, words, testLines);
  // The lines read back as the runner will.
  if (!agent && countedChanges(body) - countedChanges(words) !== testChanges.length) {
    die('the text leaves a code fence open, so the --test-change lines after it would not count: close the fence. Nothing was posted');
  }

  post(n, body);
  say(`#${n}: ${agent ? `the agent's answer, from ${agent.where},` : 'your answer'} is on the issue (${LABEL.ready})`);

  if (await runNextInBatch(n)) return;
  const problem = await startBatch({ all: false, parallel: 1, issues: [n] });
  if (problem === null) return;
  err(`[factory] error: ${problem}\n`);
  // A batch can also have started in between (the loop sees the label), and then start refuses.
  if (await runNextInBatch(n)) return;
  die(`no batch was started, but the answer is on the issue and #${n} stays ready: it runs with the loop, or with ${fcmd('batch')} start ${n}`);
}

/** The comment goes first: whatever sees the label finds the answer. */
function post(n: number, body: string): void {
  if (!commentOn(n, bodyFile(body))) die(`could not post the answer on #${n}; its label was not changed`);
  if (!setLabel(n, LABEL.needsInfo, LABEL.ready)) {
    die(`the answer is on the issue, but the label could not be changed. Do not answer again: replace ${LABEL.needsInfo} with ${LABEL.ready} on #${n}, then ${fcmd('batch')} start ${n}`);
  }
}

/** Another machine handed the issue back and has its work: the answer goes on the issue, and that machine
 *  continues. Nothing starts here. */
function answerElsewhere(n: number, issue: Waiting, { text, testChanges, agent }: Answer): void {
  requireCountedAuthor(agent !== null);
  if (dropEditedComments(issue) === null) die(`could not read who edited a comment on #${n}: nothing was posted. Try again`);
  const asked = questionOn(issue);
  if (!asked || ranHere(asked.run)) {
    die(`no saved work of #${n}${kit.remote ? '' : ' on this machine'}${asked ? '' : ', and no question of another machine on it'}, so an answer would not continue it: nothing was posted. To start over: ${fcmd('release')} ${n} --to ready`);
  }
  // Its run may still be writing: an answer under the question before would not count for the new one.
  const labeled = lastLabeled(n, LABEL.needsInfo)?.at ?? '';
  if (!saidSince(issue, labeled)) {
    die(`#${n} was handed back at ${labeled}, and what it asks now is not on the issue yet: nothing was posted. Try again in a minute. Still the same: read the issue, and continue on the machine that has its work`);
  }
  // What the question was asked for, and the texts an agent may quote, are known only where the work is.
  if (agent) die(`--by-agent: the work of #${n} is on another machine, so what its question is about cannot be checked here: a person has to answer. Nothing was posted`);
  if (testChanges.length) {
    die(`--test-change: the work of #${n} is on another machine, so the path cannot be checked here. Nothing was posted. Write the line \`- \`PATH\`: REASON\` in the text of the answer: that machine checks it`);
  }
  if (!/\S/.test(text)) die('the answer is empty: nothing was posted');
  requireCounted(text);
  refuseCredentials(text);
  // The label may approve nothing that this person has not seen, also when this machine does not know the
  // factory's account of the other one.
  const why = distrusted(n, issue)?.why;
  if (why) die(`${why} Nothing was posted: read the issue on GitHub, answer there in a comment, then put ${LABEL.ready} on it`);
  post(n, quotedQuestion(asked.question.split('\n')) + text);
  say(`#${n}: your answer is on the issue (${LABEL.ready}). Its work is on another machine (run ${asked.run}), which continues it: with its loop, or with ${fcmd('batch')} start ${n} there`);
}

// ---- checks ----------------------------------------------------------------------------
function waitingIssue(n: number): Waiting {
  const issue = viewIssue(n, ['state', 'labels', 'comments', 'title', 'body', 'author'], { stderr: 'show' }) ?? die(`could not read #${n} on GitHub`);
  if (issue.state !== 'OPEN') die(`#${n} is not open on GitHub: nothing was posted`);
  if (!hasLabel(issue, LABEL.needsInfo)) die(`#${n} is not waiting for an answer (it is not labeled ${LABEL.needsInfo}): nothing was posted`);
  return issue;
}
/** Work that another machine shared, so that the answer is checked against it and continues it here. When that
 *  machine still has it, the answer only goes on the issue (answerElsewhere). */
function bringForAnswer(n: number, issue: Waiting, byAgent: boolean): void {
  requireCountedAuthor(byAgent);
  if (dropEditedComments(issue) === null) die(`could not read who edited a comment on #${n}: nothing was posted. Try again`);
  const got = bringSaved(n);
  if (typeof got === 'string') return;
  if (got.not !== 'free') die(`#${n}: ${got.why.replace(/\.$/, '')}. Nothing was posted`);
  say(`#${n}: ${got.why}`);
}
function stillEnding(n: number): boolean {
  const b = currentBatch();
  return isActive(n) || (workerPid() !== null && b !== null && has(b, `running/${n}`));
}
/** The agent may only answer what an agent of the factory asked, and its label must approve nothing: what
 *  needs a person's approval has it already. */
function requireAgentMay(n: number, issue: Waiting, saved: { PARKED_PHASE: string; PARKED_REASON: string; SAVED_ROOTCAUSE_STATUS: string }): void {
  if (saved.PARKED_REASON === 'spec_question') die(`--by-agent: #${n} asks what is right where its approved task is wrong or silent, so only a person can decide. Nothing was posted`);
  if (!/^(agent_blocked|investigation_(blocked|not_reproduced|environmental))$/.test(saved.PARKED_REASON)) {
    die(`--by-agent: #${n} was handed back for '${saved.PARKED_REASON}', which is no question that a document answers: a person has to look. Nothing was posted`);
  }
  if (saved.PARKED_PHASE === 'fix' && !rootCauseApproved(saved.SAVED_ROOTCAUSE_STATUS)) {
    die(`--by-agent: no person approved the root cause of #${n}, and an answer of the agent cannot. Nothing was posted`);
  }
  const why = distrusted(n, issue)?.why;
  if (why) die(`--by-agent: ${why.replace(/\.$/, '')}. Nothing was posted`);
}
/** The runner counts test changes only after a question of the hand-back (see answersTestChanges). */
function requireAsked(n: number, issue: Waiting, state: string, askedAt: string): void {
  if (path.basename(state) === 'investigation.env') die(`--test-change: #${n} stopped in its investigation, which changes no existing test. Nothing was posted`);
  if (!askedAt || !issueAnswers(issue, '', askedAt).some((s) => s.kind === 'question')) {
    die(`--test-change: the factory's question is not on #${n} (it could not be posted), and only an answer after it can allow a test to change. Nothing was posted. Answer without --test-change: the factory asks again if it needs that test`);
  }
}
/** The --test-change options as the lines that the runner reads. */
function testLinesOf(n: number, testChanges: readonly string[], base: string): string {
  const locked = readEnv(inData('bugs', String(n), 'state.env'), ['LOCKED_TESTS'])?.LOCKED_TESTS.split('\n') ?? [];
  return testChanges.map((entry) => {
    const change = checkTestChange(entry, base);
    if (locked.includes(change.path)) die(`--test-change ${change.path}: the locked regression test of this bug, or what measures this goal; an answer cannot allow it to change`);
    return `- \`${change.path}\`: ${change.reason}\n`;
  }).join('');
}
const countedChanges = (body: string): number =>
  answersTestChanges([{ kind: 'question', at: '1', by: '', body: '' }, { kind: 'answer', at: '2', by: '', body }], '1').length;

// ---- the comment -------------------------------------------------------------------------
function readQuestion(state: string): string {
  try { return fs.readFileSync(path.join(path.dirname(state), 'question.md'), 'utf8'); } catch { return ''; }
}
function commentText(asked: readonly string[], words: string, testLines: string): string {
  const gap = !testLines || !words ? '' : words.endsWith('\n') ? '\n' : '\n\n';
  return quotedQuestion(asked) + words + gap + testLines;
}

// ---- the batch -----------------------------------------------------------------------------
/** False when no batch is running; else it is queued, runs, or the output says why not. */
async function runNextInBatch(n: number): Promise<boolean> {
  const b = workerPid() === null ? null : currentBatch();
  if (!b) return false;
  const how = queueAnswered(b, n);
  if (how === 'queued') { say(`#${n} runs next, in batch ${b.id}`); return true; }
  if (how === 'running') { say(`#${n} runs already, in batch ${b.id}`); return true; }   // its worker saw the label first
  if (has(b, 'closed')) {   // its worker is gone in a moment
    for (let i = 0; i < 20; i++) { if (workerPid() === null) return false; await sleep(500); }
  }
  const why = textOf(b, 'halt');
  say(`batch ${b.id} starts nothing new${why ? ` (${why})` : ''}, so #${n} stays ready: it runs with the loop, or once that batch has ended with ${fcmd('batch')} start ${n}`);
  return true;
}
