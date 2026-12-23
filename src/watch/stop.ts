// Stops what the factory runs on this machine, in every repository.
import path from 'node:path';
import { stopBatch } from '../batch/control.ts';
import { currentBatch, workerPid } from '../batch/state.ts';
import { names } from '../lib/files.ts';
import { log } from '../lib/io.ts';
import { fcmd } from '../lib/kit.ts';
import { hubRepos, pauseWatch, runningPid } from '../lib/loop.ts';
import { signal } from '../lib/proc.ts';
import { UNTIL_RESUMED } from './control.ts';

/** NOW: running issues are handed back and code reviews stopped; else they finish. */
export function stopEverything(now: boolean): void {
  pauseWatch(UNTIL_RESUMED, 'stopped with factory stop');
  log(`loop paused (start it again with: ${fcmd('loop')} resume, or ${fcmd('loop')} start in a repository)`);
  let found = false;
  for (const { key, data } of hubRepos()) {
    const batch = workerPid(data) === null ? null : currentBatch(data);
    if (batch) {
      found = true;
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
  }
  if (!found) log('nothing was running');
}
