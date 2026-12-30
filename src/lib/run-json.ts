// run.json: what one run records of itself (<data>/runs/<id>/run.json, and one line each in
// <data>/history/runs.jsonl). Files of older versions lack some of the optional parts.
import type { Contract } from './contracts.ts';
import type { Kind } from './kinds.ts';
import type { Finding, Pass, Severity } from './reviewers.ts';
import type { TrialResult } from './tester.ts';

/** One call of Claude Code. */
export interface ClaudeCall {
  role: string; session: string; ok: boolean; model: string;
  model_id?: string;           // the one that answered, as Claude Code reports it
  permission_mode?: string;    // the one the session ran in; older versions: dontAsk
  cost_usd: number;            // of this call
  session_cost_usd?: number;   // of its session so far, earlier runs included; older versions: only cost_usd, the same
  turns: number; denied: string[]; transcript: string;
}
/** Who sends the code back to the agent. checks: also those on the current base, and the tester. */
export type Sender = 'checks' | 'verifier' | 'reviewers';
export interface Round {
  phase: string; round: number;
  turn?: 'build' | 'findings';   // findings: the agent answered reviewers
  sent_back_by?: Sender;         // what the round before ended with; none in the first
  agent: string;                 // the status on its last line
  checks: string; categories: string[]; gates: string; proof: string; repro: string; diff: string;
  base_checked?: string;         // the commit of the base with which the checks were green too
  tester?: TrialResult;          // when one tried the app in this round
  verdict: 'accepted' | 'rejected' | 'spec_question' | null;
}
/** One try of the running app; the whole report is in the run's folder, tester/<n>/report.json. */
export interface RunTrial {
  round: number; sha: string; result: TrialResult; app: boolean;   // app: with APP_START_CMD
  pass: number; fail: number; could_not_check: number; screenshots: number; seconds: number;
  pictures?: { after: number; before: number };   // of the screenshots, those that show what people see now
  reason: string | null;         // why something could not be checked
}
export interface RunFinding {
  id: string; reviewer: string; severity: Severity; introduced: boolean; in_task: boolean; path: string; line: number; title: string;
  answer: NonNullable<Finding['answer']>['status'] | null; reason: string | null;
  human?: Finding['human'];      // the human was asked about it, or has answered
}
/** by runner: a call that Claude Code refused. */
export interface Missing { kind: 'information' | 'permission'; what: string; by: 'agent' | 'runner' }
export interface RunJson {
  schema: number; run_id: string; started_at: string;
  kit: { commit: string; overrides: { file: string; sha: string }[] };
  repo: string;
  config: Record<string, string | number>;
  superpowers?: { version: string; id: string; skills: string } | null;
  issue: number | null; title: string | null; kind: Kind | null;
  triaged?: true;            // triage started it, and no person had approved it when this run began
  phases: string[];
  outcome: string | null; reason_category: string | null; reason: string | null;
  rounds: Round[];
  sent_back?: Record<Sender, number>;   // how often, in this run
  claude: { calls: ClaudeCall[]; cost_usd: number; turns: number; denied: string[] };
  contract?: Contract & { path: string };
  tests_may_change?: { path: string; reason: string }[];
  branch?: string; base?: string; worktree?: string;
  pr_url?: string;
  review?: { items: number; fixed?: number; declined?: number; answered?: number };
  /** A round of the steward, which no person asked for; merged: the commit of the base that it brought in. */
  steward?: { kind: 'conflict' | 'ci'; round: number; checks: string[]; merged: string | null };
  back_to_human?: boolean;   // GitHub took the label that asks for the human
  question?: string;         // what a hand-back with saved work asks
  saved_work?: { at: 'origin' | 'here'; why: string };   // SAVED_WORK=remote: here: why it was not shared
  missing?: Missing[];       // what a hand-back did not have; left out when nothing is known
  resumed?: { run: string; reason: string; answers: number; by_agent?: number };   // by_agent: of these, by the agent in the conversation
  reviewers?: Pass[]; findings?: RunFinding[];
  tester?: RunTrial[];
  pictures_ref?: string;     // where the pictures of the pull request are on origin (PR_PICTURES)
  tests_changed?: { change: string; path: string; reason: string }[];
  open_findings?: number | null;   // in the pull request, under "Still open"; null: the verifier rejected it, and its findings cannot be counted
  head_sha?: string; rounds_to_accept?: number | null; diff?: string;
  exit_code?: number; ended_at?: string; duration_s?: number;
}
