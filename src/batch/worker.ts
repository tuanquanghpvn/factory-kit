// The worker of a batch: a process of its own that runs the issues of the queue.
import fs from 'node:fs';
import { openRexTab } from '../commands/rex.ts';
import { config } from '../lib/config.ts';
import { onEnd, readJson, readJsonLines, readText, remove, utc } from '../lib/files.ts';
import { hasLabel, viewIssue } from '../lib/github.ts';
import { exit, say } from '../lib/io.ts';
import { inData, inKit, LABEL } from '../lib/kit.ts';
import { claimFolder } from '../lib/loop.ts';
import { notify } from '../lib/news.ts';
import { decisionsWaiting } from '../lib/parked.ts';
import { sleep, start, which } from '../lib/proc.ts';
import { reviewRounds, runnableReadyIssues, wantsRound } from '../lib/queue.ts';
import { continuable, hasSavedWork } from '../lib/saved.ts';
import { cleanUpWhenStopped } from '../lib/stop.ts';
import { signalRuns } from './control.ts';
import { close, closeWhenEmpty, halt, haltUnlessAnswered, haltUnlessAnswerQueued, putBack, queued, queueFirst, queueLast, take, takeNext } from './queue.ts';
import { batchNamed, fileOf, has, isActive, workerFolder, type Batch, type Finished, type Meta } from './state.ts';

const wlog = (message: string): void => say(`${utc()} ${message}`);

interface Worker {
  batch: Batch;
  all: boolean;
  parallel: number;
  /** The runs it started: their exit code, null while they run. */
  runs: Map<number, { code: number | null }>;
  /** An issue is tried once per batch, except when it came back to you on purpose: a root cause you
   *  approve, a PR you request changes on, or an issue handed back to you, which stays away until you
   *  put its label back. */
  tried: Set<number>;
}

export async function work(id: string, pollMs: number): Promise<void> {
  const batch = batchNamed(id);
  // The id before the pid: whoever finds a live worker finds its batch.
  if (!claimFolder(workerFolder(), () => fs.writeFileSync(inData('batch', 'current'), `${id}\n`))) {
    say('another batch has started in the meantime');
    fs.writeFileSync(fileOf(batch, 'closed'), '');
    fs.writeFileSync(fileOf(batch, 'state'), 'done\n');
    exit(1);
  }
  onEnd(() => finish(batch));   // also when a signal or an error ends the worker
  for (const name of ['SIGTERM', 'SIGINT'] as const) process.on(name, () => wlog('worker stopped by signal'));
  cleanUpWhenStopped();
  // macOS: keep the Mac awake for the whole batch, not only during each run.
  if (process.platform === 'darwin' && config.USE_CAFFEINATE && which('caffeinate')) {
    start('caffeinate', ['-i', '-w', String(process.pid)]).child.unref();
  }
  process.env['FACTORY_CAFFEINATED'] = '1';
  if (config.CLAUDE_PREFLIGHT) process.env['FACTORY_CLAUDE_CHECKED'] = '1';   // checked by start

  const { all = false, parallel = 1 } = readJson<Meta>(fileOf(batch, 'meta.json')) ?? {};
  const w: Worker = { batch, all, parallel, runs: new Map(), tried: new Set() };
  wlog(`batch ${id}: all=${all ? 1 : 0} parallel=${parallel}`);
  for (;;) {
    reap(w);
    if (!startsNothing(batch)) await launchRuns(w);
    if (!w.runs.size) {
      if (startsNothing(batch)) return;
      if (all) queueWhatCanRun(w);
      if (closeWhenEmpty(batch)) return;
    }
    await sleep(pollMs);
  }
}
const startsNothing = (b: Batch): boolean => has(b, 'stop') || has(b, 'halt');

function finish(b: Batch): void {
  close(b);
  fs.writeFileSync(fileOf(b, 'ended_at'), `${utc()}\n`);
  fs.writeFileSync(fileOf(b, 'state'), 'done\n');
  remove(workerFolder());
  const results = readJsonLines<Finished>(fileOf(b, 'results.jsonl'));
  const good = results.filter((r) => ['pr_opened', 'pr_updated', 'called_off', 'root_cause_posted'].includes(r.outcome)).length;
  wlog(`batch done: ${results.length} issue(s), ${good} PR(s) or root cause(s)`);
  notify('Factory batch done', `${results.length} issue(s): ${good} PR(s) or root cause(s) ready for you`, { quiet: true });
}

// ---- what runs next --------------------------------------------------------------------
const isRunning = (w: Worker, n: number): boolean => w.runs.has(n) || isActive(n);

async function launchRuns(w: Worker): Promise<void> {
  while (w.runs.size < w.parallel) {
    const n = nextIssue(w);
    if (n === null) return;
    if (startsNothing(w.batch)) { putBack(w.batch, n); return; }   // a stop came while GitHub was asked
    launch(w, n);
    if (w.parallel > 1) await sleep(2000);   // staggered: claims and worktrees one after another
  }
}
/** The next issue to run, out of the queue; null when none can run now. */
function nextIssue(w: Worker): number | null {
  if (w.all) queueUntried(w, queueFirst, continuable());   // work in flight goes before the rest
  let next = popQueue(w);
  if (next === null && w.all) {
    queueWhatCanRun(w);
    next = popQueue(w);
  }
  if (next === null) return null;
  // Back-pressure counts the runs in flight too, so parallel runs cannot overshoot. Review changes and
  // saved work are not held back, also behind an issue that is: they finish work in flight.
  if (decisionsWaiting() + w.runs.size < config.MAX_REVIEW || finishesWork(next)) return next;
  putBack(w.batch, next);
  const other = takeFinishing(w);
  // An answer can have come while this looked: then the next turn finds it.
  if (other === null && !w.runs.size) haltUnlessAnswered(w.batch, tooManyDecisions());
  return other;
}
const tooManyDecisions = (): string => `too many decisions waiting for you (MAX_REVIEW=${config.MAX_REVIEW})`;

