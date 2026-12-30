// factory-batch - run issues in the background, detached from the terminal or the
// Claude session that started them. A Claude session (the /factory:run skill) or a
// terminal can start a batch, ask how it is going, and stop it.
//
//   factory-batch start [--all] [N ...] [--parallel K]
//       --all         every issue labeled ready now, and those that become ready
//                     while the batch runs (an approved root cause, an answered
//                     question); issues whose PR you requested changes on
//                     (factory:changes-requested) go first, then those whose
//                     saved work continues
//       N ...         these issues, in this order
//       --parallel K  up to K issues at once (default 1: one after another)
//   factory-batch add N ...           queue more issues in the running batch
//   factory-batch review N ...        you reviewed these PRs: label their issues
//                                     factory:changes-requested and run them (in the
//                                     running batch, or a new one)
//   factory-batch review N TEXT | --file PATH | --file -
//                                     the same for one PR that awaits a review, with your
//                                     words on it first
//   factory-batch answer N [TEXT | --file PATH | --file -] [--test-change "PATH: REASON"]...
//                                     issue N was handed back to you: posts your words on it
//                                     as they are, puts its label back and runs it next (in
//                                     the running batch, or a new one). --file - reads
//                                     standard input; --test-change allows an existing test
//                                     to change (repeatable, also without a text). Its work is
//                                     on another machine? The words and the label go on the
//                                     issue, and that machine continues
//   factory-batch approve N [--seen CODE] [GUIDANCE | --file PATH | --file -]
//                                     shows what waits for your approval on issue N (a root
//                                     cause, or an issue that the factory's own account or a
//                                     routine wrote)
//                                     and a CODE; with that CODE it approves exactly this, by
//                                     putting the ready label on. GUIDANCE steers the fix of a
//                                     root cause. Starts nothing, and approves no PR
//   factory-batch answer N --by-agent --source "WHERE: QUOTE" [TEXT | --file PATH | --file -]
//                                     the same for an answer that the agent in the conversation
//                                     gives by itself (AGENT_ANSWERS=sourced): only when it is
//                                     written already. WHERE: spec, plan, contract or bug (of the
//                                     issue), a principles document as merged, or #N (what a
//                                     person wrote on issue N); QUOTE: the words there. Marked as
//                                     the agent's, it approves nothing and allows no test to change
// N is an issue number, or the number of the factory's PR for it.
//   factory-batch COMMAND ... --repo OWNER/NAME
//                                     for another repository than the one here. It runs in the
//                                     checkout that is set up on this machine; without one,
//                                     answer, review and approve work through GitHub alone
//   factory-batch status [--json]     running (issue, step, time), queued, finished
//   factory-batch questions [--json] [--seen RUN_ID]...
//                                     what waits for your answer: the question, where the work
//                                     stopped, how to answer; without the runs you name
//   factory-batch wait [--timeout S] [--question] [--seen RUN_ID]...
//                                     block until the batch ends, then print its status;
//                                     --question: or until an issue waits for your answer
//   factory-batch log N [--lines L]   the end of issue N's log (current or last batch)
//   factory-batch stop [--now]        finish what is running, start nothing new;
//                                     --now: stop running issues too and hand them back
//
// `start` returns at once. The batch keeps going if you close the terminal or the
// Claude session. It stops starting new issues when the decisions waiting for you reach
// MAX_REVIEW, and stops altogether when the base branch is red or setup fails, since
// every other issue would fail the same way. One batch at a time per repository.
// State: batch/<batch-id>/ in the repository's data folder (worker.log, issue-N.log, results.jsonl).

