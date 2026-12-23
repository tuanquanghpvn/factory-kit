// Programs that take long, and what a stop of the command (a signal) does to them.
import type { ChildProcess } from 'node:child_process';
import { cleanup } from './files.ts';
import { exitCode, start, type StartOptions } from './proc.ts';

const running = new Set<ChildProcess>();

/** Runs a program to its end without blocking this process, so that a signal is handled at once. */
export async function runLong(command: string, args: readonly string[], options: StartOptions = {}): Promise<number> {
  const { child, done } = start(command, args, options);
  running.add(child);
  try { return await done; } finally { running.delete(child); }
}

/** From now on TERM, INT and HUP pass a TERM on to what runLong runs, do what onEnd registered, and
 *  end the command. */
export function cleanUpWhenStopped(): void {
  for (const name of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
    process.on(name, () => {
      for (const child of running) child.kill('SIGTERM');
      cleanup();
      process.exit(exitCode(null, name));
    });
  }
}