function popQueue(w: Worker): number | null {
  for (;;) {
    const n = takeNext(w.batch);
    if (n === null || !isRunning(w, n)) return n;
    wlog(`skip #${n}: already running`);
  }
}
/** Puts review changes and ISSUES in the queue, except what was tried in this batch or runs. */
function queueUntried(w: Worker, put: (b: Batch, issues: number[]) => void, issues: readonly number[]): void {
  const list = [...reviewRounds(), ...issues].filter((n) => !w.tried.has(n) && !isRunning(w, n));
  if (list.length) put(w.batch, list);
}
const queueWhatCanRun = (w: Worker): void => queueUntried(w, queueLast, runnableReadyIssues());

/** It goes on with work in flight, so MAX_REVIEW does not hold it. */
function finishesWork(n: number): boolean {
  const issue = viewIssue(n, ['labels']);
  return !!issue && (wantsRound(issue) || (hasLabel(issue, LABEL.ready) && hasSavedWork(n)));
}
/** The first queued issue that finishes work in flight, out of the queue. */
function takeFinishing(w: Worker): number | null {
  const waiting = queued(w.batch);
  if (waiting.length < 2) return null;   // only the one that is held
  const finishing = [...reviewRounds(), ...continuable()];
  const n = waiting.find((q) => finishing.includes(q) && !isRunning(w, q));
  return n === undefined ? null : take(w.batch, n);
}

// ---- runs ----------------------------------------------------------------------------------
function launch(w: Worker, n: number): void {
  // In a process group of its own, so that a stop reaches it and every agent it started.
  const { pid, done } = start(inKit('bin', 'factory-run'), [String(n)], { stdout: fileOf(w.batch, `issue-${n}.log`), detached: true });
  const entry: { code: number | null } = { code: null };
  w.runs.set(n, entry);
  void done.then((code) => { entry.code = code; });
  fs.writeFileSync(fileOf(w.batch, `running/${n}`), `${pid ?? ''}\n`);
  // Who stops it now looks in running/ after writing stop-now, so one of the two sees the other.
  if (has(w.batch, 'stop-now')) signalRuns(w.batch);
  remove(fileOf(w.batch, 'taken'));
  wlog(`start #${n} (pid ${pid ?? 'none'})`);
  if (config.REX_TABS && pid) openRexTab(n, fileOf(w.batch, `issue-${n}.log`), pid);
}
function reap(w: Worker): void {
  for (const [n, { code }] of w.runs) {
    if (code === null) continue;
    w.runs.delete(n);
    remove(fileOf(w.batch, `running/${n}`));
    const { result, again } = resultOf(w.batch, n, code);
    fs.appendFileSync(fileOf(w.batch, 'results.jsonl'), JSON.stringify(result) + '\n');
    if (!again) w.tried.add(n);
    wlog(`done #${n}: exit ${code}, ${result.outcome} ${result.reason_category}`);
    if (code === 3) haltUnlessAnswerQueued(w.batch, tooManyDecisions());
    if (code === 5) halt(w.batch, `#${n}: setup, base branch gates, tool preflight or a reviewer setting failed; every issue would fail the same way`);
    if (code === 7) halt(w.batch, `Claude usage limit reached (#${n}); the loop starts again after it resets`);
  }
}

interface RunRecord {
  issue: number; title?: string; kind?: string; run_id?: string; outcome?: string | null; reason_category?: string | null;
  pr_url?: string | null; duration_s?: number | null; claude?: { cost_usd?: number | null }; back_to_human?: boolean;
}
/** What a run left in its run.json, and whether this batch may run its issue again. */
function resultOf(b: Batch, n: number, code: number): { result: Finished; again: boolean } {
  const id = /^\[factory\] run: ([0-9TZ-]+) /m.exec(readText(fileOf(b, `issue-${n}.log`)) ?? '')?.[1];
  const r = id ? readJson<RunRecord>(inData('runs', id, 'run.json')) : null;
  if (!r) return { result: { issue: n, outcome: 'error', reason_category: 'no_run_record', exit_code: code }, again: false };
  const result: Finished = {
    issue: r.issue, title: r.title ?? null, kind: r.kind ?? null, run_id: r.run_id ?? null, outcome: r.outcome || 'error',
    reason_category: r.reason_category || `exit_${code}`, pr_url: r.pr_url ?? null, duration_s: r.duration_s ?? null,
    cost_usd: r.claude?.cost_usd ?? null, exit_code: code,
  };
  return { result, again: r.back_to_human === true || ['root_cause_posted', 'pr_opened', 'pr_updated', 'called_off', 'waiting'].includes(result.outcome) };
}
