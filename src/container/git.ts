// The commits of a run in a container. In there is a repository of its own, made from what the run needs. It
// has no hooks, settings or objects in common with the one here: a hook or a setting that an agent writes is
// never read by a git of this machine. Commits come back as a bundle, which git checks as it checks a fetch.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { readText, remove, tempDir } from '../lib/files.ts';
import { kit } from '../lib/kit.ts';
import { capture, git, run } from '../lib/proc.ts';
import { gitFileIntact, gitFolderOf, ownGit } from './own-git.ts';

/** The folder that the .git file of a worktree names. */
const folderNamedBy = (worktree: string): string | null => {
  const named = /^gitdir: (.+)$/m.exec(readText(path.join(worktree, '.git')) ?? '')?.[1];
  return named ? path.resolve(worktree, named) : null;
};
/** Where a git in there finds its repository: the .git file says it, once it is known to be the original. */
export const folderThere = (worktree: string): string | null => (gitFileIntact(worktree) ? folderNamedBy(worktree) : null);
/** git for a worktree, past the way into its container: only for what touches no file of it. Not started in it, and
 *  its folder is the one that the repository here lists. */
const here = (worktree: string, args: readonly string[]): string | null => {
  const folder = gitFolderOf(worktree);
  return folder && capture('git', args, { ...ownGit(folder), stderr: 'drop' });
};
export const headHere = (worktree: string): string | null => here(worktree, ['rev-parse', 'HEAD']);
const SHA = /^[0-9a-f]{40,64}$/;
const isCommit = (sha: string): boolean => git(['cat-file', '-t', sha], kit.repo) === 'commit';

type Exec = (command: readonly string[], options?: { input?: string | Uint8Array; to?: number; from?: number }) => { code: number; stdout: Buffer };
/** Without a name or password in it. */
const plainUrl = (url: string): string => url.replace(/^([a-z+]+:\/\/)[^/@]*@/, '$1');

/** Sends commits with all that they build on, except what is on KNOWN. */
function sendObjects(exec: Exec, commits: readonly string[], known: readonly string[]): boolean {
  const dir = tempDir('factory-objects');
  const file = path.join(dir, 'pack');
  const fd = fs.openSync(file, 'w+');
  try {
    const made = spawnSync('git', ['pack-objects', '--revs', '--stdout', '--delta-base-offset', '-q'],
      { cwd: kit.repo, input: [...commits, ...known.map((k) => `^${k}`)].join('\n') + '\n', stdio: ['pipe', fd, 'inherit'] });
    if (made.status !== 0) return false;
    const from = fs.openSync(file, 'r');
    try { return exec(['git', 'index-pack', '--stdin', '--fix-thin'], { from }).code === 0; } finally { fs.closeSync(from); }
  } finally { fs.closeSync(fd); remove(dir); }
}
/** Makes the repository in there, at the commit of the worktree and on BRANCH ('': on none), with the
 *  branches of origin that BASES names, the trunk, and the tags so far: nobody else's work. FRESH: the
 *  worktree is still empty and is filled; else its files stay as they are. What went wrong, or ''. */
export function sendRepository(exec: Exec, worktree: string, branch: string, bases: readonly string[], fresh: boolean): string {
  const head = headHere(worktree);
  const folder = folderThere(worktree);
  if (!head || !folder) return 'git cannot read the worktree';
  const trunk = git(['symbolic-ref', '-q', 'refs/remotes/origin/HEAD'], kit.repo) ?? '';
  const remotes = [...new Set([trunk, ...bases.filter(Boolean).map((b) => `refs/remotes/origin/${b}`)])].filter(Boolean)
    .flatMap((ref) => { const sha = git(['rev-parse', '-q', '--verify', ref], kit.repo); return sha ? [[ref, sha]] : []; });
  const tags = (git(['tag', '--merged', head, '--format=%(refname) %(objectname)'], kit.repo) ?? '').split('\n').filter(Boolean).map((l) => l.split(' '));
  const refs = [...remotes, ...tags] as [string, string][];

  const env = ['env', `GIT_DIR=${folder}`];
  const identity = (['user.name', 'user.email'] as const).flatMap((k) => { const v = git(['config', k], kit.repo); return v ? [[k, v]] : []; });
  const settings = [['core.bare', 'false'], ['gc.auto', '0'], ['remote.origin.url', plainUrl(git(['remote', 'get-url', 'origin'], kit.repo) ?? '')],
    ['remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*'], ...identity];
  if (exec([...env, 'git', 'init', '-q']).code !== 0) return 'git init failed there';
  for (const [key = '', value = ''] of settings) if (exec([...env, 'git', 'config', key, value]).code !== 0) return `git config ${key} failed there`;
  const shallow = readText(path.resolve(kit.repo, git(['rev-parse', '--git-path', 'shallow'], kit.repo) ?? 'none'));
  if (shallow && exec(['sh', '-c', 'cat > "$1"', 'sh', path.join(folder, 'shallow')], { input: shallow }).code !== 0) return 'its history could not be copied';
  if (!sendObjects(exec, [head, ...refs.map(([, sha]) => sha)], [])) return 'its commits could not be copied';
  const updates = [...refs, ...(branch ? [[`refs/heads/${branch}`, head] as const] : [])].map(([ref, sha]) => `create ${ref} ${sha}\n`).join('');
  if (exec(['git', 'update-ref', '--stdin'], { input: updates }).code !== 0) return 'its branches could not be made';
  if (remotes.some(([ref]) => ref === trunk)) exec(['git', 'symbolic-ref', 'refs/remotes/origin/HEAD', trunk]);
  if (exec(branch ? ['git', 'symbolic-ref', 'HEAD', `refs/heads/${branch}`] : ['git', 'update-ref', '--no-deref', 'HEAD', head]).code !== 0) return 'its HEAD could not be set';
  const filled = fresh ? exec(['git', 'reset', '-q', '--hard']).code : exec(['sh', '-c', 'git read-tree HEAD && { git update-index -q --refresh || true; }']).code;
  return filled === 0 ? '' : 'its files could not be checked out';
}
/** Commits that the run names and that are not on its branch, such as the base of the pull request. */
export function sendCommits(exec: Exec, commits: readonly string[], known: string): void {
  const missing = [...new Set(commits)].filter((c) => SHA.test(c) && exec(['git', 'cat-file', '-e', `${c}^{commit}`]).code !== 0);
  if (missing.length) sendObjects(exec, missing, [known]);
}

