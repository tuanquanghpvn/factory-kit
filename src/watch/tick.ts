// One check of the loop, of every repository where it is on, or of one.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../lib/config.ts';
import { onEnd, parseJson, readText, remove, tempDir, utc, writeJson } from '../lib/files.ts';
import { exit, say } from '../lib/io.ts';
import { enterRepo, inData, inKit, kit, requireSetup } from '../lib/kit.ts';
import { renameLabels } from '../lib/labels.ts';
import { activeIn, claimFolder, hubRepos, overBudget, pauseWatch, reviewLockHeld, reviewsIn, spentLastDay, usageLimitReset, type HubRepo } from '../lib/loop.ts';
import { notify, notifyFor } from '../lib/news.ts';
import { decisionsWaiting } from '../lib/parked.ts';
import { run, signal, sleep, start } from '../lib/proc.ts';
import { reviewRounds, runnableReadyIssues } from '../lib/queue.ts';
import { continuable } from '../lib/saved.ts';
import { cleanUpWhenStopped } from '../lib/stop.ts';
import { chomp, linesOf, oneLine } from '../lib/text.ts';
import { stopBatch } from '../batch/control.ts';
import { currentBatch, workerPid } from '../batch/state.ts';
import { suggestTooHard } from '../history/too-hard.ts';
import { dueRoutine, suggestRoutines } from '../routines/due.ts';
import { activeRoutine } from '../routines/record.ts';
import { heldNow, inWatch, pausedNow, stopAsked, watchLog } from './control.ts';
import { handBackKilled } from './interrupted.ts';
import { syncLabels } from './mirror.ts';
import { settleOwed } from './owed.ts';
import { lastCheck, type Check } from './status.ts';
import { stopRoutine } from './stop.ts';

/** What the check of one repository prints, as one line of JSON. review_place: whether one review may still start when no
 *  slot is free. due: a routine that could start. */
interface RepoCheck extends Check { slots_left: number | null; review_place?: boolean; due?: string | null }

/** ONLY: the key of one repository. */
export async function tick(only = ''): Promise<void> {
  // One check at a time on this machine: two would both see a free slot. Each repository has its own
  // session, so another check waits its turn instead of being skipped.
  const lock = inWatch('tick.lock');
  cleanUpWhenStopped();
  for (let i = 0; !claimFolder(lock); i++) {
    if (i === 600) { say(`no check: another one holds ${lock} for 5 minutes`); exit(1); }
    await sleep(500);
  }
  onEnd(() => remove(lock));

  const paused = pausedNow();
  if (paused) { record(`paused: ${paused.reason}`); return; }
  const spent = spentLastDay();
  if (overBudget(config.MAX_COST_PER_DAY, spent)) { stopForBudget(spent); return; }

  const repos = hubRepos();
  let slots = Math.max(config.WATCH_MAX_ACTIVE - repos.reduce((sum, r) => sum + activeIn(r.data), 0), 0);
  // A batch holds its slot as long as it finds ready issues, so one review may run beside what fills them all: one on
  // this machine, in whichever repository. Not with WATCH_MAX_ACTIVE=0, which starts nothing.
  let reviewPlace = config.WATCH_MAX_ACTIVE > 0 && noReviewRuns();
  const checks: Check[] = [];
  const due: { repo: HubRepo; check: Check; routine: string }[] = [];
  for (const repo of repos) {
    if (only && repo.key !== only) continue;
    const { slots_left, review_place, due: routine, ...rest } = await checkApart(repo, slots, reviewPlace);
    const check: Check = { ...rest, at: utc() };
    slots = slots_left ?? slots;
    reviewPlace = review_place ?? reviewPlace;
    checks.push(check);
    tellHold(repo, check.state);
    if (check.started?.length) watchLog(`${repo.key}: started ${check.started.join(', ')}`);
    if (routine) due.push({ repo, check, routine });
  }
  // Routines come last: only when nothing else waits for a slot, in any repository that was checked.
  const waiting = checks.some((c) => c.state.includes('waiting for a free slot'));
  for (const { repo, check, routine } of waiting ? [] : due) {
    if (slots <= 0) break;
    if (heldNow(repo.key)) continue;
    if (!await startRoutine(repo, routine)) continue;
    if (stopAsked(repo) === 'now') stopRoutine(repo.data, repo.key, true);
    slots--;
    Object.assign(check, { state: 'routine started', started: [`routine ${routine}`] });
    watchLog(`${repo.key}: started routine ${routine}`);
  }
  record(null, checks);
}
/** The repositories checked now replace their entries. */
function record(skipped: string | null, checks: Check[] = []): void {
  const others = (lastCheck()?.repos ?? []).filter((r) => !checks.some((c) => c.key === r.key));
  writeJson(inWatch('last-tick.json'), { at: utc(), skipped, repos: [...others, ...checks] });
}
function stopForBudget(spent: number): void {
  const limit = `MAX_COST_PER_DAY=$${config.MAX_COST_PER_DAY}`;
  record(`budget: $${spent} in the last 24 h, ${limit}`);
  const d = new Date();
  const today = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  if (readText(inWatch('budget-notified'))?.trim() === today) return;
  fs.writeFileSync(inWatch('budget-notified'), today + '\n');
  watchLog(`daily budget reached: $${spent}`);
  notify('Factory watch: daily budget reached', `$${spent} in the last 24 h (${limit})`, { everywhere: true });
}
/** The check of a repository runs in a process of its own, with that repository's settings. */
async function checkApart({ key, checkout }: HubRepo, slots: number, reviewPlace: boolean): Promise<RepoCheck> {
  try { fs.readdirSync(checkout); } catch {
    const hint = process.platform === 'darwin' ? ' (macOS: allow the app that runs the loop in System Settings, Privacy & Security, Files and Folders)' : '';
    const why = `cannot read ${checkout}${hint}`;
    watchLog(`${key}: ${why}`);
    return { key, state: why, slots_left: null };
  }
  const answer = path.join(tempDir('factory-check'), 'answer');
  await start(inKit('bin', 'factory-watch'), ['__repo'], {
    cwd: checkout, env: { FACTORY_REPO: checkout, WATCH_SLOTS: String(slots), WATCH_REVIEW_PLACE: String(reviewPlace) }, stdout: answer, stderr: inWatch('watch.log'), append: true,
  }).done;
  return parseJson<RepoCheck>(linesOf(readText(answer) ?? '').at(-1) ?? null) ?? { key, state: 'error (see watch.log)', slots_left: null };
}
/** In the background. Back once it holds the repository, so that the next check sees it; false when it
 *  ended before. */
