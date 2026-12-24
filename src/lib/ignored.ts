// The files that git ignores (a local database, build output), kept as they are while the app is tried.
import fs from 'node:fs';
import path from 'node:path';
import { remove, tempDir } from './files.ts';
import { git } from './proc.ts';

/** Installed dependencies: not looked at when they were there before. Too many files, and no data. */
const INSTALLED = new Set(['node_modules', '.venv', 'venv']);
/** files: of one ignored folder, a larger one is left alone; bytes: all copies together. */
const LIMITS = { files: 20_000, bytes: 500_000_000 };

interface Entry { kind: 'file' | 'folder' | 'link' | 'other'; stamp: string; stat: fs.Stats; target: string }
type Entries = Map<string, Entry>;   // by path in the worktree, a folder before what is in it

export interface Kept {
  copies: string;
  /** Puts them back: what was created goes, what was changed or deleted is as before. Never node_modules
   *  that was there. The paths that it could not put back. Can be called again. */
  restore(): string[];
  drop(): void;
}

function entry(file: string): Entry | null {
  try {
    const stat = fs.lstatSync(file);
    const kind = stat.isFile() ? 'file' : stat.isDirectory() ? 'folder' : stat.isSymbolicLink() ? 'link' : 'other';
    const target = kind === 'link' ? fs.readlinkSync(file) : '';
    return { kind, stat, target, stamp: kind === 'file' ? `${stat.size} ${stat.mode} ${stat.mtimeMs} ${stat.ctimeMs}` : target };
  } catch { return null; }
}

/** What git ignores in ROOT, except the folder SKIP. `into` says whether to look into a folder. One with
 *  more than MAX files is given alone, and added to ALONE. */
function look(root: string, skip: string, into: (folder: string) => boolean, alone = new Set<string>(), max = Infinity): Entries {
  const all: Entries = new Map();
  const listed = git(['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'], root) ?? '';
  for (const name of listed.split('\0').filter(Boolean)) {
    const top = name.replace(/\/$/, '');
    if (top === skip || top.startsWith(`${skip}/`)) continue;
    const found: Entries = new Map();
    const open = [top];
    while (open.length && found.size <= max) {
      const at = open.pop()!;
      const e = entry(path.join(root, at));
      if (!e) continue;
      found.set(at, e);
      if (e.kind !== 'folder' || !into(at)) continue;
      try { open.push(...fs.readdirSync(path.join(root, at)).map((n) => `${at}/${n}`)); } catch { /* not readable: nothing to keep */ }
    }
    if (found.size > max) { alone.add(top); all.set(top, found.get(top)!); }
    else for (const [at, e] of found) all.set(at, e);
  }
  return all;
}

/** Remembers the ignored files of the worktree ROOT, with copies of them (which take no room where the
 *  file system can share it). SKIP: the folder for the agents, which is left alone. */
export function keepIgnored(root: string, skip: string, limits = LIMITS): Kept {
  const copies = tempDir('factory-ignored');
  const alone = new Set<string>();
  const installed = (folder: string): boolean => INSTALLED.has(path.basename(folder));
  const before = look(root, skip, (f) => !installed(f), alone, limits.files);
  const copyOf = new Map<string, string>();
  let room = limits.bytes;
  const files = [...before].filter(([, e]) => e.kind === 'file').sort(([, a], [, b]) => a.stat.size - b.stat.size);
  for (const [at, e] of files) {
    if ((room -= e.stat.size) < 0) break;
    const copy = path.join(copies, String(copyOf.size));
    try { fs.copyFileSync(path.join(root, at), copy, fs.constants.COPYFILE_FICLONE); copyOf.set(at, copy); } catch { /* restore names it when it changed */ }
  }

  function putBack(at: string, e: Entry): boolean {
    const file = path.join(root, at);
    const copy = copyOf.get(at);
    if (e.kind === 'other' || (e.kind === 'file' && copy === undefined)) return false;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // Never through a link that took the place of a folder.
    if (fs.realpathSync(path.dirname(file)) !== path.join(fs.realpathSync(root), path.dirname(at))) return false;
    remove(file);
    if (e.kind === 'folder') fs.mkdirSync(file, { mode: e.stat.mode });
    else if (e.kind === 'link') fs.symlinkSync(e.target, file);
    else {
      fs.copyFileSync(copy!, file, fs.constants.COPYFILE_FICLONE);
      fs.chmodSync(file, e.stat.mode);
      fs.utimesSync(file, e.stat.atime, e.stat.mtime);
    }
    before.set(at, entry(file) ?? e);
    return true;
  }

  return {
    copies,
    restore: () => {
      const failed: string[] = [];
      const attempt = (at: string, what: () => boolean): void => {
        try { if (!what()) failed.push(at); } catch { failed.push(at); }
      };
      // Not into a folder that was not there: it goes as a whole.
      const after = look(root, skip, (f) => before.has(f) && !alone.has(f) && !installed(f));
      for (const at of after.keys()) if (!before.has(at)) attempt(at, () => { remove(path.join(root, at)); return true; });
      for (const [at, e] of [...before]) {
        const now = after.get(at);
        if (now?.kind !== e.kind || now.stamp !== e.stamp) attempt(at, () => putBack(at, e));
      }
      return failed;
    },
    drop: () => remove(copies),
  };
}
