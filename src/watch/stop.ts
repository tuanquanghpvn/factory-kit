// Stops what the factory runs on this machine, in every repository.
import path from 'node:path';
import { signalRuns, stopBatch } from '../batch/control.ts';
import { currentBatch, has, workerPid } from '../batch/state.ts';
import { names } from '../lib/files.ts';
import { log } from '../lib/io.ts';
import { fcmd } from '../lib/kit.ts';
import { activeIn, hubRepos, pauseWatch, runningPid } from '../lib/loop.ts';
import { signal, sleep } from '../lib/proc.ts';
import { activeRoutine } from '../routines/record.ts';
import { inWatch, STOPPED, STOPPED_NOW, UNTIL_RESUMED } from './control.ts';

/** Whether one ran there. */
export function stopRoutine(data: string, key: string, now: boolean): boolean {
  const active = activeRoutine(data);
  if (!active) return false;
  log(now ? `${key}: stopping the routine ${active.routine}` : `${key}: the routine ${active.routine} finishes`);
  const pid = runningPid(path.join(data, 'routines', 'active', 'pid'));
  if (now && pid !== null && !signal(-pid, 'SIGTERM')) signal(pid, 'SIGTERM');
  return true;
}

/** NOW: running issues are handed back, code reviews and routines stopped; else they finish. */
export function stopEverything(now: boolean): void {
  pauseWatch(UNTIL_RESUMED, now ? STOPPED_NOW : STOPPED);   // first: a check that is under way starts nothing after it
  log(`loop paused (start it again with: ${fcmd('loop')} resume, or ${fcmd('loop')} start in a repository)`);
  if (!stopRunning(now)) log('nothing was running');
}
/** Whether anything ran. */
function stopRunning(now: boolean): boolean {
  let found = false;
  for (const { key, data } of hubRepos()) {
    const batch = workerPid(data) === null ? null : currentBatch(data);
    if (batch) found = true;
    if (batch && now && has(batch, 'stop-now')) signalRuns(batch);   // asked before: for a run that had only just started
    else if (batch) {
      log(`${key}: stopping its batch${now ? ' now' : ''}`);
      stopBatch(batch, now, data);
    }
    const reviews = path.join(data, 'reviews', 'active');
    for (const pr of names(reviews)) {
      const pid = runningPid(path.join(reviews, pr, 'pid'));
      if (pid === null) continue;
      found = true;
      log(now ? `${key}: stopping the code review of #${pr}` : `${key}: the code review of #${pr} finishes`);
      if (now && !signal(-pid, 'SIGTERM')) signal(pid, 'SIGTERM');
    }
    if (stopRoutine(data, key, now)) found = true;
  }
  return found;
}

/** Stops all work now and waits until it is handed back, at most SECONDS: for a container or a service,
 *  whose end kills what is left. The loop stays on and is not paused. */
export async function handBackAll(seconds: number): Promise<void> {
  const end = Date.now() + seconds * 1000;
  // A check that still goes on can start something at any moment.
  const busy = (): boolean => runningPid(inWatch('tick.lock', 'pid')) !== null || hubRepos().some((r) => activeIn(r.data) > 0);
  for (let i = 0; busy(); i++) {
    if (Date.now() >= end) { log(`still running after ${seconds} s: the next check hands it back`); return; }
    if (i % 10 === 0) stopRunning(true);
    await sleep(500);
  }
}
