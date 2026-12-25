// Other programs and processes.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { die, err } from './io.ts';

export interface Result { code: number; stdout: string; stderr: string }
export interface RunOptions {
  cwd?: string | undefined;
  env?: Record<string, string | undefined>;   // on top of this process's
  input?: string | Uint8Array;
  /** What happens to its stderr: shown (the default), dropped, or only in the result. */
  stderr?: 'show' | 'drop' | 'keep';
  container?: ContainerNeeds;
}

/** What a program needs of this machine when it runs in a container. Without one it has all of it. */
export interface ContainerNeeds {
  give?: readonly string[];   // files it reads
  take?: readonly string[];   // files it writes, brought back at its end
  signIn?: 'claude' | 'reviewer';
}
/** Where programs run whose folder is the worktree of a run in a container (src/container/). */
export interface Elsewhere {
  holds(file: string): boolean;
  /** The command that runs it there; null: it runs here. AFTER is told how it ended. */
  turn(command: string, args: readonly string[], options: Pick<StartOptions, 'cwd' | 'env' | 'container'>): Turned | null;
  /** A short program there, in the worktree. */
  exec(command: readonly string[], input?: string | Uint8Array): { code: number; stdout: Buffer };
  /** A git tree, with all that is in it, from there into the repository here, and the other way. False when it cannot. */
  takeTree(tree: string): boolean;
  giveTree(tree: string): boolean;
}
export interface Turned { command: string; args: string[]; env: Record<string, string>; after?: (code: number) => void }
let elsewhere: Elsewhere | null = null;
export const workElsewhere = (there: Elsewhere | null): void => { elsewhere = there; };
/** For a file in the worktree of a run in a container: how to reach it. Null: it is here. */
export const placeOf = (file: string | undefined): Elsewhere | null => (file !== undefined && elsewhere?.holds(file) ? elsewhere : null);

const signals: Record<string, number> = { SIGHUP: 1, SIGINT: 2, SIGQUIT: 3, SIGABRT: 6, SIGKILL: 9, SIGPIPE: 13, SIGALRM: 14, SIGTERM: 15 };
/** The exit code as a shell gives it: 128 + N when signal N ended the program. */
export const exitCode = (code: number | null, signal: string | null): number =>
  code ?? 128 + (signals[signal ?? ''] ?? 1);

const merged = (env?: Record<string, string | undefined>): NodeJS.ProcessEnv => (env ? { ...process.env, ...env } : process.env);

/** Told before a program starts on this machine in a folder: where it runs instead and what its environment gets, or
 *  null; it throws when it may not run there (src/container/own-git.ts). */
type Guard = (command: string, args: readonly string[], cwd: string) => { cwd: string; env: Record<string, string> } | null;
let guard: Guard | null = null;
export const gitGuard = (g: Guard): void => { guard = g; };
function guarded<T extends { cwd?: string | undefined; env?: Record<string, string | undefined> }>(command: string, args: readonly string[], options: T): T {
  const more = options.cwd === undefined ? null : guard?.(command, args, options.cwd);
  const found = more ? { ...options, cwd: more.cwd, env: { ...options.env, ...more.env } } : options;
  if (command !== 'git') return found;
  const settings = distrusts ? DISTRUST : !pushHooks && args[0] === 'push' ? NO_HOOKS : null;
  return settings ? { ...found, env: { ...found.env, ...withSettings(settings, { ...process.env, ...found.env }) } } : found;
}
let distrusts = false;
/** With RUN_IN=container: nothing in a repository can make git here run a program. Its hooks may live in the worktree
 *  (core.hooksPath), and so may a repository in the repository. Only for each git itself: what else this process
 *  starts can be the check of another repository, whose hooks count. */
export const distrustRepositories = (yes: boolean): void => { distrusts = yes; };
const DISTRUST = Object.entries({
  'core.hooksPath': '/dev/null', 'core.fsmonitor': 'false', 'submodule.recurse': 'false', 'push.recurseSubmodules': 'no',
  'fetch.recurseSubmodules': 'no', 'diff.submodule': 'short', 'gc.auto': '0', 'maintenance.auto': 'false',
});
/** With PUSH_HOOKS=false: a push of the factory runs no hook of the repository. A pre-push hook that makes the checks
 *  again would repeat what the gates said of the same commit. */
