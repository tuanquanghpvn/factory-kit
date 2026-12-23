// Files, temporary folders and locks.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const isFile = (f: string): boolean => fs.statSync(f, { throwIfNoEntry: false })?.isFile() ?? false;
export const isDir = (f: string): boolean => fs.statSync(f, { throwIfNoEntry: false })?.isDirectory() ?? false;
/** Its text, or null when it cannot be read. */
export function readText(file: string): string | null {
  try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
}
/** The JSON in a file; null when it is missing or is not JSON. */
export function readJson<T = unknown>(file: string): T | null { return parseJson<T>(readText(file)); }
export function parseJson<T = unknown>(text: string | null): T | null {
  try { return text === null ? null : (JSON.parse(text) as T); } catch { return null; }
}
/** The JSON objects of a file with one per line; lines that are none are left out. */
export function readJsonLines<T = unknown>(file: string): T[] {
  return (readText(file) ?? '').split('\n').flatMap((l) => { const v = parseJson<T>(l); return v === null ? [] : [v]; });
}
/** Writes a file that is never there half written. */
export function writeAtomic(file: string, text: string | Uint8Array): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp.${process.pid}`;
  try { fs.writeFileSync(tmp, text); fs.renameSync(tmp, file); }
  catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}
export const writeJson = (file: string, value: unknown): void => writeAtomic(file, JSON.stringify(value, null, 2) + '\n');
export const remove = (file: string): void => fs.rmSync(file, { recursive: true, force: true });
/** The names in a folder, sorted; none when there is no such folder. */
export function names(dir: string): string[] { try { return fs.readdirSync(dir).sort(); } catch { return []; } }
export function realDir(dir: string): string | null { try { return fs.realpathSync(dir); } catch { return null; } }
export const now = (): number => Math.floor(Date.now() / 1000);
/** The time as GitHub writes it, YYYY-MM-DDTHH:MM:SSZ. */
export const utc = (epoch = now()): string => new Date(epoch * 1000).toISOString().replace(/\.\d+Z$/, 'Z');

const atEnd: (() => void)[] = [];
/** Runs when the command ends, however it ends (not when it is killed); the last one first. */
export const onEnd = (what: () => void): void => { atEnd.push(what); };
export function cleanup(): void { for (let f = atEnd.pop(); f; f = atEnd.pop()) { try { f(); } catch { /* the others still run */ } } }

/** A temporary folder that is gone when the command ends. */
export function tempDir(name = 'factory'): string {
  const dir = fs.mkdtempSync(path.join(process.env['TMPDIR'] || os.tmpdir(), `${name}.`));
  onEnd(() => remove(dir));
  return dir;
}

/** Holds the lock of FILE while WHAT runs. The kernel holds it and frees it when the process
 *  ends, however it ends: none is ever left behind. Node has no flock; SQLite takes the same
 *  kind of lock. For moments only. */
export function withLock<T>(file: string, what: () => T): T {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(`${file}.db`);
  try {
    db.exec('PRAGMA busy_timeout = 60000; BEGIN EXCLUSIVE');
    return what();
  } finally { db.close(); }
}