import fs from 'node:fs';
import path from 'node:path';
import { answer, parseAnswer } from '../batch/answer.ts';
import { approve, parseApproval } from '../batch/approve.ts';
import { startBatch, stopBatch, type Order } from '../batch/control.ts';
import { queueLast } from '../batch/queue.ts';
import { currentBatch, fileOf, has, isActive, workerPid } from '../batch/state.ts';
import { batchStatus, statusLines } from '../batch/status.ts';
import { bodyFile, refuseCredentials, requireCounted, requireCountedAuthor, textOption, unknownOption } from '../batch/words.ts';
import { work } from '../batch/worker.ts';
import { isFactoryAccount } from '../lib/accounts.ts';
import { takeRepo } from '../lib/at-repo.ts';
import { config, loadConfig } from '../lib/config.ts';
import { isFile, names, readJson, readText } from '../lib/files.ts';
import { gh, hasLabel, me, prOfBranch, resolveIssueNumber, setLabel, viewIssue } from '../lib/github.ts';
import { die, exit, numberOf, out, say, usage } from '../lib/io.ts';
import { branchOf, KINDS } from '../lib/kinds.ts';
import { ensureDataDirs, enterRepo, fcmd, inData, kit, LABEL, requireSetup } from '../lib/kit.ts';
import { renameLabels } from '../lib/labels.ts';
import { questions, questionsText, questionWatch, type Question } from '../lib/parked.ts';
import { leaveClaudeSession, requireCommands, sleep } from '../lib/proc.ts';
import { linesOf } from '../lib/text.ts';
import { settleOwed } from '../watch/owed.ts';

/** What GitHub alone is enough for. */
const REMOTE = ['answer', 'review', 'approve'];

export default async function batch(all: string[]): Promise<void> {
  const calledFrom = process.cwd();
  if (['-h', '--help', 'help'].includes(all[0] ?? '')) { out(usage(import.meta.filename)); return; }
  takeRepo(all);
  const [command = 'status', ...args] = all;
  loadConfig();
  leaveClaudeSession();
  if (!kit.remote || !REMOTE.includes(command)) {
    enterRepo();
    requireSetup();
    ensureDataDirs();
    for (const d of ['batch', 'active']) fs.mkdirSync(inData(d), { recursive: true });
  }

  if (['start', 'add', ...REMOTE].includes(command)) {
    requireCommands('gh');
    if (!renameLabels()) exit(1);
    // What GitHub did not take from a run that ended here: it can be the issue in question.
    if (!kit.remote) settleOwed();
  }

  switch (command) {
    case 'start': return startOrDie(parseStart(args));
    case 'add': return add(args);
    case 'review': return review(args, calledFrom);
    case 'approve': {
      const n = args.shift() ?? '';
      if (!isNumber(n)) die('usage: factory-batch approve N [--seen CODE] [GUIDANCE | --file PATH | --file -]');
      const given = parseApproval(args, calledFrom);
      return approve(issueOf(n), given);
    }
    case 'answer': {
      const n = args.shift() ?? '';
      if (!isNumber(n)) die('usage: factory-batch answer N [TEXT | --file PATH | --file -] [--test-change "PATH: REASON"]... [--by-agent --source "WHERE: QUOTE"]');
      const given = parseAnswer(args, calledFrom);
      return answer(issueOf(n), given);
    }
    case 'stop': return stopBatch(lastBatch(), args[0] === '--now');
    case 'status': return printStatus(args[0] === '--json');
    case 'questions': return showQuestions(args);
    case 'wait': return wait(args);
    case 'log': return showLog(args);
    case '__worker': return work(args[0] ?? '', pollMs());
    default: die(`unknown command: ${command} (see --help)`);
  }
}

const pollMs = (): number => Number(process.env['FACTORY_BATCH_POLL'] || 5) * 1000;
const isNumber = (n: string): boolean => /^[0-9]+$/.test(n);
/** N may be the factory's pull request for the issue. */
const issueOf = (n: string): number => Number(resolveIssueNumber(n) ?? die(`#${n} is a pull request the factory did not open`));
const lastBatch = (): NonNullable<ReturnType<typeof currentBatch>> => currentBatch() ?? die('no batch has run here yet');
function printStatus(asJson = false): void {
  const status = batchStatus();
  say(asJson ? JSON.stringify(status, null, 2) : statusLines(status).join('\n'));
}

