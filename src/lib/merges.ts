// What git would merge, and where a change starts once its base was merged into its branch.
import { git, gitOk, run } from './proc.ts';

export const isAncestor = (older: string, newer: string, cwd?: string): boolean => gitOk(['merge-base', '--is-ancestor', older, newer], cwd);

export interface Merged { tree: string; clean: boolean; conflicts: string[] }
/** Merges THEIRS into OURS without touching a worktree. Null when git cannot tell: a commit that is not
 *  there, or a git before 2.38. */
export function mergeTree(ours: string, theirs: string, cwd?: string): Merged | null {
  const r = run('git', ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', ours, theirs], { cwd, stderr: 'drop' });
  const [tree = '', ...files] = r.stdout.split('\0').filter(Boolean);
  if (r.code > 1 || !/^[0-9a-f]{40,64}$/.test(tree)) return null;
  return { tree, clean: r.code === 0, conflicts: [...new Set(files)] };
}

/** A change on a branch started at START, built on BASE. BASED is the last commit of the base branch that
 *  the branch has (or will have after a merge). When that came in later, by a merge, the change must not be measured from
 *  START: everything the base brought would count as part of it, its size, its tests and its protected files.
 *  It is then measured from START and BASED merged, a commit that is on no branch and is the same every
 *  time. Null when those two conflict: the base changed what the change was built on (its spec, or a
 *  regression test). */
export function changeStart(start: string, base: string, based: string, cwd?: string): { implBase: string; baseSha: string } | null {
  if (isAncestor(based, start, cwd)) return { implBase: start, baseSha: base };
  if (isAncestor(start, based, cwd)) return { implBase: based, baseSha: based };
  const merged = mergeTree(start, based, cwd);
  if (!merged?.clean) return null;
  const who = { NAME: 'factory', EMAIL: 'factory@localhost', DATE: '2000-01-01T00:00:00Z' };
  const env = Object.fromEntries(Object.entries(who).flatMap(([k, v]) => [[`GIT_AUTHOR_${k}`, v], [`GIT_COMMITTER_${k}`, v]]));
  const made = run('git', ['commit-tree', merged.tree, '-p', start, '-p', based, '-m', 'factory: where the change starts'], { cwd, env, stderr: 'drop' });
  return made.code === 0 ? { implBase: made.stdout.trim(), baseSha: based } : null;
}
/** The last commit of the base branch that BRANCH has. */
export const basedOn = (base: string, branch: string, cwd?: string): string | null => git(['merge-base', base, branch], cwd);
