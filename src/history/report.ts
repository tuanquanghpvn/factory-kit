// factory history stats: the numbers of one repository, or of every one in the hub.
import { outcomesOf, type History, type PrOutcome, type Run } from './records.ts';
import { checksFailedIn, costOf, counts, deniedIn, grouped, mean, percent, present, rounded, roundsOf, sum, unique, withOutcome, type Count } from './numbers.ts';
import type { Counts, ReviewRecord } from '../code-review/record.ts';
import { VERIFIER } from '../lib/reviewers.ts';

const BEFORE_WORK = ['refused', 'invalid_issue', 'claimed_elsewhere', 'setup_failed', 'baseline_red', 'preflight_failed', 'queue_full', 'stopped', 'error'];

const cost = (runs: readonly Run[]): number => sum(runs.map(costOf));
const costPer = (runs: readonly Run[], n: number): number | null => (n ? rounded(cost(runs) / n, 2) : null);
const firstRound = (opened: readonly Run[]): number | null => percent(opened.filter((r) => r.rounds_to_accept === 1).length, opened.length);
const merged = (prs: readonly PrOutcome[]): PrOutcome[] => prs.filter((p) => p.merged);
const mergeRate = (prs: readonly PrOutcome[]): number | null => percent(merged(prs).length, prs.filter((p) => p.state !== 'OPEN').length);
const reworked = (prs: readonly PrOutcome[]): number => prs.filter((p) => (p.commits_after_factory ?? 0) > 0).length;

/** For budgets (/factory:loop start suggests about twice these). */
function budgets(runs: readonly Run[]): { per_run_p90: number | null; per_day_max: number | null } {
  const costs = runs.map(costOf).sort((a, b) => a - b);
  const days = grouped(runs.filter((r) => r.started_at), (r) => r.started_at?.slice(0, 10)).map(([, day]) => cost(day));
  return {
    per_run_p90: costs.length ? rounded(costs.at(Math.floor(costs.length * 0.9) - 1) ?? 0, 2) : null,
    per_day_max: days.length ? rounded(Math.max(...days), 2) : null,
  };
}

function reviewersIn(runs: readonly Run[]) {
  // A run that continues another one starts with its findings: those count once, in the last.
  const id = (repo?: string, run?: string): string => `${repo} ${run}`;
  const continued = new Set(runs.filter((r) => r.findings && r.resumed).map((r) => id(r.repo, r.resumed?.run)));
  const findings = runs.filter((r) => !continued.has(id(r.repo, r.run_id))).flatMap((r) => r.findings ?? []).filter((f) => f.reviewer !== VERIFIER);
  const passes = runs.flatMap((r) => r.reviewers ?? []);   // failed ones too
  return unique([...passes.map((p) => p.name), ...findings.map((f) => f.reviewer)]).map((name) => {
    const own = passes.filter((p) => p.name === name);
    const answered = (answer: string): number => findings.filter((f) => f.reviewer === name && f.answer === answer).length;
    return {
      name, passes: own.length, failed: own.filter((p) => p.status === 'failed').length,
      minutes: rounded(sum(own.map((p) => Number(p['seconds'] ?? 0))) / 60, 1), fixed: answered('fixed'), declined: answered('declined'),
    };
  });
}

/** The critical and important findings that a person posted with /factory:code-review on the pull requests that these
 *  runs opened, without those that the pull request itself listed as still open. PRS: those with such a review. A review
 *  of an older version does not say which were new: then its pull request is left out, since its number is not known. */
function foundByHuman(opened: readonly Run[], reviews: readonly ReviewRecord[]): { prs: number; findings: number } {
  const urls = new Set(present(opened.map((r) => r.pr_url)));
  const chosen = reviews.filter((r) => r.posted && r.chosen && urls.has(r.pr_url ?? ''));
  const known = grouped(chosen, (r) => r.pr_url).map(([, own]) => own.map((r) => r.new_findings))
    .filter((all): all is Counts[] => !all.includes(undefined));
  return { prs: known.length, findings: sum(known.flat().map((n) => (n.critical ?? 0) + (n.important ?? 0))) };
}

