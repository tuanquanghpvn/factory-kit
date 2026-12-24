// The commits of a run in a container. In there is a repository of its own, made from what the run needs. It
// has no hooks, settings or objects in common with the one here: a hook or a setting that an agent writes is
// never read by a git of this machine. Commits come back as a bundle, which git checks as it checks a fetch.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { readText, remove, tempDir } from '../lib/files.ts';
import { kit } from '../lib/kit.ts';
import { git, run } from '../lib/proc.ts';

/** For every git that this process starts: nothing in a worktree can make it run a program. A repository's
 *  own hooks may live in the worktree (core.hooksPath), and so may a repository in the repository. */
export function distrustWorktrees(): void {
  const settings = {
    'core.hooksPath': '/dev/null', 'core.fsmonitor': 'false', 'submodule.recurse': 'false', 'push.recurseSubmodules': 'no',
    'fetch.recurseSubmodules': 'no', 'diff.submodule': 'short', 'gc.auto': '0', 'maintenance.auto': 'false',
  };
  const env = process.env;
  if (env['FACTORY_GIT_DISTRUSTS'] === '1') return;   // a command that this one was started from has done it
  env['FACTORY_GIT_DISTRUSTS'] = '1';
  let count = Number(env['GIT_CONFIG_COUNT'] || 0);
  for (const [key, value] of Object.entries(settings)) {
    env[`GIT_CONFIG_KEY_${count}`] = key;
    env[`GIT_CONFIG_VALUE_${count++}`] = value;
  }
  env['GIT_CONFIG_COUNT'] = String(count);
}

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

/** The folder that the .git file of a worktree names. */
export const gitFolderOf = (worktree: string): string | null => {
  const named = /^gitdir: (.+)$/m.exec(readText(path.join(worktree, '.git')) ?? '')?.[1];
  return named ? path.resolve(worktree, named) : null;
};
/** git in a worktree, past the way into its container: only for what touches no file of it. */
const here = (worktree: string, args: readonly string[]): string | null => git(['-C', worktree, ...args]);
export const headHere = (worktree: string): string | null => here(worktree, ['rev-parse', 'HEAD']);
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
  const folder = gitFolderOf(worktree);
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
  const missing = [...new Set(commits)].filter((c) => /^[0-9a-f]{40,64}$/.test(c) && exec(['git', 'cat-file', '-e', `${c}^{commit}`]).code !== 0);
  if (missing.length) sendObjects(exec, missing, [known]);
}

/** Where HEAD is in there. */
export interface Head { sha: string; ref: string }
export function headThere(exec: Exec): Head | null {
  const got = exec(['sh', '-c', 'git rev-parse -q --verify "HEAD^{commit}" || echo none; git symbolic-ref -q HEAD || echo none']);
  const [sha = '', ref = ''] = got.stdout.toString('utf8').split('\n');
  return got.code !== 0 ? null : { sha: /^[0-9a-f]{40,64}$/.test(sha) ? sha : '', ref: ref === 'none' ? '' : ref };
}
/** Brings HEAD of there here: its commits, and this worktree's HEAD, on BRANCH only when it is on it there.
 *  Files are not touched, nor any other branch. KNOWN: the commit that both have. False when it cannot. */
export function bringHead(exec: Exec, worktree: string, branch: string, known: string, head: Head): boolean {
  // One that this repository has for another reason is not taken by its name alone.
  if (head.sha !== known && !(isCommit(head.sha) && git(['merge-base', '--is-ancestor', head.sha, known], kit.repo) !== null)) {
    const dir = tempDir('factory-commits');
    const file = path.join(dir, 'commits.bundle');
    const to = fs.openSync(file, 'w');
    try {
      // Fetched by its id: HEAD can have moved since.
      const made = exec(['sh', '-c', 'git update-ref refs/factory/out "$1" && git bundle create -q - refs/factory/out "^$2"', 'sh', head.sha, known], { to });
      if (made.code !== 0) return false;
      const got = run('git', ['-c', 'fetch.fsckObjects=true', 'fetch', '-q', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', file, 'refs/factory/out'], { cwd: kit.repo, stderr: 'keep' });
      if (got.code !== 0 || !isCommit(head.sha)) return false;
    } finally { fs.closeSync(to); remove(dir); }
  }
  const own = `refs/heads/${branch}`;
  if (branch && head.ref === own) return here(worktree, ['symbolic-ref', 'HEAD', own]) !== null && here(worktree, ['update-ref', own, head.sha]) !== null;
  return here(worktree, ['update-ref', '--no-deref', 'HEAD', head.sha]) !== null;
}
/** Afterwards git here knows the files as they are: its index is at HEAD. It reads none of them for that. */
export const settleIndex = (worktree: string): void => { here(worktree, ['read-tree', 'HEAD']); };
