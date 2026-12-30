// factory-stats - one screen with what matters: what runs now, what waits for you,
// what the factory delivered, how it went on GitHub, what it cost, and what to do next.
//
//   factory-stats                   last 30 days, compared with the 30 days before
//   factory-stats --days 7          another period
//   factory-stats --since 2026-11-01
//   factory-stats --all             everything recorded, no comparison
//   factory-stats --no-live         skip GitHub labels and running batches (offline)
//   factory-stats --json            the same numbers as JSON
//
// GitHub results (merges, reviews, reverts) come from history/outcomes.jsonl, which
// every run refreshes (AUTO_SYNC); `factory history sync` refreshes it by hand.
// Cost is Claude Code's own estimate per call (total_cost_usd), API-equivalent: on a
// subscription it shows relative cost, not a bill.
import path from 'node:path';
import { config, loadConfig } from '../lib/config.ts';
import { now, parseJson, readText, utc } from '../lib/files.ts';
import { ghJson, issueNumbers, issuesShown } from '../lib/github.ts';
import { die, out, say, usage } from '../lib/io.ts';
import { enterRepo, inData, inKit, kit, LABEL } from '../lib/kit.ts';
import { openQuestions } from '../lib/parked.ts';
import { git, run, succeeds, which } from '../lib/proc.ts';
import { byPermissionMode, checksFailedIn, costOf, counts, deniedIn, mean, percent, present, rounded, sum, withOutcome } from '../history/numbers.ts';
import { outcomesOf, readHistory, type History, type Run } from '../history/records.ts';
import { overviewText } from '../history/overview.ts';

interface Period { since: string; until: string }
interface BatchStatus {
  running?: { issue: number; title?: string | null; stage?: string | null; stage_elapsed_s?: number | null }[];
  batch?: { queued?: number[]; state?: string } | null;
}

const WORKED = ['pr_opened', 'pr_updated', 'root_cause_posted', 'parked'];

/** What these runs did, and what became of it on GitHub. */
function summary({ runs: all, outcomes }: History, { since, until }: Period) {
  const runs = all.filter((r) => (r.started_at ?? '') >= since && (until === '' || (r.started_at ?? '') < until));
  const { prs, rootCauses } = outcomesOf(runs, outcomes);
  const worked = withOutcome(runs, ...WORKED);
  const opened = withOutcome(runs, 'pr_opened');
  const back = withOutcome(runs, 'parked');
  const merged = prs.filter((p) => p.merged);
  const closed = prs.filter((p) => p.state !== 'OPEN').length;
  const cost = sum(runs.map(costOf));
  const byTriage = new Set(opened.filter((r) => r.triaged).map((r) => r.run_id));
  const prsByTriage = prs.filter((p) => byTriage.has(p.run_id));
  const top = (values: string[]): { k: string | null; n: number }[] => counts(values).slice(0, 3).map(({ key, count }) => ({ k: key, n: count }));
  return {
    runs: runs.length, issues: new Set(runs.map((r) => r.issue ?? null)).size,
    opened: opened.length, updated: withOutcome(runs, 'pr_updated').filter((r) => !r.steward).length, root_causes: withOutcome(runs, 'root_cause_posted').length,
    handed_back: back.length, handed_back_pct: percent(back.length, worked.length),
    first_round_pct: percent(opened.filter((r) => r.rounds_to_accept === 1).length, opened.length),
    avg_rounds: mean(present(opened.map((r) => r.rounds_to_accept))),
    avg_minutes: mean(worked.map((r) => (r.duration_s ?? 0) / 60), 0),
    merged: merged.length, closed, merge_pct: percent(merged.length, closed),
    hours_to_merge: mean(merged.map((p) => p.hours_to_merge ?? 0)),
    reworked: merged.filter((p) => (p.commits_after_factory ?? 0) > 0).length,
    revised: prs.filter((p) => (p.factory_revisions ?? 0) > 0).length, reverted: prs.filter((p) => p.reverted).length,
    /** Pull requests of work that triage started and no person approved. */
    triaged: {
      opened: byTriage.size, merged: prsByTriage.filter((p) => p.merged).length, closed_unmerged: prsByTriage.filter((p) => p.state === 'CLOSED').length,
      revised: prsByTriage.filter((p) => (p.factory_revisions ?? 0) > 0).length,
    },
    rc_approved: rootCauses.filter((c) => c.state === 'approved').length, rc_rejected: rootCauses.filter((c) => c.state === 'rejected').length,
    rc_pending: rootCauses.filter((c) => c.state === 'pending' || c.state === 'approved_not_run').length,
    cost: rounded(cost, 2), cost_per_merged: merged.length ? rounded(cost / merged.length, 2) : null,
    sessions: sum(runs.map((r) => r.claude?.calls?.length ?? 0)), turns: sum(runs.map((r) => r.claude?.turns ?? 0)),
    by_permission_mode: byPermissionMode(worked),
    top_back: top(back.map((r) => r.reason_category ?? '-')), top_checks: top(checksFailedIn(runs)), top_denied: top(deniedIn(runs)),
  };
}

