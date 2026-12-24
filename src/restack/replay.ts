// Moves the commits of one stacked pull request onto another base.
import fs from 'node:fs';
import path from 'node:path';
import { closeContainer, openContainer } from '../container/container.ts';
import { containerProblem, inContainers } from '../container/settings.ts';
import { config } from '../lib/config.ts';
import { remove } from '../lib/files.ts';
import { log } from '../lib/io.ts';
import { inKit, installDeps, kit } from '../lib/kit.ts';
import { git, gitOk, run } from '../lib/proc.ts';
import { runLong } from '../lib/stop.ts';
import { linesOf } from '../lib/text.ts';

export interface Range {
  branch: string;
  head: string;        // of the branch on origin
  base: string;        // what it was built on
  implBase: string;    // the last commit that is not the implementer's (the spec); '' without one
}
export type Replayed =
  | { status: 'done'; head: string; implBase: string; gates: string }
  | { status: 'conflict'; files: string[] }
  | { status: 'branch-moved' }
  | { status: 'no-worktree' };

/** Replays BASE..HEAD onto ONTO, runs the gates, and force-pushes with a lease. Nothing is pushed when
 *  that conflicts, or when the branch moved on origin meanwhile. TEMP: a folder for logs. */
export async function replay(pr: number, r: Range, onto: string, temp: string): Promise<Replayed> {
  const wt = path.join(kit.worktrees, `restack-${pr}`);
  const drop = (): void => { closeContainer(); git(['worktree', 'remove', '--force', wt]); };
  drop();   // one that a stop left behind
  remove(wt);
  git(['worktree', 'prune']);
  if (run('git', ['worktree', 'add', '-q', '--detach', wt, r.head]).code !== 0) return { status: 'no-worktree' };
  try {
    if (!gitOk(['rebase', '-q', '--empty=keep', '--onto', onto, r.base], wt)) {
      const files = linesOf(git(['diff', '--name-only', '--diff-filter=U'], wt) ?? '').slice(0, 20);
      git(['rebase', '--abort'], wt);
      return { status: 'conflict', files };
    }
    const head = git(['rev-parse', 'HEAD'], wt) ?? '';
    const gates = await gatesAt(pr, wt, r.branch, temp);
    closeContainer();
    if (!gitOk(['push', '-q', `--force-with-lease=refs/heads/${r.branch}:${r.head}`, 'origin', `${head}:refs/heads/${r.branch}`], wt)) return { status: 'branch-moved' };
    return { status: 'done', head, implBase: newImplBase(r, onto, head), gates };
  } finally { drop(); }
}
/** The replayed commit at the same place as the old one. */
function newImplBase({ base, implBase }: Range, onto: string, head: string): string {
  const place = implBase ? Number(git(['rev-list', '--count', `${base}..${implBase}`]) ?? 0) : 0;
  return place ? linesOf(git(['rev-list', '--reverse', `${onto}..${head}`]) ?? '')[place - 1] || onto : onto;
}
/** RUN_IN=container: like a run, in a container of its own. */
async function gatesAt(pr: number, wt: string, branch: string, temp: string): Promise<string> {
  if (inContainers()) {
    const problem = containerProblem() || await openContainer({ id: `restack-${pr}`, job: `restack ${pr}`, worktree: wt, branch: '', bases: [branch], fresh: false, logs: temp });
    if (problem) { log(`  no container for the gates: ${problem}`); return 'FACTORY_GATES: status=ERROR (no container)'; }
  }
  return runGates(wt, temp);
}
async function runGates(wt: string, temp: string): Promise<string> {
  if (!(await installDeps(wt, path.join(temp, 'setup.log'), config.SETUP_CMD)).ok) log('  dependency install failed (see the gates)');
  const out = path.join(temp, 'gates.log');
  await runLong('bash', [inKit('scripts', 'gates.sh'), 'full'], { cwd: wt, stdout: out });
  return linesOf(fs.readFileSync(out, 'utf8')).findLast((l) => l.startsWith('FACTORY_GATES:')) ?? 'FACTORY_GATES: status=ERROR (no verdict)';
}
