// The record of one look of a routine, <data>/routines/runs/ID/ (run.json, and what it collected, read and
// replied), and the hold of the routine that runs: one at a time in a repository.
import fs from 'node:fs';
import path from 'node:path';
import { readJson, remove, utc, writeJson } from '../lib/files.ts';
import { inData, kitVersion } from '../lib/kit.ts';
import { claimFolder, runningPid } from '../lib/loop.ts';
import type { ProposalKind, Routine } from './file.ts';

/** nothing: collect found nothing; full: max_open_issues wait already. */
export type Outcome = 'done' | 'nothing' | 'full' | 'needs' | 'failed' | 'usage_limit' | 'stopped';
export const OUTCOMES: Record<Outcome, string> = {
  done: 'looked', nothing: 'nothing', full: 'not started', needs: 'something is missing', failed: 'failed', usage_limit: 'paused', stopped: 'stopped',
};
/** What became of a proposal. preview: it would be an issue. */
export type Fate = 'created' | 'preview' | 'duplicate' | 'rejected' | 'digest' | 'private' | 'invalid' | 'failed';
export interface Told { key: string; title: string; kind: ProposalKind; fate: Fate; why: string; issue: number | null; url?: string /* of the issue */; known?: boolean /* in the digest already */; security?: true;
  triage?: 'runs' | 'waits'; question?: string /* of one that waits: what a person decides */ }
export interface RoutineRun {
  schema: 1; id: string; routine: string; sha: string; started_at: string; finished_at: string | null; kit: string;
  scheduled: boolean; preview: boolean; triage?: boolean /* asked for; missing in an old record */; outcome: Outcome | null; note: string; claude: { cost_usd: number; turns: number }; proposals: Told[];
  collected_at?: number;   // when it began to collect: the next look starts there
}

export const inLook = (id: string, name: string): string => inData('routines', 'runs', id, name);
export function createRecord(r: Routine, how: { scheduled: boolean; preview: boolean; triage?: boolean }): RoutineRun {
  const at = utc();
  const run: RoutineRun = {
    schema: 1, id: `${at.replace(/[-:]/g, '')}-${r.name}-${process.pid}`, routine: r.name, sha: r.sha, started_at: at, finished_at: null, kit: kitVersion(),
    ...how, outcome: null, note: '', claude: { cost_usd: 0, turns: 0 }, proposals: [],
  };
  save(run);
  fs.writeFileSync(inLook(run.id, 'routine.md'), r.text);
  return run;
}
export const save = (run: RoutineRun): void => writeJson(inLook(run.id, 'run.json'), run);

const hold = (data?: string): string => (data === undefined ? inData('routines', 'active') : path.join(data, 'routines', 'active'));
export interface Active { routine: string; preview: boolean }
export function activeRoutine(data?: string): Active | null {
  const dir = hold(data);
  return runningPid(path.join(dir, 'pid')) === null ? null : readJson<Active>(path.join(dir, 'what.json')) ?? { routine: '?', preview: false };
}
export const takeRoutineHold = (what: Active): boolean => claimFolder(hold(), () => writeJson(path.join(hold(), 'what.json'), what));
export const dropRoutineHold = (): void => remove(hold());
