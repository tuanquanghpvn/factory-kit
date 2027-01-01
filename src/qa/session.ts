// A QA session: a folder in the data folder, qa/<id>/, that only this user can read. One at a time in a repository.
import fs from 'node:fs';
import path from 'node:path';
import { names, onEnd, readJson, readText, remove, utc, writeAtomic, writeJson } from '../lib/files.ts';
import { die, exit, log } from '../lib/io.ts';
import { inData } from '../lib/kit.ts';
import { claimFolder } from '../lib/loop.ts';
import type { Input } from './plan.ts';
import type { Again, Outcome, Seen } from './result.ts';

export interface Session {
  schema: 1; id: string; started_at: string;
  state: 'prepared' | 'tested' | 'posted' | 'discarded';
  base: string; sha: string; since: string; everyone: boolean;
  inputs: Input[];
  open: { number: number; title: string; outcome: Outcome }[];   // from earlier sessions
  later: Record<string, number[]>;   // of the two above: those merged later that changed the same files
  others: number; reverted: number[];
  claude: { cost_usd: number; turns: number };
}
/** What came of one pull request: results/N/result.json. */
export interface Tested {
  number: number; outcome: Outcome; seen: Seen[]; again: Again[];
  left_out: { text: string; why: string }[];   // approved so, in the plan
  note: string;      // why it was skipped or not tested
  costly: { planned: { what: string; max: number }[]; done: { what: string; times: number }[] };
  tested_at: string;
}
/** results/flows.json. SEEN: null without a valid reply. */
export interface Flows { seen: Seen[] | null; note: string }

const folder = (id: string): string => inData('qa', id);
export const inSession = (s: Pick<Session, 'id'>, ...parts: string[]): string => path.join(folder(s.id), ...parts);
export const save = (s: Session): void => writeJson(inSession(s, 'session.json'), s);
const lastFile = (): string => inData('qa', 'last');
export function newSession(s: Omit<Session, 'schema' | 'id' | 'started_at' | 'state' | 'claude'>): Session {
  const at = utc();
  const made: Session = { schema: 1, id: `${at.replace(/[-:]/g, '')}-${process.pid}`, started_at: at, state: 'prepared', ...s, claude: { cost_usd: 0, turns: 0 } };
  fs.mkdirSync(folder(made.id), { recursive: true, mode: 0o700 });
  save(made);
  writeAtomic(lastFile(), `${made.id}\n`);
  return made;
}
export function readSession(id: string): Session {
  if (!/^[A-Za-z0-9-]+$/.test(id)) die(`not a QA session id: ${id}`);
  return readJson<Session>(path.join(folder(id), 'session.json')) ?? die(`no QA session ${id}`);
}
export function lastSession(): Session | null {
  const id = readText(lastFile())?.trim();
  return id ? readJson<Session>(path.join(folder(id), 'session.json')) : null;
}

export const resultOf = (s: Session, n: number): Tested | null => readJson<Tested>(inSession(s, 'results', String(n), 'result.json'));
export const results = (s: Session): Tested[] => s.inputs.flatMap((i) => resultOf(s, i.number) ?? []);
export const saveResult = (s: Session, t: Tested): void => writeJson(inSession(s, 'results', String(t.number), 'result.json'), t);
export const flowsOf = (s: Session): Flows | null => readJson<Flows>(inSession(s, 'results', 'flows.json'));
export const saveFlows = (s: Session, f: Flows): void => writeJson(inSession(s, 'results', 'flows.json'), f);

/** What a session of Claude wrote and nothing was taken out of yet: one that was killed can have left it. */
export function removeRaw(s: Session): void {
  for (const n of names(inSession(s, 'results'))) for (const f of names(inSession(s, 'results', n))) if (f.endsWith('.jsonl')) remove(inSession(s, 'results', n, f));
}

/** For a step that changes something: no other one runs meanwhile. The command ends with 6 when one does. */
export function holdQa(): void {
  const dir = inData('qa', 'running');
  if (!claimFolder(dir)) {
    log('QA already works in this repository on this machine');
    exit(6);
  }
  onEnd(() => remove(dir));
}

/** Ends the last session when nothing in it would be lost; the command ends with 6 when something would. */
export function makeRoom(): void {
  const s = lastSession();
  if (!s || s.state === 'posted' || s.state === 'discarded') return;
  if (s.state === 'tested' || results(s).length || fs.existsSync(inSession(s, 'results'))) {
    log(`QA session ${s.id} ${s.state === 'tested' ? 'has results that were not posted' : 'was stopped half way'}: ${s.state === 'tested' ? '--post' : '--run'} or --discard it first`);
    exit(6);
  }
  save({ ...s, state: 'discarded' });
}