export function historyStats(history: History, reviews: readonly ReviewRecord[], since: string) {
  const runs = history.runs.filter((r) => since === '' || (r.started_at ?? '') >= since);
  const { prs, rootCauses } = outcomesOf(runs, history.outcomes);
  const opened = withOutcome(runs, 'pr_opened');
  const done = merged(prs);
  const rounds = roundsOf(runs);
  const trials = runs.flatMap((r) => r.tester ?? []);
  const criteria = (result: 'pass' | 'fail' | 'could_not_check'): number => sum(trials.map((t) => t[result]));
  return {
    since: since || null, runs: runs.length, first_run: runs[0]?.started_at ?? null, last_run: runs.at(-1)?.started_at ?? null,
    outcomes: counts(runs.map((r) => r.outcome)),
    by_kind: grouped(runs.filter((r) => r.kind), (r) => r.kind).map(([kind, own]) => ({
      kind, runs: own.length, pr_opened: withOutcome(own, 'pr_opened').length,
      root_cause_posted: withOutcome(own, 'root_cause_posted').length, parked: withOutcome(own, 'parked').length,
    })),
    parked_reasons: counts(withOutcome(runs, 'parked').map((r) => r.reason_category)),
    stopped_before_work: counts(withOutcome(runs, ...BEFORE_WORK).map((r) => `${r.outcome}:${r.reason_category ?? '-'}`)),
    rounds: { avg_to_accept: mean(present(opened.map((r) => r.rounds_to_accept))), first_round_accept_pct: firstRound(opened) },
    // null: something is, and it cannot be counted. Older versions opened none, and do not say so.
    opened_with_open_findings: opened.filter((r) => r.open_findings === null || (r.open_findings ?? 0) > 0).length,
    found_by_human: foundByHuman(opened, reviews),
    check_failures: counts(checksFailedIn(runs)),
    verifier: { accepted: rounds.filter((r) => r.verdict === 'accepted').length, rejected: rounds.filter((r) => r.verdict === 'rejected').length },
    reviewers: reviewersIn(runs),
    tester: { tries: trials.length, pass: criteria('pass'), fail: criteria('fail'), could_not_check: criteria('could_not_check') },
    investigation: counts(rounds.filter((r) => r.phase === 'investigate').map((r) => r.agent)),
    denied_tools: counts(deniedIn(runs)),
    // What runs that were handed back did not have: each once per run.
    missing: counts(withOutcome(runs, 'parked').flatMap((r) => (r.missing ?? []).map((m) => `${m.kind}: ${m.what ?? '?'}`))),
    cost_usd: { total: rounded(cost(runs), 2), per_pr_opened: costPer(runs, opened.length), per_merged: costPer(runs, done.length), ...budgets(runs) },
    prs: {
      tracked: prs.length, merged: done.length, closed_unmerged: prs.filter((p) => p.state === 'CLOSED').length,
      open: prs.filter((p) => p.state === 'OPEN').length, merge_pct: mergeRate(prs),
      avg_hours_to_merge: mean(present(done.map((p) => p.hours_to_merge))),
      changes_requested: prs.filter((p) => p.changes_requested > 0).length, reworked_after_factory: reworked(done),
      revised_by_factory: prs.filter((p) => (p.factory_revisions ?? 0) > 0).length, factory_revisions: sum(prs.map((p) => p.factory_revisions ?? 0)),
      reverted: prs.filter((p) => p.reverted).length,
    },
    root_causes: counts(rootCauses.map((r) => r.state)),
    kit_versions: counts(runs.map((r) => r.kit?.commit)),
    superpowers_versions: counts(runs.map((r) => r.superpowers?.version ?? 'not recorded')),
  };
}

/** Compares the repositories of the hub, and the versions of the kit. */
export function hubStats(history: History, since: string) {
  const runs = history.runs.filter((r) => since === '' || (r.started_at ?? '') >= since);
  const { prs } = outcomesOf(runs, history.outcomes);
  return {
    repos: unique(runs.map((r) => r.repo ?? '')).length,
    by_repo: grouped(runs, (r) => r.repo).map(([repo, own]) => {
      const ownPrs = prs.filter((p) => p.repo === repo);
      return {
        repo, runs: own.length, pr_opened: withOutcome(own, 'pr_opened').length, parked: withOutcome(own, 'parked').length,
        merged: merged(ownPrs).length, merge_pct: mergeRate(ownPrs), reworked: reworked(ownPrs), reverted: ownPrs.filter((p) => p.reverted).length,
        cost_usd: rounded(cost(own), 2),
      };
    }),
    by_kit: grouped(runs, (r) => r.kit?.commit).map(([kit, own]) => {
      const ownPrs = outcomesOf(own, prs).prs;
      return {
        kit, first_run: own.map((r) => r.started_at ?? '').sort()[0] ?? '', runs: own.length, repos: unique(own.map((r) => r.repo ?? '')).length,
        parked_pct: percent(withOutcome(own, 'parked').length, withOutcome(own, 'pr_opened', 'parked', 'root_cause_posted').length),
        first_round_accept_pct: firstRound(withOutcome(own, 'pr_opened')), merge_pct: mergeRate(ownPrs), reworked: reworked(ownPrs),
      };
    }).sort((a, b) => (a.first_run < b.first_run ? -1 : a.first_run > b.first_run ? 1 : 0)),
    // The same failure in several repositories points at the kit, not at one repository.
    shared_failures: grouped(runs.flatMap((r) => [
      ...checksFailedIn([r]).map((c) => `check:${c}`),
      ...(r.outcome === 'parked' ? [`parked:${r.reason_category ?? '-'}`] : []),
      ...deniedIn([r]).map((d) => `denied:${d}`),
    ].map((key) => ({ key, repo: r.repo ?? '' }))), (f) => f.key)
      .map(([key, all]) => ({ key, count: all.length, repos: unique(all.map((f) => f.repo)) }))
      .filter((f) => f.repos.length > 1).sort((a, b) => b.repos.length - a.repos.length || b.count - a.count),
  };
}

