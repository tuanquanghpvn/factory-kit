// The factory's history on disk (<data>/history/): runs.jsonl, one line per run, and outcomes.jsonl,
// what happened on GitHub afterwards.
import path from 'node:path';
import type { ReviewRecord } from '../code-review/record.ts';
import { names, readJson, readJsonLines } from '../lib/files.ts';
import { kit } from '../lib/kit.ts';
import type { RunJson } from '../lib/run-json.ts';
import { scrubSecrets } from '../lib/text.ts';

/** A line of runs.jsonl. Those of older versions can lack any part. */
export type Run = Partial<RunJson>;
export interface Feedback { by: string | null; at: string; kind?: string; text: string | null }
export interface PrOutcome {
  type: 'pr'; repo?: string;
  pr_url: string; pr_number: number; issue: number | null; kind: string; run_id: string;
  state: 'OPEN' | 'CLOSED' | 'MERGED'; merged: boolean; created_at: string; merged_at: string | null; closed_at: string | null;
  hours_to_merge: number | null; changes_requested: number; review_comments: number;
  commits_after_factory: number | null;   // null: the factory's last commit is not in it
  factory_revisions: number;
  reverted: boolean; revert_pr: string | null;
  feedback: Feedback[]; synced_at: string;
}
export interface RootCauseOutcome {
  type: 'root_cause'; repo?: string;
  issue: number | null; run_id: string; posted_at: string;
  state: 'approved' | 'rejected' | 'approved_not_run' | 'pending' | 'unknown';
  feedback: Feedback[]; synced_at: string;
}
export type Outcome = PrOutcome | RootCauseOutcome;
export interface History { runs: Run[]; outcomes: Outcome[] }

export const runsFile = (data = kit.data): string => path.join(data, 'history', 'runs.jsonl');
export const outcomesFile = (data = kit.data): string => path.join(data, 'history', 'outcomes.jsonl');
export const readHistory = (data = kit.data): History => ({ runs: readJsonLines<Run>(runsFile(data)), outcomes: readJsonLines<Outcome>(outcomesFile(data)) });

/** The records of the code reviews in the data folder; what cannot be read is left out. */
export const readReviews = (data = kit.data): ReviewRecord[] =>
  names(path.join(data, 'reviews')).flatMap((id) => readJson<ReviewRecord>(path.join(data, 'reviews', id, 'review.json')) ?? []);

/** The history of each repository in the hub, its records naming that repository. */
export function hubHistories(): (History & { repo: string; data: string })[] {
  const all = path.join(kit.hub, 'repos');
  return names(all).map((repo) => {
    const data = path.join(all, repo);
    const { runs, outcomes } = readHistory(data);
    return { repo, data, runs: runs.map((r) => ({ ...r, repo })), outcomes: outcomes.map((o) => ({ ...o, repo })) };
  });
}

/** The outcomes of these runs. */
export function outcomesOf(runs: readonly Run[], outcomes: readonly Outcome[]): { prs: PrOutcome[]; rootCauses: RootCauseOutcome[] } {
  const ids = new Set(runs.map((r) => r.run_id));
  const own = outcomes.filter((o) => ids.has(o.run_id));
  return { prs: own.filter((o) => o.type === 'pr'), rootCauses: own.filter((o) => o.type === 'root_cause') };
}

export const jsonLines = (records: readonly object[]): string => records.map((r) => JSON.stringify(r) + '\n').join('');
/** VALUE with every text in it scrubbed, each by itself: its JSON stays valid. */
export const scrubTexts = <T>(value: T): T =>
  JSON.parse(JSON.stringify(value), (_, v: unknown) => (typeof v === 'string' ? scrubSecrets(v, { quiet: true }) : v));
