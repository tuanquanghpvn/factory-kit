// factory-loop run --all: the loops of every repository of this machine, for a container or a service.
import { onEnd, now, remove, utc } from '../lib/files.ts';
import { exitCode, signal, start, type Started } from '../lib/proc.ts';
import { die, exit, say } from '../lib/io.ts';
import { installHubCommand } from '../lib/kit.ts';
import { claimFolder, hubRepos, loopRunner, loopsIn, type HubRepo } from '../lib/loop.ts';
import { inWatch } from '../watch/control.ts';
import { loopHealth, tellStopped } from '../watch/health.ts';
import { handBackAll } from '../watch/stop.ts';
import { factoryCommand, pollMs } from './run.ts';

/** Seconds until a loop that ended although it is on is started again, and between two looks at the
 *  beats of all. */
const AGAIN = Number(process.env['FACTORY_LOOP_AGAIN'] || 60);
/** Less than the stop_grace_period in docker/compose.yaml. */
const HAND_BACK_WITHIN = 100;

/** Runs a loop for each repository where it is on, also one that is turned on later, until it is
 *  stopped. INTERVAL: null for the setting of each. HANDBACK: a stop also stops the work and hands it
 *  back, since the end of a container or service would kill it. */
export async function runEverywhere(interval: number | null, handBack: boolean): Promise<void> {
  if (!claimFolder(inWatch('all-runner'))) die('factory loop run --all runs already on this machine');
  onEnd(() => remove(inWatch('all-runner')));
  installHubCommand();
  const loops = new Map<string, Started>();
  const stopped = stopSignal();
  say(`${utc()} loop: every repository where it is on (log: ${inWatch('watch.log')})`);

  const notBefore = new Map<string, number>();
  const run = (repo: HubRepo): void => {
    const args = ['run', ...(interval === null ? [] : ['--interval', String(interval)])];
    const loop = start(...factoryCommand('loop', args), { cwd: repo.checkout, env: { FACTORY_REPO: repo.checkout }, stdout: 'inherit' });
    loops.set(repo.key, loop);
    notBefore.set(repo.key, now() + AGAIN);
    void loop.done.then(() => loops.delete(repo.key));
  };
  for (let looked = now(); !stopped.name;) {
    for (const repo of hubRepos()) {
      if (loops.has(repo.key) || now() < (notBefore.get(repo.key) ?? 0)) continue;
      if (loopsIn(repo.key) && loopRunner(repo.data) === null) run(repo);
    }
    if (now() - looked >= AGAIN) { looked = now(); tellStopped(loopHealth()); }
    await Promise.race([stopped.come, new Promise((r) => { setTimeout(r, pollMs()); })]);
  }
  for (const { pid } of loops.values()) if (pid) signal(pid, 'SIGTERM');
  await Promise.all([...loops.values()].map((l) => l.done));
  if (handBack) {
    say(`${utc()} loop: stopped; what runs is handed back`);
    await handBackAll(HAND_BACK_WITHIN);
  }
  exit(exitCode(null, stopped.name));
}
/** The first signal that asks to stop; later ones change nothing. */
function stopSignal(): { name: string; come: Promise<void> } {
  const { promise, resolve } = Promise.withResolvers<void>();
  const stopped = { name: '', come: promise };
  for (const name of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(name, () => { stopped.name ||= name; resolve(); });
  return stopped;
}
