// Whether the checks of the loop go on where it is on: after each one its runner leaves a beat,
// <data>/loop-beat ("EPOCH INTERVAL"). Checks that stopped are told once: <data>/loop-stopped holds
// since when that is known, and "told".
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../lib/config.ts';
import { isFile, now, readText, remove, utc, withLock, writeAtomic } from '../lib/files.ts';
import { say } from '../lib/io.ts';
import { fcmd, inData } from '../lib/kit.ts';
import { hubRepos, loopsIn, runnerOf, type HubRepo } from '../lib/loop.ts';
import { notifyFor } from '../lib/news.ts';

export const beat = (interval: number): void => writeAtomic(inData('loop-beat'), `${now()} ${interval}\n`);

/** Without a runner the next check may be this late: the session or terminal can be starting again. */
const LATE = 120;
/** Why nothing checks a repository any more, or null. A check may take WATCH_STALE_AFTER seconds, as it
 *  can wait for another repository's and run gates (factory restack). */
export function checksStopped({ data }: HubRepo): string | null {
  const [at = 0, every = 0] = (readText(path.join(data, 'loop-beat')) ?? '').split(' ').map(Number);
  const runner = runnerOf(data);
  if (!runner) {
    if (now() - at <= every + LATE) return null;
    return `nothing makes its checks; ${at ? `the last one was at ${utc(at)}` : 'there was none yet'}`;
  }
  const since = Math.max(at, Math.floor((Date.parse(runner.since) || 0) / 1000));
  if (now() - since <= (runner.interval ?? every) + config.WATCH_STALE_AFTER) return null;
  return `no check has ended since ${utc(since)}, though pid ${runner.pid} should make them`;
}

export interface Health { repo: HubRepo; stopped: string | null }
/** Every repository of this machine where the loop is on. */
export const loopHealth = (): Health[] => hubRepos().filter((r) => loopsIn(r.key)).map((repo) => ({ repo, stopped: checksStopped(repo) }));

/** Tells what stopped, once until the checks go on again; only when a later look still finds it so, as a
 *  machine that wakes up needs a moment. */
export function tellStopped(all: readonly Health[]): void {
  const grace = Number(process.env['FACTORY_STOPPED_GRACE'] || 120);
  for (const { repo, stopped } of all) {
    const file = path.join(repo.data, 'loop-stopped');
    if (stopped === null) { if (isFile(file)) remove(file); continue; }
    // Several can look at the same time: one of them tells.
    const tell = withLock(file, () => {
      const [since = '', told] = (readText(file) ?? '').trim().split(' ');
      if (!since) { fs.writeFileSync(file, `${now()}\n`); return false; }
      if (told || now() - Number(since) < grace) return false;
      fs.writeFileSync(file, `${since} told\n`);
      return true;
    });
    if (tell) notifyFor(repo, 'Factory: the loop has stopped', `${stopped}. See: ${fcmd('loop')} status`);
  }
}

/** factory loop health: 1 when checks stopped somewhere. */
export function printHealth(asJson: boolean): number {
  const all = loopHealth();
  tellStopped(all);
  if (asJson) say(JSON.stringify(all.map(({ repo, stopped }) => ({ key: repo.key, ok: stopped === null, stopped })), null, 2));
  else if (!all.length) say('loop: off in every repository');
  else for (const { repo, stopped } of all) say(`${repo.key}: ${stopped === null ? 'ok' : `STOPPED: ${stopped}`}`);
  return all.some((h) => h.stopped !== null) ? 1 : 0;
}
