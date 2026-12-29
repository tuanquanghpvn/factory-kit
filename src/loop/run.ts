// factory-loop run: makes the checks of this repository until the loop is off.
import path from 'node:path';
import fs from 'node:fs';
import { config } from '../lib/config.ts';
import { now, onEnd, remove, utc } from '../lib/files.ts';
import { die, say } from '../lib/io.ts';
import { fcmd, inData, inKit, installHubCommand, kit } from '../lib/kit.ts';
import { claimFolder, loopListening, loopsIn, runnerOf } from '../lib/loop.ts';
import { newsCount, newsTold } from '../lib/news.ts';
import { run, sleep, start, which } from '../lib/proc.ts';
import { cleanUpWhenStopped } from '../lib/stop.ts';
import { inWatch } from '../watch/control.ts';
import { beat } from '../watch/health.ts';
import { lastCheck } from '../watch/status.ts';

export const pollMs = (): number => Number(process.env['FACTORY_BATCH_POLL'] || 15) * 1000;
export function runnerText(): string {
  const r = runnerOf(kit.data);
  return `pid ${r?.pid ?? ''}, in ${r?.folder ?? ''}`;
}

/** GitHub's mark (ETag) of the issue or pull request here that changed last: one short call, so that the loop can ask
 *  often and need not wait for its interval to see new work. Asked with the MARK of the look before, GitHub answers
 *  "not modified" while nothing changed, and that does not count against the rate limit. MARK again when GitHub
 *  cannot be asked. */
const lookAtGitHub = (mark: string): string =>
  /^etag:\s*(.+)$/mi.exec(run('gh', ['api', 'repos/{owner}/{repo}/issues?state=all&sort=updated&per_page=1', '-i',
    ...(mark ? ['-H', `If-None-Match: ${mark}`] : [])], { cwd: kit.repo, stderr: 'drop' }).stdout)?.[1]?.trim() || mark;

/** INTERVAL: seconds between checks. SESSION: end when news waits and no session listens. */
export async function runLoop(interval: number, session: boolean): Promise<void> {
  if (!loopsIn(kit.key)) die(`the loop is off in ${kit.key}: ${fcmd('loop')} start first`);
  // Of two that start at once, one runs the loop.
  const claimed = claimFolder(inData('loop-runner'), () => {
    fs.writeFileSync(inData('loop-runner', 'info'), `${utc()}\n${interval}\n${kit.repo}\n`);
    fs.writeFileSync(inData('loop-runner', 'rex-block'), process.env['REX_BLOCK'] ?? '');
  });
  if (!claimed) { say(`loop: runs already in ${kit.key} (${runnerText()})`); return; }
  onEnd(() => remove(inData('loop-runner')));
  cleanUpWhenStopped();
  installHubCommand();
  fs.mkdirSync(inWatch(), { recursive: true });
  say(`loop: checks ${kit.key} every ${interval} s, until this ends (log: ${inWatch('watch.log')})`);

  const grace = Number(process.env['FACTORY_LISTEN_GRACE'] || 120);
  let [next, nextLook, seen] = [0, 0, ''];
  let unheardSince: number | null = null;
  while (loopsIn(kit.key)) {
    // Between two checks, a look every WATCH_LOOK seconds: something new on GitHub is checked at once.
    let mark = seen;
    if (config.WATCH_LOOK && now() >= nextLook) { nextLook = now() + config.WATCH_LOOK; mark = lookAtGitHub(seen); }
    if (now() >= next || mark !== seen) {
      next = now() + interval;
      seen = mark;
      if (await check()) beat(interval);
    }
    // A session reads this output only when the command ends. So when nobody told the news for a while,
    // ending is how to make the session listen again.
    if (session) {
      if (newsCount(kit.data) <= newsTold(kit.data) || loopListening(kit.data)) unheardSince = null;
      else if (unheardSince === null) unheardSince = now();
      else if (now() - unheardSince >= grace) {
        say('loop: news waits and no session listens. The loop is still on: start both again in the background, factory-loop wait --news and factory-loop run --session');
        return;
      }
    }
    await sleep(config.WATCH_LOOK ? Math.min(pollMs(), config.WATCH_LOOK * 1000) : pollMs());
  }
  say(`loop: off in ${kit.key}`);
}

/** The command line of factory NAME. After an update of the plugin this kit's folder can be gone while the
 *  loop still runs: the terminal command finds the new one. */
export function factoryCommand(name: string, args: string[]): [string, string[]] {
  const own = which(inKit('bin', `factory-${name}`));
  return own ? [own, args] : [path.join(kit.hub, 'bin', 'factory'), [name, ...args]];
}
/** One check; whether it came to its end. */
async function check(): Promise<boolean> {
  const code = await start(...factoryCommand('watch', ['tick', kit.key]), { stdout: inWatch('watch.log'), append: true }).done;
  for (const r of lastCheck()?.repos ?? []) {
    if (r.key === kit.key && r.started?.length) say(`${r.at} started ${r.started.join(', ')}`);
  }
  return code === 0;
}
