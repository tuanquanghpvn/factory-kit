// Import this first: the library looks for its repository when it is loaded. A throwaway repository
// (main, origin me/demo) with a hub of its own, gone when the tests of a file end.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after } from 'node:test';

export const world = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'factory-unit.')));
after(() => fs.rmSync(world, { recursive: true, force: true }));
export const inWorld = (...parts: string[]): string => path.join(world, ...parts);

export function write(file: string, text: string): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}
export const git = (dir: string, ...args: string[]): string => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trimEnd();
/** Commits everything in DIR; the commit. */
export function commit(dir: string): string {
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'x');
  return git(dir, 'rev-parse', 'HEAD');
}
export function newRepo(dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@t');
  git(dir, 'config', 'user.name', 't');
  return dir;
}

export const repo = newRepo(inWorld('repo'));
git(repo, 'remote', 'add', 'origin', 'https://github.com/me/demo.git');
export const hub = inWorld('hub');
/** The repository's data folder. */
export const data = path.join(hub, 'repos', 'me__demo');
for (const k of Object.keys(process.env)) if (k.startsWith('FACTORY_')) delete process.env[k];
Object.assign(process.env, { HOME: world, CLAUDE_CONFIG_DIR: world, FACTORY_HUB_DIR: hub, FACTORY_REPO: repo });

/** What WHAT prints, and whether it ended the command. */
export function heard(what: () => unknown): { text: string; ended: boolean } {
  const real = fs.writeSync;
  let text = '';
  let ended = false;
  fs.writeSync = ((_fd: number, data: Uint8Array) => { text += Buffer.from(data).toString(); return data.length; }) as typeof fs.writeSync;
  try { what(); } catch (e) {
    if (!(e instanceof Error) || !/^exit \d+$/.test(e.message)) throw e;
    ended = true;
  } finally { fs.writeSync = real; }
  return { text, ended };
}
