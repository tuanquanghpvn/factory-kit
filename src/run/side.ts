// The side worktree: a second copy of the code next to the run's worktree, to try and review a change in.
// Nothing that is written in it can reach the branch.
import fs from 'node:fs';
import path from 'node:path';
import { containerOf } from '../container/container.ts';
import { gitFileIntact } from '../container/own-git.ts';
import { config } from '../lib/config.ts';
import { baseFrom, dropSideWorktree, installDeps, namesDependencies, sideWorktree } from '../lib/kit.ts';
import { git, gitOk, run } from '../lib/proc.ts';
import type { Run } from './run.ts';

type Place = Pick<Run, 'worktree'>;

/** The side worktrees that this process made, each with the commit whose dependencies it has; '' for none yet. */
const made = new Map<string, string>();

/** Not in a container run: the container has only the run's worktree, and the change must not run on the host. */
export const sideAllowed = (r: Place): boolean => !containerOf(r.worktree);

/** The side worktree at COMMIT, clean and with its dependencies; the output of an install goes to LOG, and what git
 *  says when it cannot be made. */
export async function putSide(r: Place, commit: string, log: string): Promise<{ dir: string } | { problem: string }> {
  const dir = sideWorktree(r.worktree);
  if (!reuse(dir, commit) && !make(r, dir, commit, log)) return { problem: 'the side worktree could not be made' };
  if (installDue(dir, commit)) {
    made.set(dir, '');   // an install that fails or is cut short leaves no known state
    if (!(await installDeps(dir, log, config.SETUP_CMD)).ok) return { problem: `the setup of the side worktree failed (${path.basename(log)})` };
    made.set(dir, commit);
  }
  return { dir };
}

/** Cleans the one that is there; ignored files, such as the dependencies, stay. False when it has to be made. */
function reuse(dir: string, commit: string): boolean {
  // Code that ran in it can have changed its git: without its own .git file, git would work on another repository.
  return made.has(dir) && gitFileIntact(dir)
    // HEAD is detached first, or a reset would move the branch that something in there put it on.
    && gitOk(['update-ref', '--no-deref', 'HEAD', commit], dir)
    && gitOk(['reset', '-q', '--hard', commit], dir) && gitOk(['clean', '-q', '-ffd'], dir);
}
function make(r: Place, dir: string, commit: string, log: string): boolean {
  dropSideWorktree(r.worktree);
  made.set(dir, '');
  const added = run('git', ['worktree', 'add', '-q', '--detach', dir, commit], { cwd: baseFrom(r.worktree), stderr: 'keep' });
  if (added.code !== 0) fs.writeFileSync(log, added.stderr);   // a person can see why
  return added.code === 0;
}
function installDue(dir: string, commit: string): boolean {
  const from = made.get(dir);
  if (!from) return true;
  const files = git(['diff', '--name-only', '--no-renames', '-z', from, commit], dir)?.split('\0').filter(Boolean);
  return !files || (config.SETUP_CMD ? files.length > 0 : namesDependencies(files));
}

/** Only one that this run made: a run that was refused must not take that of the run that works on the issue. */
export function dropSide(r: Place): void {
  if (made.delete(sideWorktree(r.worktree))) dropSideWorktree(r.worktree);
}
