// Git on this machine for a worktree that a container had. An agent could write there, and what its .git leads to
// has settings, which name programs to run and where to push. So git is told its folder, as this
// repository knows it, never looks for it from the worktree, and does not start there. The .git file is checked before anyone
// else uses the worktree, and put back.
import fs from 'node:fs';
import path from 'node:path';
import { names, readText, realDir, remove } from '../lib/files.ts';
import { log } from '../lib/io.ts';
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
let [common, checkout] = ['', ''];
/** The repository whose worktrees these are: its git folder, and its own checkout. */
export const ownRepository = (folder: string, top: string): void => { [common, checkout] = [folder, top]; };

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

/** What makes git use this folder, whatever the worktree says. It runs in the checkout of the user: a program that
 *  their settings name by a relative path, a hook and .gitattributes are theirs, not the files of an agent. */
export const ownGit = (folder: string): { cwd: string; env: Record<string, string> } => ({ cwd: checkout, env: { GIT_DIR: folder, GIT_COMMON_DIR: common, GIT_WORK_TREE: checkout } });
gitGuard((command, args, cwd) => {
  const folder = cwd === common ? null : gitFolderOf(cwd);
  if (!folder || !fs.existsSync(path.join(folder, MARK))) return null;
  // Its files are an agent's: also git would run what a repository among them names.
  if (command !== 'git' || !readsCommits(args)) throw new Error(`${[command, ...args].slice(0, 2).join(' ')} does not run on this machine in ${cwd}: a container had that worktree`);
  return ownGit(folder);
});

/** An agent can close the folder itself, to its owner too. */
function open(worktree: string): void {
  try {
    const s = fs.lstatSync(worktree);
    if (s.isDirectory() && (s.mode & 0o700) !== 0o700) fs.chmodSync(worktree, (s.mode & 0o777) | 0o700);
  } catch { /* what needs it says so */ }
}
/** Its .git file, under any spelling that the file system takes for the same, is the one that git made. */
export function gitFileIntact(worktree: string): boolean {
  const folder = gitFolderOf(worktree);
  const file = path.join(worktree, '.git');
  open(worktree);
  try {
    const named = /^gitdir: ([^\n]+)\n?$/.exec(fs.lstatSync(file).isFile() ? fs.readFileSync(file, 'utf8') : '')?.[1];
    return folder !== null && named !== undefined && same(path.resolve(worktree, named), folder);
  } catch { return false; }
}
/** Puts it back in a worktree that a container had. True when it was another one. Never fails: the run still has to be handed back. */
export function mendGitFile(worktree: string): boolean {
  if (!fs.existsSync(worktree) || !wasContained(worktree) || gitFileIntact(worktree)) return false;
  const file = path.join(worktree, '.git');
  try {
    try { remove(file); } catch { fs.renameSync(file, `${file}-replaced-${Date.now()}`); }   // with folders in it that are closed
    fs.writeFileSync(file, `gitdir: ${gitFolderOf(worktree)}\n`, { flag: 'wx' });
  } catch (e) { log(`the .git file of ${worktree} was replaced, and the original could NOT be put back: run no git there (${e instanceof Error ? e.message : String(e)})`); }
  return true;
}
/** Moves the files of such a worktree to the folder TO, for a person to look at: no git finds its way from there. False when
 *  that cannot be done, as on another disk. */
export function moveFiles(worktree: string, to: string): boolean {
  open(worktree);
  try {
    fs.renameSync(worktree, to);
    remove(path.join(to, '.git'));
    return true;
  } catch { return false; }
}
/** Each spelling of .git that is the same file here (macOS), for a container on Linux that tells them apart. */
export function spellingsOfGit(worktree: string): string[] {
  const { ino, dev } = fs.lstatSync(path.join(worktree, '.git'));
  return Array.from({ length: 8 }, (_, bits) => '.' + [...'git'].map((c, i) => (bits & (1 << i) ? c.toUpperCase() : c)).join(''))
    .filter((name) => { try { const s = fs.lstatSync(path.join(worktree, name)); return s.ino === ino && s.dev === dev; } catch { return false; } });
}
