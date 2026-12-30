// The state label of an issue on its pull request: a run shows it there (showOnPr), and each check of the loop compares the two
// (syncLabels). The issue is the source, and the factory writes it first. So a newer label on the pull request is one that a person
// put on there, and the issue follows it. A write that failed in between leaves the newer one on the issue.
import { allowed, knowAccounts } from '../lib/accounts.ts';
import { cameOn, eventsOf, gh, ghJson, hasLabel, issueOfPr, setLabel, viewIssue, viewPr, type Issue, type IssueEvent, type PullRequest } from '../lib/github.ts';
import { log } from '../lib/io.ts';
import { LABEL, REVIEW_STATES } from '../lib/kit.ts';

/** The labels that a pull request shows of its issue, one at a time. */
const SHOWN: readonly string[] = [...REVIEW_STATES, LABEL.progress, LABEL.needsInfo];
type Labeled = Pick<Issue, 'labels'>;
const statesOf = (item: Labeled): string[] => SHOWN.filter((l) => hasLabel(item, l));

/** Puts STATE, and no other state, on a pull request. ONLY_FROM: only when it has that one. False when it is not there then. */
export function putOnPr(pr: number | string, state: string, onlyFrom = ''): boolean {
  const now = viewPr(pr, ['labels']);
  if (!now || (onlyFrom && !hasLabel(now, onlyFrom))) return false;
  const others = statesOf(now).filter((l) => l !== state);
  if (!others.length && hasLabel(now, state)) return true;
  return gh(['pr', 'edit', String(pr), ...others.flatMap((l) => ['--remove-label', l]), '--add-label', state], { stderr: 'drop' }) !== null;
}
/** Shows the state that an issue has now on its pull request. It never ends a run: what GitHub does not take, the next check of the
 *  loop repairs. A label that is no such state changes nothing. */
export function showOnPr(pr: number | string, state: string): void {
  if (SHOWN.includes(state) && !putOnPr(pr, state)) log(`  (could not put ${state} on the pull request ${pr}: the next check of the loop tries again)`);
}

/** Every open pull request of the factory and its issue have the same state after this, as far as GitHub takes it. */
export function syncLabels(): void {
  const prs = (ghJson<Pick<PullRequest, 'number' | 'labels' | 'headRefName' | 'isCrossRepository'>[]>(
    ['pr', 'list', '--state', 'open', '--limit', '200', '--json', 'number,labels,headRefName,isCrossRepository']) ?? []).filter((p) => issueOfPr(p) !== null);
  if (!prs.length) return;
  // After the pull requests: the factory writes the issue first, so a change that comes in between shows here.
  const issues = ghJson<Pick<Issue, 'number' | 'labels'>[]>(['issue', 'list', '--state', 'open', '--limit', '1000', '--json', 'number,labels']) ?? [];
  for (const pr of prs) {
    const issue = issues.find((i) => i.number === issueOfPr(pr));
    if (issue) sync(issue.number, statesOf(issue), pr.number, statesOf(pr));
  }
}
/** ON: the states of the issue. SHOWN_NOW: those of its pull request. */
function sync(issue: number, on: readonly string[], pr: number, shownNow: readonly string[]): void {
  if (!on.length) return;
  // While a run has the issue nothing is taken from the pull request, and the issue is the run's.
  if (on.includes(LABEL.progress)) {
    if (shownNow.join() !== LABEL.progress) showOnPr(pr, LABEL.progress);
    return;
  }
  // Only one state stays, but a request for changes beside a hand-back is there on purpose: it waits on the issue for the next round.
  const own = on.every((l) => l === LABEL.needsInfo || l === LABEL.changes) && on.includes(LABEL.needsInfo) ? [LABEL.needsInfo] : on;
  if (own.length === 1 && shownNow.join() === own[0]) return;
  const state = wins(issue, own, pr, shownNow);
  if (state === null) return;
  // A run can have claimed it, or somebody changed it, since it was read.
  const now = viewIssue(issue, ['state', 'labels']);
  if (now?.state !== 'OPEN' || statesOf(now).join() !== on.join()) return;
  if (own.length > 1 || own[0] !== state) {
    if (!setLabel(issue, on.filter((l) => l !== state), state)) return;
    log(`#${issue}: -> ${state}, the label that was put on last`);
  }
  showOnPr(pr, state);
}
/** The review state that somebody who decides put on the pull request after the issue got the one that it HAS; null without one,
 *  undefined when GitHub does not say. */
export function newerOnPr(issue: number, has: string, pr: number): string | null | undefined {
  const now = viewPr(pr, ['labels']);
  if (!now) return undefined;
  const others = REVIEW_STATES.filter((l) => l !== LABEL.aiReview && l !== has && hasLabel(now, l));
  const state = wins(issue, [has], pr, others);
  return state === has ? null : state ?? undefined;
}
/** The state that both get; null when GitHub does not say. Events are read only where they decide. */
function wins(issue: number, on: readonly string[], pr: number, shownNow: readonly string[]): string | null {
  const asked = shownNow.filter((l) => REVIEW_STATES.includes(l));
  if (on.length === 1 && asked.every((l) => l === on[0])) return on[0]!;
  knowAccounts();
  const events = eventsOf(issue);
  const prEvents = asked.length ? eventsOf(pr) : [];
  return events && prEvents && newestState(events, on, prEvents, asked);
}
/** Of the states ON the issue and those ASKED for on its pull request, the one that came on last: the issue's at the same second, and
 *  on the pull request only by someone who decides. Null when GitHub does not list yet who put one on there. */
export function newestState(events: readonly IssueEvent[], on: readonly string[], prEvents: readonly IssueEvent[], asked: readonly string[]): string | null {
  const last = (from: readonly IssueEvent[], states: readonly string[]): { state: string; event: IssueEvent | undefined }[] =>
    states.map((state) => ({ state, event: cameOn(from, state).at(-1) }));
  const latest = (from: readonly IssueEvent[], found: { state: string; event: IssueEvent | undefined }[]): (typeof found)[number] | undefined =>
    found.sort((a, b) => from.indexOf(a.event!) - from.indexOf(b.event!)).at(-1);
  const onIssue = last(events, on);
  // One that GitHub does not list yet has just come.
  const own = onIssue.find((s) => !s.event) ?? latest(events, onIssue)!;
  const onPr = last(prEvents, asked);
  if (onPr.some((s) => !s.event)) return null;
  const theirs = latest(prEvents, onPr.filter((s) => allowed(s.event!.actor?.login ?? '')));
  return theirs && own.event && theirs.event!.created_at > own.event.created_at ? theirs.state : own.state;
}