// ---- what to run ---------------------------------------------------------------------------
function parseStart(args: string[]): Order {
  const order: Order = { all: false, parallel: 1, issues: [] };
  for (let a = args.shift(); a !== undefined; a = args.shift()) {
    if (a === '--all') order.all = true;
    else if (a === '--parallel') order.parallel = numberOf(args, '--parallel needs a number >= 1') || die('--parallel needs a number >= 1');
    else if (isNumber(a)) order.issues.push(issueOf(a));
    else die(`unknown argument: ${a}`);
  }
  if (!order.all && !order.issues.length) die(`say which issues: ${fcmd('batch')} start --all, or ${fcmd('batch')} start 12 13`);
  return order;
}
async function startOrDie(order: Order): Promise<void> {
  const problem = await startBatch(order);
  if (problem !== null) die(problem);
}
function add(args: string[]): void {
  if (!args.length) die('usage: factory-batch add N ...');
  if (workerPid() === null) die(`no batch is running; start one with: ${fcmd('batch')} start N ...`);
  addToBatch(args.map((n) => (isNumber(n) ? issueOf(n) : die(`not an issue number: ${n}`))));
}
function addToBatch(issues: readonly number[]): void {
  const b = lastBatch();
  queueLast(b, issues);
  say(`queued in batch ${b.id}: ${issues.map((n) => `#${n}`).join(' ')}`);
}
async function review(args: string[], folder: string): Promise<void> {
  if (!args.length) die('usage: factory-batch review N ... (issue or PR numbers), or review N TEXT');
  const words = reviewWords(args, folder);
  if (config.FACTORY_ACCOUNT && isFactoryAccount(me())) {
    die(`gh is signed in as the factory's own account (FACTORY_ACCOUNT), and only a person can ask for changes: put ${LABEL.changes} on the issue yourself. Nothing was changed`);
  }
  // All are read before the first one changes.
  const found = args.map((n) => {
    const issue = issueOf(n);
    const now = viewIssue(issue, ['state', 'labels']) ?? die(`could not read #${issue} on GitHub: nothing was changed`);
    const from = [LABEL.review, LABEL.aiReview].filter((l) => hasLabel(now, l));
    // Nobody reads the words for a run that works already, here or on another machine.
    if (words && (now.state !== 'OPEN' || !from.length)) {
      die(`#${issue} is not labeled ${LABEL.review} or ${LABEL.aiReview}, so your words could get lost: nothing was posted. Wait until its run has ended, then say it again`);
    }
    return { n, issue, from };
  });
  const issues = found.map(({ n, issue, from }) => {
    if (words) commentOnPr(issue, words);
    // The label is the request; it counts because you (this machine's gh account) apply it.
    if (!setLabel(issue, from, LABEL.changes)) die(`could not label #${issue} ${LABEL.changes}`);
    say(`#${issue}: ${LABEL.changes}${issue === Number(n) ? '' : ` (PR #${n})`}`);
    return issue;
  });
  if (kit.remote) say(`the machine that has ${kit.remote} addresses the review: with its loop, or with ${fcmd('batch')} start ${issues.join(' ')} there`);
  else if (workerPid() === null) await startOrDie({ all: false, parallel: 1, issues });
  else addToBatch(issues);
}

/** Takes the human's words out of ARGS, which keeps the numbers; '' without any. */
function reviewWords(args: string[], folder: string): string {
  const numbers = args.splice(0, args.findIndex((a) => !isNumber(a)) + 1 || args.length);
  const first = numbers.findLast((a) => !isNumber(a));
  if (first === undefined) { args.push(...numbers); return ''; }
  numbers.pop();
  const read = textOption(first, args, folder) ?? unknownOption(first);
  if (args.length || numbers.length !== 1) die(`a text goes with one pull request: ${fcmd('batch')} review N "TEXT" (or --file). Nothing was changed`);
  args.push(...numbers);
  requireCountedAuthor(false);
  const words = read();
  if (!/\S/.test(words)) die('the text is empty: nothing was changed');
  if (/^[\s#\d,;]+$/.test(words)) die(`'${words.trim()}' is numbers, not a review: without the # and in words of their own they are pull requests (${fcmd('batch')} review 57 58). Nothing was changed`);
  requireCounted(words);
  refuseCredentials(words);
  return words;
}
/** Before the label: whatever sees that finds the words. */
function commentOnPr(issue: number, words: string): void {
  const pr = KINDS.map((kind) => prOfBranch(branchOf(kind, issue), ['state'])).find((p) => p?.state === 'OPEN');
  if (!pr) die(`#${issue} has no open pull request of the factory, or GitHub could not say: nothing was changed`);
  if (gh(['pr', 'comment', String(pr.number), '--body-file', bodyFile(words)]) === null) die(`could not post your words on PR #${pr.number}; no label was changed`);
  say(`PR #${pr.number}: your words are on it`);
}

// ---- how it goes -----------------------------------------------------------------------------
const seenOf = (args: string[]): string => args.shift() || die('--seen needs a run id');

function showQuestions(args: string[]): void {
  const seen: string[] = [];
  let asJson = false;
  for (let a = args.shift(); a !== undefined; a = args.shift()) {
    if (a === '--json') asJson = true;
    else if (a === '--seen') seen.push(seenOf(args));
    else die(`unknown argument: ${a}`);
  }
  requireCommands('gh');
  const waiting = questions(seen) ?? die('could not read the open questions on GitHub');
  if (asJson) say(JSON.stringify(waiting, null, 2));
  else if (waiting.length) out(questionsText(waiting));
  else say(`No question waits for you${seen.length ? ', other than those you have seen' : ''}.`);
}

async function wait(args: string[]): Promise<void> {
  const seen: string[] = [];
  let timeout = 0;
  let forQuestion = false;
  for (let a = args.shift(); a !== undefined; a = args.shift()) {
    if (a === '--timeout') timeout = numberOf(args, '--timeout needs seconds');
    else if (a === '--question') forQuestion = true;
    else if (a === '--seen') seen.push(seenOf(args));
    else die(`unknown argument: ${a}`);
  }
  lastBatch();
  const end = timeout ? Date.now() + timeout * 1000 : Infinity;
  const look = questionWatch();
  let found: Question[] = [];
  while (workerPid() !== null) {
    if (forQuestion) found = look(seen);
    if (found.length) break;
    if (Date.now() >= end) { say(`(still running after ${timeout}s)`); break; }
    await sleep(pollMs());
  }
  // The batch can have ended since the last look, with a question.
  if (forQuestion && !found.length) found = look(seen, true);
  out(questionsText(found));
  printStatus();
}

function showLog([n = '', option, count = '60']: string[]): void {
  if (!isNumber(n)) die('usage: factory-batch log N [--lines L]');
  const lines = option === '--lines' ? numberOf([count], 'usage: factory-batch log N [--lines L]') : 60;
  const file = logOf(Number(n));
  const text = file === null ? null : readText(file);
  if (text === null) die(`no log found for #${n}`);
  const all = linesOf(text);
  say([`== ${file}`, ...all.slice(Math.max(all.length - lines, 0))].join('\n'));
}
/** The run that works on it now, else the last batch, else its newest run. */
function logOf(n: number): string | null {
  if (isActive(n)) return path.join(readJson<{ run_dir?: string }>(inData('active', `${n}.json`))?.run_dir ?? '', 'run.log');
  const b = currentBatch();
  if (b && has(b, `issue-${n}.log`)) return fileOf(b, `issue-${n}.log`);
  const run = names(inData('runs')).reverse().find((r) => readJson<{ issue?: number }>(inData('runs', r, 'run.json'))?.issue === n);
  return run && isFile(inData('runs', run, 'run.log')) ? inData('runs', run, 'run.log') : null;
}
