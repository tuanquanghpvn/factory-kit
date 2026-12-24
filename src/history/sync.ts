// factory history sync: what became of the pull requests and root causes, from GitHub.
import { allowedAuthors, isFactoryAccount } from '../lib/accounts.ts';
import { config } from '../lib/config.ts';
import { now, utc, writeAtomic } from '../lib/files.ts';
import { ghJson, me, viewIssue, type Login } from '../lib/github.ts';
import { LABEL } from '../lib/kit.ts';
import { jsonLines, outcomesFile, readHistory, scrubTexts, type Outcome, type PrOutcome, type RootCauseOutcome, type Run } from './records.ts';
import { grouped, rounded } from './numbers.ts';

interface Pr {
  number: number; url: string; title: string; state: PrOutcome['state']; createdAt: string; mergedAt: string | null; closedAt: string | null;
  reviews: { state: string; body: string | null; author: Login | null; submittedAt: string }[];
  comments: { body: string | null; author: Login | null; createdAt: string }[];
  commits: { oid: string }[];
}
interface Revert { title: string; body: string | null; url: string; mergedAt: string | null }

const excerpt = (text: string | null): string | null => (text === null ? null : [...text].slice(0, 600).join(''));
const seconds = (time: string): number => Date.parse(time) / 1000;

/** Merged or closed more than SYNC_SETTLE_DAYS ago: it will not change. */
function settled(o: Outcome): boolean {
  if (o.type !== 'pr' || o.state === 'OPEN') return false;
  const at = o.merged_at ?? o.closed_at;
  return at !== null && seconds(at) < now() - config.SYNC_SETTLE_DAYS * 86400;
}

/** A revert names the pull request it reverts ("Reverts owner/repo#123"). The title alone is only
 *  trusted for a merged one, with the revert merged after it. */
const revertOf = (pr: Pr, reverts: readonly Revert[]): Revert | undefined => reverts.find((r) => {
  const body = r.body ?? '';
  return body.includes(pr.url) || new RegExp(`#${pr.number}\\b`).test(body)
    || (pr.mergedAt !== null && r.title === `Revert "${pr.title}"` && (r.mergedAt ?? '') > pr.mergedAt);
});

/** RUNS: those that opened and updated it, in order. */
function prOutcome(pr: Pr, runs: readonly Run[], reverts: readonly Revert[], at: string): PrOutcome {
  const [first, last] = [runs[0], runs.at(-1)];
  const pushed = pr.commits.findIndex((c) => c.oid === last?.head_sha);
  const revert = revertOf(pr, reverts);
  const reviews = pr.reviews.filter((r) => r.body);
  return {
    type: 'pr', pr_url: pr.url, pr_number: pr.number, issue: first?.issue ?? null, kind: first?.kind ?? '-', run_id: first?.run_id ?? '',
    state: pr.state, merged: pr.mergedAt !== null, created_at: pr.createdAt, merged_at: pr.mergedAt, closed_at: pr.closedAt,
    hours_to_merge: pr.mergedAt === null ? null : rounded((seconds(pr.mergedAt) - seconds(pr.createdAt)) / 3600, 1),
    changes_requested: pr.reviews.filter((r) => r.state === 'CHANGES_REQUESTED').length,
    review_comments: reviews.length + pr.comments.length,
    commits_after_factory: pushed < 0 ? null : pr.commits.length - pushed - 1,
    factory_revisions: runs.filter((r) => r.outcome === 'pr_updated' && !r.steward).length,
    reverted: revert !== undefined, revert_pr: revert?.url ?? null,
    feedback: [
      ...reviews.map((r) => ({ by: r.author?.login ?? null, at: r.submittedAt, kind: r.state, text: excerpt(r.body) })),
      ...pr.comments.map((c) => ({ by: c.author?.login ?? null, at: c.createdAt, kind: 'comment', text: excerpt(c.body) })),
    ],
    synced_at: at,
  };
}

function rootCauseOutcome(run: Run, runs: readonly Run[], allowed: readonly string[], at: string): RootCauseOutcome {
  const [issue, posted] = [run.issue ?? null, run.ended_at ?? ''];
  const fixed = runs.some((r) => r.issue === issue && r.phases?.includes('fix') && (r.started_at ?? '') >= posted);
  const found = issue === null ? null : viewIssue(issue, ['state', 'labels', 'comments']);
  const has = (label: string): boolean => found?.labels?.some((l) => l.name === label) ?? false;
  const state = fixed ? 'approved' : found?.state === 'CLOSED' || has(LABEL.needsInfo) ? 'rejected'
    : has(LABEL.ready) ? 'approved_not_run' : has(LABEL.fixReview) ? 'pending' : 'unknown';
  const feedback = (found?.comments ?? [])
    .filter((c) => c.createdAt >= posted && allowed.includes(c.author?.login ?? '') && !c.body?.includes('<!-- factory-'))
    .map((c) => ({ by: c.author?.login ?? null, at: c.createdAt, text: excerpt(c.body) }));
  return { type: 'root_cause', issue, run_id: run.run_id ?? '', posted_at: posted, state, feedback, synced_at: at };
}

/** Writes outcomes.jsonl anew; what it did, in one line. */
export function sync(say: (message: string) => void): void {
  const { runs, outcomes: before } = readHistory();
  const allowed = config.ALLOWED_AUTHORS ? allowedAuthors() : [me()].filter((login) => !isFactoryAccount(login));
  const at = utc();
  const outcomes: Outcome[] = [];
  let [prs, rootCauses, kept] = [0, 0, 0];
  const keep = (old: Outcome): void => { outcomes.push(old); kept++; };

  const reverts = ghJson<Revert[]>(['pr', 'list', '--state', 'merged', '--search', 'Revert in:title', '--limit', '200', '--json', 'number,title,body,url,mergedAt']) ?? [];
  const withPr = runs.filter((r) => (r.outcome === 'pr_opened' || r.outcome === 'pr_updated') && r.pr_url);
  for (const [url, own] of grouped(withPr, (r) => r.pr_url)) {
    const old = before.find((o) => o.type === 'pr' && o.pr_url === url && settled(o));
    if (old) { keep(old); continue; }
    const pr = ghJson<Pr>(['pr', 'view', url ?? '', '--json', 'number,url,title,state,createdAt,mergedAt,closedAt,reviews,comments,commits']);
    if (!pr) { say(`could not read ${url}`); continue; }
    outcomes.push(scrubTexts(prOutcome(pr, own, reverts, at)));
    prs++;
  }
  for (const run of runs.filter((r) => r.outcome === 'root_cause_posted')) {
    // An approved root cause stays approved.
    const old = before.find((o) => o.type === 'root_cause' && o.run_id === run.run_id && o.state === 'approved');
    if (old) { keep(old); continue; }
    outcomes.push(scrubTexts(rootCauseOutcome(run, runs, allowed, at)));
    rootCauses++;
  }
  writeAtomic(outcomesFile(), jsonLines(outcomes));
  say(`synced ${prs} PR(s) and ${rootCauses} root cause(s), kept ${kept} settled -> ${outcomesFile()}`);
}
