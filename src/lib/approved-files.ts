// The files that a person approved, held in memory and put back in a checkout before each command there. The
// commands run code of an attempt, which can change every file, and git's own settings too: so no git here.
import fs from 'node:fs';
import path from 'node:path';

interface Entry { path: string; mode: number; data: Buffer | null; link: string }   // data: null for a link
export interface Approved { roots: readonly string[]; entries: Entry[] }

const lstat = (file: string): fs.Stats | undefined => fs.lstatSync(file, { throwIfNoEntry: false });

/** The files and folders ROOTS as they are in DIR now; null when one is not there. */
export function takeApproved(dir: string, roots: readonly string[]): Approved | null {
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

/** Puts them back in DIR, and removes what came into their folders. False when they are not there then. */
export function putBack(dir: string, { roots, entries }: Approved): boolean {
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
