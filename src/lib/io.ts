// What a command prints, and how it ends.
import fs from 'node:fs';

/** Ends the command with this code; thrown, so that every `finally` on the way runs. */
export class Exit extends Error {
  readonly code: number;
  constructor(code: number) {
    super(`exit ${code}`);
    this.code = code;
  }
}
export const exit = (code: number): never => { throw new Exit(code); };

const pause = new Int32Array(new SharedArrayBuffer(4));
export const sleepSync = (ms: number): void => { Atomics.wait(pause, 0, 0, ms); };

/** Writes all of it before it returns, so the order with the output of other programs holds. */
export function writeAll(fd: number, text: string | Uint8Array): void {
  const data = typeof text === 'string' ? Buffer.from(text) : text;
  let at = 0;
  while (at < data.length) {
    try {
      at += fs.writeSync(fd, data, at);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === 'EAGAIN') sleepSync(5);
      else if (code === 'EPIPE') return;   // nobody reads any more
      else throw e;
    }
  }
}

let logFile: number | null = null;
/** From now on stdout and stderr go to stdout and to this file (a run's log). */
export function teeTo(file: string): void { logFile = fs.openSync(file, 'a'); }

function print(fd: number, text: string | Uint8Array): void {
  if (logFile === null) { writeAll(fd, text); return; }
  writeAll(logFile, text);
  writeAll(1, text);
}
export const out = (text: string | Uint8Array): void => print(1, text);
export const err = (text: string | Uint8Array): void => print(2, text);
export const say = (line = ''): void => out(line + '\n');
export const log = (message: string): void => err(`[factory] ${message}\n`);
export function die(message: string, code = 1): never {
  err(`[factory] error: ${message}\n`);
  throw new Exit(code);
}

/** One line that the user types (or a pipe gives), without its end; '' when there is no more. */
export function readLine(): string {
  const typed: number[] = [];
  const byte = Buffer.alloc(1);
  for (;;) {
    try {
      if (fs.readSync(0, byte) === 0 || byte[0] === 10) return Buffer.from(typed).toString();
      typed.push(byte[0]!);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EAGAIN') throw e;
      sleepSync(20);
    }
  }
}

/** The usage of a command: the comment at the top of its file, without the first line's marker. */
export function usage(file: string): string {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const end = lines.findIndex((l) => !l.startsWith('//'));
  return lines.slice(0, end).map((l) => l.replace(/^\/\/ ?/, '')).join('\n') + '\n';
}

/** The next argument as a whole number; NEEDS says what is wrong when it is none. */
export function numberOf(args: string[], needs: string): number {
  const value = args.shift() ?? '';
  return /^[0-9]+$/.test(value) ? Number(value) : die(needs);
}
/** The value of an option, or the end of the command when there is none. */
export function valueOf(args: string[], option: string): string {
  const value = args.shift();
  if (value === undefined) die(`${option} needs a value`);
  return value;
}