let pushHooks = true;
export const runPushHooks = (yes: boolean): void => { pushHooks = yes; };
const NO_HOOKS = DISTRUST.slice(0, 1);
function withSettings(settings: typeof DISTRUST, env: NodeJS.ProcessEnv): Record<string, string> {
  const count = Number(env['GIT_CONFIG_COUNT'] || 0);
  return Object.fromEntries([['GIT_CONFIG_COUNT', String(count + settings.length)],
    ...settings.flatMap(([key, value], i) => [[`GIT_CONFIG_KEY_${count + i}`, key], [`GIT_CONFIG_VALUE_${count + i}`, value]])]) as Record<string, string>;
}

/** An environment without the runner's credentials for GitHub. */
export const NO_GITHUB: Readonly<Record<string, undefined>> = { GH_TOKEN: undefined, GITHUB_TOKEN: undefined, GH_ENTERPRISE_TOKEN: undefined, GITHUB_ENTERPRISE_TOKEN: undefined };

let shielded = false;
/** From now on programs start in a session of their own, so that a signal to this process group (Ctrl-C,
 *  a stop) does not reach them: for what a command still has to finish when it ends. */
export const shieldPrograms = (): void => { shielded = true; };

/** Runs a program to its end. Never throws: 127 when it is not there, 126 when it cannot run. */
export function run(command: string, args: readonly string[], asked: RunOptions = {}): Result {
  const there = placeOf(asked.cwd)?.turn(command, args, asked);
  const options = there ? asked : guarded(command, args, asked);
  if (there) {
    const { input, stderr } = options;
    const done = run(there.command, there.args, { env: there.env, ...(input === undefined ? {} : { input }), ...(stderr ? { stderr } : {}) });
    there.after?.(done.code);
    return done;
  }
  // Node passes `detached` on for spawnSync too, though only spawn documents it.
  const session = { detached: shielded };
  const r = spawnSync(command, args, {
    ...session, cwd: options.cwd, env: merged(options.env), encoding: 'utf8', maxBuffer: 2 ** 30,
    ...(options.input === undefined ? { stdio: ['ignore', 'pipe', 'pipe'] as const } : { input: options.input }),
  });
  const failed = r.error as NodeJS.ErrnoException | undefined;
  let stderr = r.stderr ?? '';
  let code = exitCode(r.status, r.signal);
  if (failed && r.status === null && r.signal === null) {
    code = failed.code === 'ENOENT' ? 127 : 126;
    stderr += `${command}: ${failed.message}\n`;
  }
  if (stderr && (options.stderr ?? 'show') === 'show') err(stderr);
  return { code, stdout: r.stdout ?? '', stderr };
}

const chomp = (text: string): string => text.replace(/\n+$/, '');

/** Its output without the last newlines; null when it failed. */
export function capture(command: string, args: readonly string[], options: RunOptions = {}): string | null {
  const r = run(command, args, options);
  return r.code === 0 ? chomp(r.stdout) : null;
}
/** The same for a program that must not fail: the command ends when it does. */
export function must(command: string, args: readonly string[], options: RunOptions = {}): string {
  const r = run(command, args, options);
  if (r.code !== 0) die(`${command} ${args.slice(0, 3).join(' ')} failed (exit ${r.code})`);
  return chomp(r.stdout);
}
export const succeeds = (command: string, args: readonly string[], options: RunOptions = {}): boolean =>
  run(command, args, { stderr: 'drop', ...options }).code === 0;

/** git, in DIR (default: the current folder). git: its output or null, quiet. gitMust: ends the command. */
export const git = (args: readonly string[], cwd?: string): string | null => capture('git', args, { cwd, stderr: 'drop' });
export const gitOk = (args: readonly string[], cwd?: string): boolean => succeeds('git', args, { cwd });
export const gitMust = (args: readonly string[], cwd?: string): string => must('git', args, { cwd });

/** Where a program is on PATH, or null. */
export function which(command: string): string | null {
  const dirs = command.includes('/') ? [''] : (process.env['PATH'] ?? '').split(':');
  for (const d of dirs) {
    const f = command.includes('/') ? command : path.join(d || '.', command);
    try {
      fs.accessSync(f, fs.constants.X_OK);
      if (fs.statSync(f).isFile()) return f;
    } catch { /* the next one */ }
  }
  return null;
}
export function requireCommands(...commands: string[]): void {
  for (const c of commands) if (!which(c)) die(`missing command: ${c} (macOS: brew install ${c})`);
}