const or = (value: string | number | null): string | number => value ?? '-';
const rows = (list: readonly Count[]): string[] => (list.length ? list.map((c) => `  ${c.count}  ${or(c.key)}`) : ['  (none)']);

export function statsText(s: ReturnType<typeof historyStats>, hub: ReturnType<typeof hubStats> | null): string {
  const { prs, cost_usd: usd } = s;
  const lines = [
    `Factory history${s.since ? ` since ${s.since}` : ''}: ${s.runs} run(s), ${or(s.first_run)} .. ${or(s.last_run)}`,
    '', 'Outcomes:', ...rows(s.outcomes),
    '', 'By kind:', ...s.by_kind.map((k) => `  ${k.kind}: ${k.runs} run(s), ${k.pr_opened} PR(s), ${k.root_cause_posted} root cause(s), ${k.parked} handed back`),
    '', 'Handed back, by reason:', ...rows(s.parked_reasons),
    '', 'Stopped before any work:', ...rows(s.stopped_before_work),
    '', `Rounds: avg to accept ${or(s.rounds.avg_to_accept)}, accepted in round 1: ${or(s.rounds.first_round_accept_pct)}%`,
    `PRs opened with something still open: ${s.opened_with_open_findings}`,
    `  important findings by the human after the draft: ${s.found_by_human.findings} in ${s.found_by_human.prs} pull requests`,
    '', 'Check failures (all rounds):', ...rows(s.check_failures),
    '', `Verifier: ${s.verifier.accepted} accepted, ${s.verifier.rejected} rejected`,
    '', 'Reviewers:', ...(s.reviewers.length ? s.reviewers.map((r) =>
      `  ${r.name}: ${r.passes} pass(es), ${r.failed} failed, ${r.minutes} min, ${r.fixed} finding(s) fixed, ${r.declined} declined`) : ['  (none)']),
    ...(s.tester.tries ? ['', `Tester: ${s.tester.tries} time(s), criteria: ${s.tester.pass} passed, ${s.tester.fail} failed, ${s.tester.could_not_check} not checked`] : []),
    '', 'Investigations:', ...rows(s.investigation),
    '', 'Denied tool calls:', ...rows(s.denied_tools),
    ...(s.missing.length ? ['', 'Missing when it was handed back:', ...rows(s.missing)] : []),
    '', `Cost: $${usd.total} total, $${or(usd.per_pr_opened)} per PR opened, $${or(usd.per_merged)} per PR merged`,
    '', `PRs (after sync): ${prs.tracked} tracked, ${prs.merged} merged, ${prs.closed_unmerged} closed unmerged, ${prs.open} open; merge rate ${or(prs.merge_pct)}%`,
    `  avg hours to merge ${or(prs.avg_hours_to_merge)}, changes requested on ${prs.changes_requested}, you added commits to ${prs.reworked_after_factory}, reverted ${prs.reverted}`,
    `  revised by the factory after your review: ${prs.revised_by_factory} PR(s), ${prs.factory_revisions} revision(s)`,
    '', 'Root causes (after sync):', ...rows(s.root_causes),
    '', 'Kit versions used:', ...rows(s.kit_versions),
    '', 'Superpowers versions used:', ...rows(s.superpowers_versions),
  ];
  if (hub) {
    lines.push('', `Repositories in the hub: ${hub.repos}`,
      ...hub.by_repo.map((r) => `  ${r.repo}: ${r.runs} run(s), ${r.pr_opened} PR(s), ${r.parked} handed back, ${r.merged} merged (${or(r.merge_pct)}%), reworked ${r.reworked}, reverted ${r.reverted}, $${r.cost_usd}`),
      '', 'By kit version (oldest first):',
      ...hub.by_kit.map((k) => `  ${k.kit} from ${k.first_run}: ${k.runs} run(s) in ${k.repos} repo(s), handed back ${or(k.parked_pct)}%, round-1 accept ${or(k.first_round_accept_pct)}%, merged ${or(k.merge_pct)}%, reworked ${k.reworked}`),
      '', 'Failures shared by several repositories (likely the kit):',
      ...(hub.shared_failures.length ? hub.shared_failures.map((f) => `  ${f.count}  ${f.key}  in ${f.repos.join(', ')}`) : ['  (none)']));
  }
  return lines.join('\n');
}
