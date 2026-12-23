// The queue of a batch. The worker and other factory-batch commands change it at the same time, so
// each change holds its lock.
//
// An answered issue must not end in the queue of a batch that starts nothing more. So what ends a
// batch is written under the same lock: "halt" (why it starts nothing more) and "closed" (the worker
// ends). "taken" is the issue that is out of the queue and has no running/N yet: the worker still
// asks GitHub about it. "fresh" says that an answer came since the last takeNext; "answered" lists
// every issue that queueAnswered has put in.
import fs from 'node:fs';
import { readText, remove, withLock, writeAtomic } from '../lib/files.ts';
import { linesOf } from '../lib/text.ts';
import { fileOf, has, textOf, type Batch } from './state.ts';

const locked = <T>(b: Batch, change: () => T): T => withLock(fileOf(b, 'queue.lock'), change);
const numbersIn = (b: Batch, name: string): number[] => linesOf(readText(fileOf(b, name)) ?? '').filter(Boolean).map(Number);
export const queued = (b: Batch): number[] => numbersIn(b, 'queue');
/** Each issue once. */
const save = (b: Batch, issues: readonly number[]): void =>
  writeAtomic(fileOf(b, 'queue'), [...new Set(issues)].map((n) => `${n}\n`).join(''));
const putFirst = (b: Batch, issues: readonly number[]): void => save(b, [...issues, ...queued(b)]);
function takeOut(b: Batch, n: number): number {
  fs.writeFileSync(fileOf(b, 'taken'), `${n}\n`);
  save(b, queued(b).filter((q) => q !== n));
  return n;
}
const writeHalt = (b: Batch, why: string): void => fs.writeFileSync(fileOf(b, 'halt'), why + '\n');

export const queueLast = (b: Batch, issues: readonly number[]): void => locked(b, () => save(b, [...queued(b), ...issues]));
export const queueFirst = (b: Batch, issues: readonly number[]): void => locked(b, () => putFirst(b, issues));
/** The first one, out of the queue; null when it is empty. */
export const takeNext = (b: Batch): number | null => locked(b, () => {
  remove(fileOf(b, 'fresh'));
  remove(fileOf(b, 'taken'));
  const next = queued(b)[0];
  return next === undefined ? null : takeOut(b, next);
});
export const take = (b: Batch, n: number): number => locked(b, () => takeOut(b, n));
/** Not now: first again. */
export const putBack = (b: Batch, n: number): void => locked(b, () => { remove(fileOf(b, 'taken')); putFirst(b, [n]); });

/** Its label is back: it goes first. "running": the batch has it already; "ended": it starts nothing more. */
export const queueAnswered = (b: Batch, n: number): 'queued' | 'running' | 'ended' => locked(b, () => {
  if (textOf(b, 'taken') === String(n) || has(b, `running/${n}`)) return 'running';
  if (has(b, 'stop') || has(b, 'halt') || has(b, 'closed')) return 'ended';
  fs.writeFileSync(fileOf(b, 'fresh'), '');
  fs.appendFileSync(fileOf(b, 'answered'), `${n}\n`);
  putFirst(b, [n]);
  return 'queued';
});

export const halt = (b: Batch, why: string): void => locked(b, () => writeHalt(b, why));
/** Not when an answer came since the last takeNext. */
export const haltUnlessAnswered = (b: Batch, why: string): void => locked(b, () => { if (!has(b, 'fresh')) writeHalt(b, why); });
/** For a run that found the limit by itself: not while an answered issue is queued. The worker then
 *  looks at the limit itself, for each issue it takes. */
export const haltUnlessAnswerQueued = (b: Batch, why: string): void => locked(b, () => {
  const answered = numbersIn(b, 'answered');
  if (!queued(b).some((n) => answered.includes(n))) writeHalt(b, why);
});
const writeClosed = (b: Batch): void => fs.writeFileSync(fileOf(b, 'closed'), '');
export const close = (b: Batch): void => locked(b, () => writeClosed(b));
/** False when the queue has an issue. */
export const closeWhenEmpty = (b: Batch): boolean => locked(b, () => {
  if (queued(b).length) return false;
  writeClosed(b);
  return true;
});
