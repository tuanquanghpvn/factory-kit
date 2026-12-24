// The files of a worktree. While a run works in a container, the runner opens none of them itself: an agent
// could have put a link in the place of one, or of a folder on the way, that leads anywhere on this machine.
// So they are read and written in there, where such a link leads nowhere else.
import fs from 'node:fs';
import path from 'node:path';
import { isDir, isFile, names, remove } from './files.ts';
import { die } from './io.ts';
import { placeOf, type Elsewhere } from './proc.ts';

/** In the container: a shell script with these arguments. */
const sh = (there: Elsewhere, script: string, args: readonly string[], input?: string | Uint8Array): { code: number; stdout: Buffer } =>
  there.exec(['sh', '-c', script, 'sh', ...args], input);
const must = (there: Elsewhere, what: string, script: string, args: readonly string[], input?: string | Uint8Array): void => {
  if (sh(there, script, args, input).code !== 0) die(`could not ${what} in the container of the run`);
};

/** Its content, or null when it cannot be read. */
export function bytesIn(file: string): Buffer | null {
  const there = placeOf(file);
  if (!there) { try { return fs.readFileSync(file); } catch { return null; } }
  const got = sh(there, '[ -f "$1" ] && exec cat "$1"', [file]);
  return got.code === 0 ? got.stdout : null;
}
/** The same for a plain file, no link, of at most MOST bytes. */
export function plainBytesIn(file: string, most: number): Buffer | null {
  const there = placeOf(file);
  if (!there) {
    const s = fs.lstatSync(file, { throwIfNoEntry: false });
    return s?.isFile() && s.size <= most ? bytesIn(file) : null;
  }
  const got = sh(there, '[ -f "$1" ] && [ ! -L "$1" ] && exec head -c "$2" "$1"', [file, String(most + 1)]);
  return got.code === 0 && got.stdout.length <= most ? got.stdout : null;
}
export const readIn = (file: string): string | null => bytesIn(file)?.toString('utf8') ?? null;
/** Writes it, and makes its folder. In a container a link in its place goes: it leads nowhere there. */
export function writeIn(file: string, text: string | Uint8Array): void {
  const there = placeOf(file);
  if (there) { must(there, `write ${file}`, 'mkdir -p "$(dirname "$1")" && { [ ! -L "$1" ] || rm -f "$1"; } && cat > "$1"', [file], text); return; }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
export function removeIn(file: string): void {
  const there = placeOf(file);
  if (there) sh(there, 'rm -rf "$1"', [file]); else remove(file);
}
export function moveIn(from: string, to: string): void {
  const there = placeOf(from);
  if (there) must(there, `move ${from}`, 'mv -f "$1" "$2"', [from, to]); else fs.renameSync(from, to);
}
export const isFileIn = (file: string): boolean => {
  const there = placeOf(file);
  return there ? sh(there, '[ -f "$1" ]', [file]).code === 0 : isFile(file);
};
export const isDirIn = (dir: string): boolean => {
  const there = placeOf(dir);
  return there ? sh(there, '[ -d "$1" ]', [dir]).code === 0 : isDir(dir);
};
/** An empty folder, whatever was there. */
export function emptyDirIn(dir: string): void {
  const there = placeOf(dir);
  if (there) { must(there, `empty ${dir}`, 'rm -rf "$1" && mkdir -p "$1"', [dir]); return; }
  remove(dir);
  fs.mkdirSync(dir, { recursive: true });
}
/** The plain files in it, no links. */
export function plainFilesIn(dir: string): string[] {
  const there = placeOf(dir);
  if (!there) return names(dir).filter((n) => fs.lstatSync(path.join(dir, n)).isFile());
  const got = sh(there, 'cd "$1" && for f in * .[!.]*; do if [ -f "$f" ] && [ ! -L "$f" ]; then printf "%s\\0" "$f"; fi; done', [dir]);
  return got.stdout.toString('utf8').split('\0').filter((n) => n && !n.includes('/')).sort();
}
/** Copies one out of the worktree; false when it is not there. */
export function copyOut(file: string, to: string): boolean {
  if (!placeOf(file)) { try { fs.copyFileSync(file, to); return true; } catch { return false; } }
  const bytes = bytesIn(file);
  if (bytes) fs.writeFileSync(to, bytes);
  return bytes !== null;
}
