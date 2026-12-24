// run.json: what one run records of itself (<data>/runs/<id>/run.json, and one line each in
// <data>/history/runs.jsonl). Files of older versions lack some of the optional parts.
import type { Contract } from './contracts.ts';
import type { Finding, Pass, Severity } from './reviewers.ts';

/** One call of Claude Code. */
export interface ClaudeCall {
  role: string; session: string; ok: boolean; model: string;
  permission_mode?: string;    // the one the session ran in; older versions: dontAsk
  cost_usd: number;            // of this call
  session_cost_usd?: number;   // of its session so far, earlier runs included; older versions: only cost_usd, the same
  turns: number; denied: string[]; transcript: string;
}
export interface Round {
  phase: string; round: number;
  turn?: 'build' | 'findings';   // findings: the agent answered reviewers; that uses up no round
  agent: string;                 // the status on its last line
  checks: string; categories: string[]; gates: string; proof: string; repro: string; diff: string;
  verdict: 'accepted' | 'rejected' | null;
}
export interface RunFinding {
  id: string; reviewer: string; severity: Severity; introduced: boolean; in_task: boolean; path: string; line: number; title: string;
  answer: NonNullable<Finding['answer']>['status'] | null; reason: string | null;
}
export interface RunJson {
  schema: number; run_id: string; started_at: string;
  kit: { commit: string; overrides: { file: string; sha: string }[] };
  repo: string;
  config: Record<string, string | number>;
  superpowers?: { version: string; id: string; skills: string } | null;
  issue: number | null; title: string | null; kind: 'feature' | 'bug' | null;
  phases: string[];
  outcome: string | null; reason_category: string | null; reason: string | null;
  rounds: Round[];
  claude: { calls: ClaudeCall[]; cost_usd: number; turns: number; denied: string[] };
  contract?: Contract & { path: string };
  tests_may_change?: { path: string; reason: string }[];
  branch?: string; base?: string; worktree?: string;
  pr_url?: string;
  review?: { items: number; fixed?: number; declined?: number; answered?: number };
  back_to_human?: boolean;   // GitHub took the label that asks for the human
  question?: string;         // what a hand-back with saved work asks
  saved_work?: { at: 'origin' | 'here'; why: string };   // SAVED_WORK=remote: here: why it was not shared
  resumed?: { run: string; reason: string; answers: number; by_agent?: number };   // by_agent: of these, by the agent in the conversation
  reviewers?: Pass[]; findings?: RunFinding[];
  tests_changed?: { change: string; path: string; reason: string }[];
  head_sha?: string; rounds_to_accept?: number | null; diff?: string;
  exit_code?: number; ended_at?: string; duration_s?: number;
}