async function startRoutine({ checkout, data }: HubRepo, name: string): Promise<boolean> {
  const log = path.join(data, 'routines', 'loop.log');
  fs.mkdirSync(path.dirname(log), { recursive: true });
  const { child, done } = start(inKit('bin', 'factory-routines'), ['run', name, '--scheduled'],
    { cwd: checkout, env: { FACTORY_REPO: checkout }, stdout: log, append: true, detached: true });
  let ended = false;
  void done.then(() => { ended = true; });
  for (let i = 0; i < 300 && !ended && activeRoutine(data) === null; i++) await sleep(100);
  child.unref();
  return !ended;
}
/** The first time a check finds that something holds the loop back, it is news; not again at every
 *  check while it stays so. */
function tellHold(repo: HubRepo, state: string): void {
  const file = path.join(repo.data, 'loop-hold');
  const hold = /^(waiting for you|cannot read|could not start|error)/.test(state) ? state.replace(/[:0-9(].*/s, '') : '';
  if (hold === chomp(readText(file) ?? '')) return;
  fs.writeFileSync(file, hold + '\n');
  if (hold) notifyFor(repo, 'Factory: the loop starts nothing new', state, { attention: state.startsWith('waiting for you') });
}

// ---- one repository ---------------------------------------------------------------------------
/** From tick, in a process of its own: starts what can start here, and prints a RepoCheck. */
export async function checkRepo(): Promise<void> {
  enterRepo();
  requireSetup();
  const c: Required<Omit<RepoCheck, 'at'>> = { key: kit.key, state: 'not watched', started: [], slots_left: Number(process.env['WATCH_SLOTS'] || 0),
    review_place: process.env['WATCH_REVIEW_PLACE'] === 'true', due: null };
  if (config.WATCH && !renameLabels()) c.state = 'could not start: GitHub did not take the new names of the labels; the next check tries again';
  else if (config.WATCH) {
    settleOwed();
    handBackKilled();
    syncLabels();
    await startReviews(c);
    c.state = await startWork(c);
    if (c.state === 'idle') {
      try { suggestTooHard(); } catch { /* the next check looks again */ }
      // Whatever a file of theirs holds, the rest of the loop goes on.
      try { lookAtRoutines(c); } catch (e) { c.due = null; c.state = `idle; routines cannot be checked: ${oneLine(String(e)).slice(0, 200)}`; }
    }
  }
  say(JSON.stringify(c));
}
/** Nothing else is to do here: a routine that is due may start, unless enough waits for you already. */
function lookAtRoutines(c: Slots & Pick<RepoCheck, 'state' | 'due'>): void {
  suggestRoutines();
  const active = activeRoutine();
  if (active) c.state = `routine ${active.routine} running`;
  const due = active ? null : dueRoutine();
  if (due === null) return;
  const pending = decisionsWaiting();
  if (pending >= config.MAX_REVIEW) c.state = `idle; the routine ${due} waits: ${pending} decisions wait for you (MAX_REVIEW=${config.MAX_REVIEW})`;
  else if (!free(c)) c.state = `idle; the routine ${due} waits for a slot (WATCH_MAX_ACTIVE=${config.WATCH_MAX_ACTIVE})`;
  else c.due = due;
}
type Slots = { started: string[]; slots_left: number | null; review_place: boolean };
function took(c: Slots, what: string): void {
  c.started.push(what);
  c.slots_left = (c.slots_left ?? 0) - 1;
}
const free = (c: Slots): boolean => (c.slots_left ?? 0) > 0;

// A check takes a while, and you can pause or stop the loop meanwhile. So it looks again right before it starts something.
// What it starts is waited for until factory stop can find it, and then it looks whether that came just before.

const noReviewRuns = (): boolean => hubRepos().every((r) => reviewsIn(r.data) === 0);
/** Beside the slots. One that this check started counts before it has its lock; a person can have started one too. */
const reviewPlaceFree = (c: Slots): boolean => c.review_place && noReviewRuns();

/** The code reviews that the label asks for. */
async function startReviews(c: Slots): Promise<void> {
  fs.mkdirSync(inData('reviews', 'active'), { recursive: true });
  if (!free(c) && !reviewPlaceFree(c)) return;
  const command = inKit('bin', 'factory-code-review');
  for (const pr of linesOf(run(command, ['--pending'], { stderr: 'drop' }).stdout).filter(Boolean)) {
    const beside = !free(c);
    if ((beside && !reviewPlaceFree(c)) || heldNow(kit.key)) return;
    const held = (): boolean => reviewLockHeld(inData('reviews', 'active', pr));
    if (held()) continue;
    const { child, pid, done } = start(command, [pr, '--post', '--when-asked'], { stdout: inData('reviews', `watch-pr${pr}.log`), detached: true });
    let ended = false;
    void done.then(() => { ended = true; });
    for (let i = 0; i < 100 && !ended && !held(); i++) await sleep(100);
    if (pid && !ended && stopAsked(kit) === 'now') signal(-pid, 'SIGTERM');
    child.unref();
    // One that has ended already leaves the place to the next.
    if (!ended) c.review_place = false;
    if (beside) c.started.push(`code review #${pr}`);
    else took(c, `code review #${pr}`);
  }
}
/** Starts a batch when there is something to run and room for it. The state of this repository. */
async function startWork(c: Slots): Promise<string> {
  // First, also next to a batch: that takes up what this finds. It starts no agent.
  if (config.STEWARD) await start(inKit('bin', 'factory-steward'), [], { stdout: inData('steward.log'), stderr: inData('steward.log'), append: true }).done;
  if (workerPid() !== null) return 'batch running';
  // Stacked PRs whose base moved or merged: replayed before new work starts on top of them.
  if (config.STACKING) await start(inKit('bin', 'factory-restack'), [], { stdout: inData('restack.log'), append: true }).done;
  // Ready issues that wait for a task they depend on, or that another machine has claimed, do not
  // count: no batch for them.
  const changes = reviewRounds().length;
  const saved = continuable().length;
  const ready = runnableReadyIssues().length;
  if (!changes && !ready) return c.started.length ? 'reviewing' : 'idle';
  // Review changes and saved work finish what is in flight: the limit does not hold them.
  const pending = decisionsWaiting();
  if (!changes && !saved && pending >= config.MAX_REVIEW) return `waiting for you: ${pending} decisions (MAX_REVIEW=${config.MAX_REVIEW}), ${ready} ready`;
  if (!free(c)) return `${changes + ready} to run, waiting for a free slot (WATCH_MAX_ACTIVE=${config.WATCH_MAX_ACTIVE})`;

  const why = heldNow(kit.key);
  if (why) return why;
  const log = inData('batch', 'watch-start.log');
  fs.mkdirSync(path.dirname(log), { recursive: true });
  if (await start(inKit('bin', 'factory-batch'), ['start', '--all'], { stdout: log }).done === 0) {
    took(c, `batch: ${changes + ready} issue(s)`);
    const [asked, batch] = [stopAsked(kit), currentBatch()];
    if (asked && batch) { stopBatch(batch, asked === 'now'); return 'batch started, and stopped at once'; }
    return 'batch started';
  }
  const text = readText(log) ?? '';
  if (/usage limit|limit reached|rate.limit/i.test(text)) {
    pauseWatch(usageLimitReset(log) ?? Math.floor(Date.now() / 1000) + 3600, `Claude usage limit (${kit.key})`);
    notify('Factory paused: Claude usage limit', 'the loop starts again after it resets', { everywhere: true });
  }
  return `could not start a batch: ${linesOf(text).filter(Boolean).slice(-2).join(' ')}`;
}