/** Where HEAD is in there. */
export interface Head { sha: string; ref: string }
export function headThere(exec: Exec): Head | null {
  const got = exec(['sh', '-c', 'git rev-parse -q --verify "HEAD^{commit}" || echo none; git symbolic-ref -q HEAD || echo none']);
  const [sha = '', ref = ''] = got.stdout.toString('utf8').split('\n');
  return got.code !== 0 ? null : { sha: SHA.test(sha) ? sha : '', ref: ref === 'none' ? '' : ref };
}
/** Brings a commit of there here, with what it builds on since KNOWN, which both have. False when git refuses it. */
function bringCommit(exec: Exec, sha: string, known: string): boolean {
  const dir = tempDir('factory-commits');
  const file = path.join(dir, 'commits.bundle');
  const to = fs.openSync(file, 'w');
  try {
    const made = exec(['sh', '-c', 'git update-ref refs/factory/out "$1" && git bundle create -q - refs/factory/out "^$2"', 'sh', sha, known], { to });
    if (made.code !== 0) return false;
    const got = run('git', ['-c', 'fetch.fsckObjects=true', 'fetch', '-q', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', file, 'refs/factory/out'], { cwd: kit.repo, stderr: 'keep' });
    return got.code === 0 && isCommit(sha);
  } finally { fs.closeSync(to); remove(dir); }
}
/** Brings HEAD of there here: its commits, and this worktree's HEAD, on BRANCH only when it is on it there.
 *  Files are not touched, nor any other branch. KNOWN: the commit that both have. False when it cannot. */
export function bringHead(exec: Exec, worktree: string, branch: string, known: string, head: Head): boolean {
  // One that this repository has for another reason is not taken by its name alone. Fetched by its id: HEAD can have moved since.
  const has = head.sha === known || (isCommit(head.sha) && git(['merge-base', '--is-ancestor', head.sha, known], kit.repo) !== null);
  if (!has && !bringCommit(exec, head.sha, known)) return false;
  const own = `refs/heads/${branch}`;
  if (branch && head.ref === own) return here(worktree, ['symbolic-ref', 'HEAD', own]) !== null && here(worktree, ['update-ref', own, head.sha]) !== null;
  return here(worktree, ['update-ref', '--no-deref', 'HEAD', head.sha]) !== null;
}
/** Brings a tree of there here the same way, so that git checks it too: as a commit on KNOWN, on no branch. */
export function bringTree(exec: Exec, tree: string, known: string): boolean {
  if (!SHA.test(tree)) return false;
  const made = exec(['git', '-c', 'user.name=factory', '-c', 'user.email=factory@localhost', 'commit-tree', tree, '-p', known, '-m', 'files']);
  const sha = made.stdout.toString('utf8').trim();
  return made.code === 0 && SHA.test(sha) && bringCommit(exec, sha, known) && git(['rev-parse', `${sha}^{tree}`], kit.repo) === tree;
}
/** Sends a tree, without what KNOWN has of it. */
export function sendTree(exec: Exec, tree: string, known: string): boolean {
  const has = (): boolean => exec(['git', 'cat-file', '-e', `${tree}^{tree}`]).code === 0;
  return SHA.test(tree) && (has() || (sendObjects(exec, [tree], [known]) && has()));
}
/** Afterwards git here knows the files as they are: its index is at HEAD. It reads none of them for that. */
export const settleIndex = (worktree: string): void => { here(worktree, ['read-tree', 'HEAD']); };
