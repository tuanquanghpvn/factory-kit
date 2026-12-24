// Git on this machine for a worktree that a container had. An agent could write there, and what its .git leads to
// has settings, which name programs to run and where to push. So git is told its folder, as this
// repository knows it, and never looks for it from the worktree. The .git file is checked before anyone
// else uses the worktree, and put back.
import fs from 'node:fs';
import path from 'node:path';
import { names, readText, realDir, remove } from '../lib/files.ts';
import { gitGuard } from '../lib/proc.ts';

const OBJECTS_ONLY = ['cat-file', 'rev-parse', 'rev-list', 'show', 'log', 'merge-base', 'ls-tree', 'push', 'fetch', 'ls-remote', 'remote', 'config'];
/** Whether this git command looks only at commits, which the repository here has as well, or at origin. All
 *  others, also one that is not known here, work on files that an agent can write, so they run in there. */
export function readsCommits(args: readonly string[]): boolean {
  let i = 0;
  while (args[i]?.startsWith('-')) i += args[i] === '-c' || args[i] === '-C' ? 2 : 1;
  const [verb = '', ...rest] = args.slice(i);
  const end = rest.indexOf('--');
  const words = (end < 0 ? rest : rest.slice(0, end)).filter((a) => !a.startsWith('-'));
  if (words.some((w) => /^(?:MERGE|CHERRY_PICK|REVERT|REBASE|ORIG)_HEAD$/.test(w))) return false;   // what is under way there
  if (verb === 'symbolic-ref') return words.length < 2 && !rest.some((a) => a === '-d' || a === '--delete');
  if (verb === 'diff') return !rest.includes('--cached') && !rest.includes('--staged') && !rest.includes('--no-index') && (words.length >= 2 || !!words[0]?.includes('..'));
  return OBJECTS_ONLY.includes(verb);
}

/** In the git folder of a worktree, where no container reaches: one has had it. */
const MARK = 'factory-container';
let common = '';
/** The repository whose worktrees these are: its git folder. */
export const ownRepository = (folder: string): void => { common = folder; };

const same = (a: string, b: string): boolean => a === b || (realDir(a) ?? a) === (realDir(b) ?? b);
/** The git folder of a worktree as the repository lists it; null when it lists none there. */
export function gitFolderOf(worktree: string): string | null {
  if (!common) return null;
  for (const name of names(path.join(common, 'worktrees'))) {
    const folder = path.join(common, 'worktrees', name);
    const at = readText(path.join(folder, 'gitdir'))?.trim();
    if (at && same(path.dirname(path.resolve(folder, at)), worktree)) return folder;
  }
  return null;
}
export const markContained = (folder: string): void => fs.writeFileSync(path.join(folder, MARK), '');
/** Whether a container had this worktree. */
export const wasContained = (worktree: string): boolean => { const f = gitFolderOf(worktree); return f !== null && fs.existsSync(path.join(f, MARK)); };

/** What makes git use this folder, whatever the worktree says. */
export const ownGit = (worktree: string, folder: string): Record<string, string> => ({ GIT_DIR: folder, GIT_COMMON_DIR: common, GIT_WORK_TREE: worktree });
gitGuard((command, args, cwd) => {
  const folder = cwd === common ? null : gitFolderOf(cwd);
  if (!folder || !fs.existsSync(path.join(folder, MARK))) return null;
  // Its files are an agent's: also git would run what a repository among them names.
  if (command !== 'git' || !readsCommits(args)) throw new Error(`${[command, ...args].slice(0, 2).join(' ')} does not run on this machine in ${cwd}: a container had that worktree`);
  return ownGit(cwd, folder);
});

/** Its .git file, under any spelling that the file system takes for the same, is the one that git made. */
export function gitFileIntact(worktree: string): boolean {
  const folder = gitFolderOf(worktree);
  const file = path.join(worktree, '.git');
  try {
    const named = /^gitdir: ([^\n]+)\n?$/.exec(fs.lstatSync(file).isFile() ? fs.readFileSync(file, 'utf8') : '')?.[1];
    return folder !== null && named !== undefined && same(path.resolve(worktree, named), folder);
  } catch { return false; }
}
/** Puts it back in a worktree that a container had. True when it was another one. */
export function mendGitFile(worktree: string): boolean {
  if (!fs.existsSync(worktree) || !wasContained(worktree) || gitFileIntact(worktree)) return false;
  const file = path.join(worktree, '.git');
  remove(file);
  fs.writeFileSync(file, `gitdir: ${gitFolderOf(worktree)}\n`, { flag: 'wx' });
  return true;
}
/** Each spelling of .git that is the same file here (macOS), for a container on Linux that tells them apart. */
export function spellingsOfGit(worktree: string): string[] {
  const { ino, dev } = fs.lstatSync(path.join(worktree, '.git'));
  return Array.from({ length: 8 }, (_, bits) => '.' + [...'git'].map((c, i) => (bits & (1 << i) ? c.toUpperCase() : c)).join(''))
    .filter((name) => { try { const s = fs.lstatSync(path.join(worktree, name)); return s.ino === ino && s.dev === dev; } catch { return false; } });
}