export interface StartOptions {
  cwd?: string | undefined;
  env?: Record<string, string | undefined>;
  /** A path to read or write, 'null' (the default for stdin), or 'inherit'. */
  stdin?: string;
  stdout?: string;
  stderr?: string;   // default: where stdout goes
  append?: boolean;
  /** In a session (and process group) of its own: a stop of this process does not reach it. */
  detached?: boolean;
  container?: ContainerNeeds;
}
export interface Started { child: ChildProcess; pid: number | undefined; done: Promise<number> }

const inGroup = new Set<ChildProcess>();
/** What start has started in this process group and still runs. */
export const startedHere = (): ChildProcess[] => [...inGroup];

/** Starts a program and does not wait: `done` gives its exit code. */
export function start(command: string, args: readonly string[], options: StartOptions = {}): Started {
  const there = placeOf(options.cwd)?.turn(command, args, options);
  if (there) return startHere(there.command, there.args, { ...options, cwd: undefined, env: there.env }, there.after);
  return startHere(command, args, guarded(command, args, options));
}
function startHere(command: string, args: readonly string[], options: StartOptions, after?: (code: number) => void): Started {
  const open: number[] = [];
  const target = (where: string | undefined, flags: string): 'ignore' | 'inherit' | number => {
    if (where === undefined || where === 'null') return 'ignore';
    if (where === 'inherit') return 'inherit';
    const fd = fs.openSync(where, flags);
    open.push(fd);
    return fd;
  };
  const write = options.append ? 'a' : 'w';
  const stdin = target(options.stdin, 'r');
  const stdout = target(options.stdout, write);
  const stderr = options.stderr === undefined ? stdout : target(options.stderr, write);
  const detached = options.detached ?? shielded;
  const child = spawn(command, args, { cwd: options.cwd, env: merged(options.env), stdio: [stdin, stdout, stderr], detached });
  for (const fd of open) fs.closeSync(fd);
  if (!detached) {
    inGroup.add(child);
    for (const end of ['error', 'exit']) child.on(end, () => { inGroup.delete(child); });
  }
  const done = new Promise<number>((resolve) => {
    child.on('error', (e: NodeJS.ErrnoException) => resolve(e.code === 'ENOENT' ? 127 : 126));
    child.on('exit', (code, signal) => resolve(exitCode(code, signal)));
  });
  return { child, pid: child.pid, done: after ? done.then((code) => { after(code); return code; }) : done };
}

const LIMITED = path.join(import.meta.dirname, '..', 'limited.cjs');
/** The command line that runs COMMAND for at most SECONDS, and ends everything it started
 *  (src/limited.cjs, which also describes the status file). */
export const limitedCommand = (seconds: number | string, statusFile: string, command: readonly string[]): [string, string[]] =>
  [process.execPath, [LIMITED, String(seconds), statusFile, ...command]];
/** What limitedCommand put before the command, and the command itself. */
export const splitLimited = (command: string, args: readonly string[]): { limit: string[]; inner: string[] } =>
  (command === process.execPath && args[0] === LIMITED ? { limit: [command, ...args.slice(0, 3)], inner: args.slice(3) } : { limit: [], inner: [command, ...args] });

/** Ends what limitedCommand started, with its whole process group, and waits until it is gone. */
export async function stopLimited(started: Started): Promise<void> {
  if (started.child.exitCode === null && started.child.signalCode === null) started.child.kill('SIGTERM');
  await started.done;
}

/** Alive and not a zombie (a finished child that waits to be reaped still answers a signal). */
export function pidRunning(pid: number | string | null | undefined): boolean {
  if (!/^[1-9][0-9]*$/.test(String(pid ?? ''))) return false;
  const ps = run('ps', ['-o', 'stat=', '-p', String(pid)], { stderr: 'keep' });
  // It says nothing about a process that is gone. With words there is no ps here, or one that cannot tell.
  if (ps.code !== 0 && ps.stderr) return exists(Number(pid));
  const state = ps.stdout.trim();
  return state !== '' && !state.startsWith('Z');
}
/** Whether a process, or with -N a process group, exists; also when it belongs to someone else. */
export function exists(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
}
/** Sends a signal; false when there is nothing to send it to. */
export function signal(pid: number, name: NodeJS.Signals): boolean {
  try { process.kill(pid, name); return true; } catch { return false; }
}
/** Forgets the Claude session that this command was started from: an agent that it starts would be
 *  refused as a nested session. */
export function leaveClaudeSession(): void {
  for (const v of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_SSE_PORT']) delete process.env[v];
}
export const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
