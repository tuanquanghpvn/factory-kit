// A batch on disk, <data>/batch/ID/:
//   meta.json      what was asked, and the kit, repository and data folder it runs with
//   queue          one issue number per line (queue.ts, with "taken", "fresh" and "answered")
//   running/N      the process id of the run of issue N; its output is in issue-N.log
//   results.jsonl  one line for each run that ended
//   worker.log, state ("running", "done"), ended_at
//   stop, stop-now the human stops it; halt: why it starts nothing more; closed: its worker ends
// batch/current names the last one; batch/worker.lock/pid is the worker that runs.
import fs from 'node:fs';
import path from 'node:path';
import { stillRuns } from '../lib/alive.ts';
import { readJson, readText } from '../lib/files.ts';
import { inData, kit } from '../lib/kit.ts';
import { runningPid } from '../lib/loop.ts';

export interface Batch { id: string; dir: string }
export interface Meta {
  id: string; started_at: string; all: boolean; parallel: number; issues: number[];
  kit: string; kit_version: string; repo: string; data: string; worktrees: string;
}
export interface Finished {
  issue: number; title?: string | null; kind?: string | null; run_id?: string | null; outcome: string; reason_category: string;
  pr_url?: string | null; duration_s?: number | null; cost_usd?: number | null; exit_code: number;
}

export const batchNamed = (id: string, data = kit.data): Batch => ({ id, dir: path.join(data, 'batch', id) });
export function currentBatch(data = kit.data): Batch | null {
  const id = readText(path.join(data, 'batch', 'current'))?.trim();
  return id ? batchNamed(id, data) : null;
}
export const fileOf = (b: Batch, name: string): string => path.join(b.dir, name);
export const has = (b: Batch, name: string): boolean => fs.existsSync(fileOf(b, name));
export const textOf = (b: Batch, name: string): string => readText(fileOf(b, name))?.trim() ?? '';

export const workerFolder = (data = kit.data): string => path.join(data, 'batch', 'worker.lock');
export const workerPid = (data = kit.data): number | null => runningPid(path.join(workerFolder(data), 'pid'));
/** What GitHub did not take from a run that ended: the labels to take off and the one to put on (null: none), and a file
 *  with the comment ('': none). SINCE: when the run gave up. When factory:in-progress is off already: the event by which
 *  its own failed change took it off (half), or from when to when it tried, if GitHub did not show that event. */
export interface Owed { remove: string[]; add: string | null; comment: string; since: string; half?: number; tried?: [string, string] }
/** <data>/active/N.json, which a run writes once it holds the lock of issue N: its process with who it is
 *  (alive.ts), its group, and with `claim` the event on GitHub by which it took the issue. Older versions
 *  wrote none of those three. It goes with the run, unless that leaves something `owed` (watch/owed.ts). */
export interface Active {
  issue: number; pid: number; who?: string; group?: number | null; run_id: string; run_dir: string; started_at: string; dry_run?: boolean;
  claim?: number; owed?: Owed;
}
/** A run works on issue N, from a batch or started by hand. */
export function isActive(n: number): boolean {
  const a = readJson<Partial<Active>>(inData('active', `${n}.json`));
  return stillRuns(a?.pid, a?.who);
}
