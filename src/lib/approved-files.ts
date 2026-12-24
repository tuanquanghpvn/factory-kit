// The files that a person approved, held in memory and put back in a checkout before each command there. The
// commands run code of an attempt, which can change every file, and git's own settings too: so no git here.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { putBackThere } from '../container/there.ts';
import { kit } from './kit.ts';
import { git, placeOf } from './proc.ts';

interface Entry { path: string; mode: number; data: Buffer | null; link: string }   // data: null for a link
export interface Approved { roots: readonly string[]; entries: Entry[] }

const lstat = (file: string): fs.Stats | undefined => fs.lstatSync(file, { throwIfNoEntry: false });

/** The files and folders ROOTS as they are in DIR now, a checkout of COMMIT; null when one is not there. */
export function takeApproved(dir: string, roots: readonly string[], commit: string): Approved | null {
  // In a container something of an attempt could have changed them already: from the repository here.
  if (placeOf(dir)) return approvedAt(commit, roots);
  const entries: Entry[] = [];
  const take = (rel: string): boolean => {
    const file = path.join(dir, rel);
    const s = lstat(file);
    if (!s) return false;
    if (s.isDirectory()) return fs.readdirSync(file).every((n) => take(`${rel}/${n}`));
    entries.push({ path: rel, mode: s.mode & 0o777, data: s.isSymbolicLink() ? null : fs.readFileSync(file), link: s.isSymbolicLink() ? fs.readlinkSync(file) : '' });
    return true;
  };
  return roots.every(take) ? { roots, entries } : null;
}

function approvedAt(commit: string, roots: readonly string[]): Approved | null {
  const entries = (git(['ls-tree', '-r', '-z', commit, '--', ...roots], kit.repo) ?? '').split('\0').filter(Boolean).flatMap((line): Entry[] => {
    const [, mode = '', type = '', sha = '', file = ''] = /^(\d+) (\w+) ([0-9a-f]+)\t(.*)$/s.exec(line) ?? [];
    if (type !== 'blob') return [];
    const data = spawnSync('git', ['cat-file', 'blob', sha], { cwd: kit.repo, maxBuffer: 2 ** 30 }).stdout;
    const link = mode === '120000';
    return [{ path: file, mode: mode === '100755' ? 0o755 : 0o644, data: link ? null : data, link: link ? data.toString('utf8') : '' }];
  });
  return roots.every((root) => entries.some((e) => e.path === root || e.path.startsWith(`${root}/`))) ? { roots, entries } : null;
}

/** Puts them back in DIR, and removes what came into their folders. False when they are not there then. */
export function putBack(dir: string, approved: Approved): boolean {
  const there = placeOf(dir);
  if (there) return putBackThere(there, dir, approved);
  const { roots, entries } = approved;
  try {
    for (const root of roots) {
      // A folder above it that is a link now would lead out of DIR.
      const above = root.split('/').slice(0, -1);
      above.forEach((_, i) => {
        const folder = path.join(dir, ...above.slice(0, i + 1));
        if (lstat(folder)?.isDirectory() === false) fs.rmSync(folder, { force: true });
      });
      fs.rmSync(path.join(dir, root), { recursive: true, force: true });
    }
    for (const e of entries) {
      const file = path.join(dir, e.path);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (e.data === null) fs.symlinkSync(e.link, file);
      else { fs.writeFileSync(file, e.data); fs.chmodSync(file, e.mode); }
    }
    return entries.every((e) => (e.data === null ? fs.readlinkSync(path.join(dir, e.path)) === e.link : e.data.equals(fs.readFileSync(path.join(dir, e.path)))));
  } catch { return false; }
}
