// A run and its container: when it is made, and made again.
import { claudeProblem } from '../lib/loop.ts';
import { config } from '../lib/config.ts';
import { log } from '../lib/io.ts';
import { endWith, inRun, type Run } from '../run/run.ts';
import { closeContainer, containerLost, containerOf, openContainer, wasTampered } from './container.ts';
import { inContainers } from './settings.ts';

const open = (r: Run, fresh: boolean): Promise<string> => openContainer({ id: r.id, job: `issue ${r.issue}`, worktree: r.worktree, branch: r.branch,
  bases: [r.base, r.trunk, r.branch], fresh, logs: inRun(r, 'container') });

/** With RUN_IN=container: from here on the worktree is worked in there only. To be called as soon as there is
 *  one, before anything looks at its files. FRESH: git made it without them. */
export async function enterContainer(r: Run, fresh: boolean): Promise<void> {
  if (!inContainers() || containerOf(r.worktree)) return;
  const problem = await open(r, fresh);
  if (problem) {
    log(`no container for this run: ${problem}`);
    endWith(r, 5, 'setup_failed', 'container', problem);
  }
  if (!config.CLAUDE_PREFLIGHT || r.finishOnly) return;
  const claude = claudeProblem(inRun(r, 'claude-check.json'), r.worktree);
  if (claude === null) { log('claude check ok, in the container'); return; }
  log(`Claude Code did not start in the container: ${claude}`);
  log('nothing was claimed. Check the sign-in that the runner has in its environment, then rerun.');
  endWith(r, 5, 'preflight_failed', 'claude_unavailable', claude);
}
/** Why the run ends, when that is its container: it ended under the run (then there is another one, so that the work
 *  can be saved), or an agent replaced the .git file. */
export async function containerFailure(r: Run): Promise<'' | 'container_lost' | 'worktree_tampered'> {
  if (wasTampered()) return 'worktree_tampered';
  if (!containerLost()) return '';
  closeContainer();
  const problem = await open(r, false);
  if (problem) log(`  no other container either: ${problem}`);
  wasTampered();
  return 'container_lost';
}
/** The flag for git worktree add: the files are written in the container. */
export const withoutFiles = (): string[] => (inContainers() ? ['--no-checkout'] : []);
