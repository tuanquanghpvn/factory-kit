// The records of runs that have ended or were killed (<data>/active/N.json), for who looks after their issues.
import type { Active } from '../batch/state.ts';
import { names, readJson, remove, withLock } from '../lib/files.ts';
import { inData } from '../lib/kit.ts';
import { claimIssueLock } from '../lib/parked.ts';

/** A run: its issue, its record and the file of that. */
export interface Left { n: number; a: Active; file: string }

export const records = (): Left[] => names(inData('active')).filter((f) => /^[0-9]+\.json$/.test(f)).flatMap((name) => {
  const file = inData('active', name);
  const a = readJson<Active>(file);
  return a?.pid ? [{ n: Number(name.slice(0, -5)), a, file }] : [];
});
/** Its record is still there: the human can release the issue at any time. */
export const still = ({ file, a }: Left): boolean => readJson<Active>(file)?.run_id === a.run_id;

/** Holds the issue while LOOK looks after it, so that no new run takes it while GitHub is asked; not when one has it.
 *  The record goes when LOOK says that nothing is left to do. */
export function lookAfter(left: Left, look: () => boolean): void {
  const lock = inData('bugs', `${left.n}.lock`);
  if (!withLock(inData('bugs', '.take-lock'), () => claimIssueLock(lock, true, null))) return;
  try {
    if (still(left) && look() && still(left)) remove(left.file);
  } finally { remove(lock); }
}
