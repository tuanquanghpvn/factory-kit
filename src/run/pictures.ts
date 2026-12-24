// Pictures for the pull request (PR_PICTURES). GitHub takes no image with a pull request, so they go to a ref of the
// factory's own, refs/factory/pictures/<run>: no branch, and no part of the change. Only when GitHub says that the
// repository is private; anything else, or any trouble, leaves them on this machine.
import path from 'node:path';
import { config } from '../lib/config.ts';
import { ghJson } from '../lib/github.ts';
import { log } from '../lib/io.ts';
import { kit, placeOfUrl } from '../lib/kit.ts';
import { pictureKind, picturesTable, type Shown } from '../lib/pictures.ts';
import { git, run } from '../lib/proc.ts';
import type { Trial } from '../lib/tester.ts';
import { inRun, record, type Run } from './run.ts';

export const picturesRef = (id: string): string => `refs/factory/pictures/${id}`;
/** The folder of the last try. */
const triedIn = (r: Run): string => inRun(r, 'tester', String(r.tester.count));

/** The private repository that the pull request is in, when origin is that one; else why not. */
function privateRepo(): { url: string } | { problem: string } {
  const found = ghJson<{ nameWithOwner?: string; visibility?: string; url?: string }>(['repo', 'view', '--json', 'nameWithOwner,visibility,url']);
  if (!found?.nameWithOwner || !found.url) return { problem: 'GitHub could not be asked whether the repository is private' };
  // Also "internal" is more people than were asked.
  if (found.visibility !== 'PRIVATE') return { problem: `the repository is ${(found.visibility || 'of unknown visibility').toLowerCase()}, not private` };
  const to = (git(['remote', 'get-url', '--push', '--all', 'origin'], kit.repo) ?? '').split('\n');
  // The host too: the same name on another one is somebody else's.
  const place = placeOfUrl(found.url);
  if (!place || to.length !== 1 || placeOfUrl(to[0]!) !== place) return { problem: `origin does not push to ${place || found.nameWithOwner} alone` };
  return { url: found.url };
}

/** The pictures of TRIAL, pushed, as Markdown; '' when they stay here. */
export function sharedPictures(r: Run, trial: Trial): string {
  if (!config.PR_PICTURES || !trial.pictures?.length) return '';
  const stay = (why: string): string => { log(`  the pictures stay on this machine: ${why}`); return ''; };
  const repo = privateRepo();
  if ('problem' in repo) return stay(repo.problem);
  const quiet = { cwd: kit.repo, stderr: 'drop', env: { GIT_TERMINAL_PROMPT: '0' } } as const;
  const done = (args: string[], input?: string): string => {
    const x = run('git', args, { ...quiet, ...(input === undefined ? {} : { input }) });
    return x.code === 0 ? x.stdout.trim() : '';
  };
  const entries: string[] = [];
  /** Its name in the commit; '' without one. */
  const add = (folder: string, file: string, name: string): string => {
    const from = path.join(triedIn(r), folder, file);
    const kind = pictureKind(from);
    const blob = kind && done(['hash-object', '-w', '--no-filters', '--', from]);
    if (!blob) return '';
    entries.push(`100644 blob ${blob}\t${name}.${kind}`);
    return `${name}.${kind}`;
  };
  const named = trial.pictures.map((p, i): Shown => ({ shows: p.shows, before: p.before ? add('before', p.file, `${i + 1}-before`) : '', after: add('screenshots', p.file, `${i + 1}-after`) }))
    .filter((p) => p.after);
  const tree = named.length ? done(['mktree'], `${entries.join('\n')}\n`) : '';
  const who = { NAME: 'factory', EMAIL: 'factory@localhost' };
  const env = Object.fromEntries(['AUTHOR', 'COMMITTER'].flatMap((w) => Object.entries(who).map(([k, v]) => [`GIT_${w}_${k}`, v])));
  const made = tree ? run('git', ['commit-tree', tree, '-m', `factory: pictures of #${r.issue}`], { ...quiet, env }) : null;
  const commit = made?.code === 0 ? made.stdout.trim() : '';
  if (!commit) return stay('git could not make a commit of them');
  const ref = picturesRef(r.id);
  // Without the hooks of the repository: they are for pushes of its code.
  if (run('git', ['push', '-q', '--no-verify', 'origin', `${commit}:${ref}`], quiet).code !== 0) return stay(`origin did not take ${ref}`);
  record(r, { pictures_ref: ref });
  log(`  pictures for the pull request: ${ref}`);
  const url = (name: string): string => name && `${repo.url}/blob/${commit}/${name}?raw=true`;
  return `${picturesTable(named.map((p) => ({ ...p, before: url(p.before), after: url(p.after) })))}\n\n<sub>Who can read this repository can see them. They are in \`${ref}\`, not in the change.</sub>`;
}