/** Labels on GitHub, and what runs on this machine; null when GitHub cannot be asked. */
function liveState() {
  if (!which('gh') || !succeeds('gh', ['auth', 'status'])) return null;
  const status = parseJson<BatchStatus>(run(inKit('bin', 'factory-batch'), ['status', '--json'], { stderr: 'drop' }).stdout);
  const shown = (label: string): number[] => (issuesShown(label, []) ?? []).map((i) => i.number);
  return {
    prs: shown(LABEL.review), ai_reviews: shown(LABEL.aiReview), root_causes: issueNumbers(LABEL.fixReview), changes: issueNumbers(LABEL.changes),
    ready: issueNumbers(LABEL.ready), needs_info: issueNumbers(LABEL.needsInfo), questions: openQuestions(),
    running: status?.running ?? [], queued: status?.batch?.queued ?? [], batch_state: status?.batch?.state ?? null,
  };
}
/** Its name on GitHub, else from the remote, else its folder. */
function repositoryName(live: boolean): string {
  const name = live ? ghJson<{ nameWithOwner?: string }>(['repo', 'view', '--json', 'nameWithOwner'])?.nameWithOwner : '';
  const url = (git(['remote', 'get-url', 'origin']) ?? '').replace(/^.*github\.com[:/]/, '').replace(/\.git$/, '');
  return name || url || path.basename(kit.repo);
}

interface Options { days: number | null; since: string; live: boolean; json: boolean }
function readOptions(args: string[]): Options {
  const o: Options & { days: number } = { days: 30, since: '', live: true, json: false };
  let all = false;
  for (let a = args.shift(); a !== undefined; a = args.shift()) {
    if (a === '--days') { const n = args.shift() ?? ''; o.days = /^[0-9]*[1-9][0-9]*$/.test(n) ? Number(n) : die('--days needs a number >= 1'); }
    else if (a === '--since') o.since = args.shift() ?? '';
    else if (a === '--all') all = true;
    else if (a === '--no-live') o.live = false;
    else if (a === '--json') o.json = true;
    else die(`unknown argument: ${a} (see --help)`);
  }
  return { ...o, since: all ? '' : o.since, days: all || o.since ? null : o.days };
}

function overview(options: Options) {
  const history = readHistory();
  const live = options.live ? liveState() : null;
  const at = now();
  const { days } = options;
  const since = days === null ? options.since : utc(at - days * 86400);
  const synced = present(history.outcomes.map((o) => o.synced_at)).sort().at(-1);
  // The last review of this repository's factory: the newest "## YYYY-MM-DD" in decisions.md.
  const lastReview = [...(readText(inData('decisions.md')) ?? '').matchAll(/^## ([0-9]{4}-[0-9]{2}-[0-9]{2})/gm)].map((m) => m[1]!).sort().at(-1) ?? null;
  const sinceReview = (r: Run): boolean => lastReview === null || (r.started_at ?? '') >= lastReview;
  return {
    repo: repositoryName(live !== null), period: { since: since ? since.slice(0, 10) : null, days },
    now: live, max_review: config.MAX_REVIEW,
    current: summary(history, { since, until: '' }),
    previous: days === null ? null : summary(history, { since: utc(at - 2 * days * 86400), until: since }),
    synced_hours_ago: synced ? Math.floor((at - Date.parse(synced) / 1000) / 3600) : null,
    last_review: lastReview, runs_since_review: withOutcome(history.runs.filter(sinceReview), ...WORKED).length,
    remind_after: config.REVIEW_REMINDER_RUNS,
    skills_stale: null,   // older versions installed skills themselves
  };
}
export type Overview = ReturnType<typeof overview>;

export default function stats(args: string[]): void {
  if (args.includes('-h') || args.includes('--help')) { out(usage(import.meta.filename)); return; }
  loadConfig();
  const options = readOptions(args);
  enterRepo();
  const all = overview(options);
  say(options.json ? JSON.stringify(all, null, 2) : overviewText(all));
}
