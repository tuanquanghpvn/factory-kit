// What people do on a pull request: whether one of them is reviewing it now, or has asked for changes.
import { allowed, isFactoryAccount, writesForFactory } from '../lib/accounts.ts';
import { utc } from '../lib/files.ts';
import { cameOn, pages, type IssueEvent } from '../lib/github.ts';
import { LABEL } from '../lib/kit.ts';

interface User { login: string; type?: string }
export interface Review { id: number; user: User | null; state: string; submitted_at?: string | null; body?: string | null }
export interface Remark { user: User | null; created_at: string; body?: string | null }
export interface InlineRemark extends Remark {
  pull_request_review_id?: number | null; author_association?: string; path?: string; line?: number | null; original_line?: number | null; diff_hunk?: string; updated_at?: string; node_id?: string;
}
export interface Talk { reviews: Review[]; comments: Remark[]; inline: InlineRemark[] }

/** Null when GitHub cannot be asked. */
export function talkOn(repo: string, pr: number): Talk | null {
  const list = <T>(what: string): T[] | null => pages<T>([`repos/${repo}/${what}?per_page=100`], { stderr: 'drop' });
  const [reviews, comments, inline] = [list<Review>(`pulls/${pr}/reviews`), list<Remark>(`issues/${pr}/comments`), list<InlineRemark>(`pulls/${pr}/comments`)];
  return reviews && comments && inline ? { reviews, comments, inline } : null;
}

const byFactory = (c: { user: User | null; body?: string | null }): boolean => (c.body ?? '').includes('<!-- factory-') && writesForFactory(c.user?.login ?? '');
/** A review of the AI, whoever's account posted it: another machine can have its own. */
const byReviewer = (c: { body?: string | null }): boolean => /^<!-- factory-(?:ai-review|ai-finding|chosen-review):v1/.test(c.body ?? '');
const isPerson = (u: User | null): boolean => u !== null && u.type !== 'Bot' && !u.login.endsWith('[bot]') && !isFactoryAccount(u.login);
/** The bodies of the factory's own comments. */
export const factorySaid = (talk: Talk): string[] => talk.comments.filter(byFactory).map((c) => c.body ?? '');

// ---- what is dealt with ------------------------------------------------------------------------
// A review round reads what people said when it starts, and answers at its end. What they say in between is
// for the next round, so the answer names the time up to which the round has read (GATHERED), and the
// commit that it pushed.
const TIME = '[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:]{8}Z';
const DEALT = new RegExp(`^<!-- factory-(?:review-response|steward):v1 (?:said=\\S+ )?gathered=(${TIME})(?: head=([0-9a-f]+))? -->`);
export const responseMark = (gathered: string, head: string): string => `<!-- factory-review-response:v1 gathered=${gathered} head=${head} -->`;
/** Says that nothing was read or answered, so that the label which follows moves nothing. */
export const withdrawnMark = (gathered: string): string => `<!-- factory-steward:v1 said=withdrawn gathered=${gathered} -->`;

/** AT: when it was said. GATHERED: up to when it dealt with what people said. NAMED: the mark says so; older
 *  versions of the factory wrote none, and meant the time of the answer. */
interface Dealt { at: string; gathered: string; head: string; named: boolean }
const dealt = (talk: Talk): Dealt[] => talk.comments.filter(byFactory).flatMap((c): Dealt[] => {
  const m = DEALT.exec(c.body!);
  if (m) return [{ at: c.created_at, gathered: m[1]!, head: m[2] ?? '', named: true }];
  return c.body!.startsWith('<!-- factory-review-response') ? [{ at: c.created_at, gathered: c.created_at, head: '', named: false }] : [];
});
const latest = (times: readonly string[]): string => [...times].sort().at(-1) ?? '';

const cameOnAny = (events: readonly IssueEvent[], labels: readonly string[]): Set<IssueEvent> => new Set(labels.flatMap((l) => cameOn(events, l)));
/** The events by which the pull request came to a review, of the AI or of the human. */
export const cameToReview = (events: readonly IssueEvent[]): Set<IssueEvent> => cameOnAny(events, [LABEL.aiReview, LABEL.review]);
/** Of those, the first of each stretch of review: from the AI review it goes on to the human without a new one, so what was said
 *  during the AI review stays open. */
function handOvers(events: readonly IssueEvent[]): IssueEvent[] {
  const review = cameToReview(events);
  const ends = cameOnAny(events, [LABEL.progress, LABEL.changes, LABEL.needsInfo, LABEL.ready]);
  let inside = false;
  return events.filter((e) => {
    const first = review.has(e) && !inside;
    if (review.has(e)) inside = true;
    else if (ends.has(e)) inside = false;
    return first;
  });
}

/** Since when what people say here is still to be dealt with: since the last round read it, or the issue came
 *  to a review in another way (OPENED: the pull request, when it never did). */
export function openSince(talk: Talk, events: readonly IssueEvent[], opened: string): string {
  const marks = dealt(talk);
  const handedOver = handOvers(events);
  // The label that a round puts on at its end says nothing about what came while it worked.
  const closing = new Set(marks.filter((m) => m.named).map((m) => handedOver.find((e) => e.created_at >= m.at)));
  return latest([handedOver.findLast((e) => !closing.has(e))?.created_at || opened, ...marks.map((m) => m.gathered)]);
}
/** Just after the last thing that anybody said: a round that has read TALK has read up to here. */
export function readUpTo(talk: Talk, otherwise: string): string {
  const last = latest([...talk.reviews.map((v) => v.submitted_at ?? ''), ...[...talk.comments, ...talk.inline].map((c) => c.created_at)]) || otherwise;
  return utc(Math.floor(Date.parse(last) / 1000) + 1);
}
/** When an inline comment was sent: with its review, which can be long after it was written. */
export const sentAt = (talk: Talk, c: InlineRemark): string =>
  latest([c.created_at, talk.reviews.find((v) => v.id === c.pull_request_review_id)?.submitted_at ?? '']);

// ---- who is at it ------------------------------------------------------------------------------
/** Why nothing is pushed now, or ''. PUSHED: when HEAD, its last commit, came. */
export function heldBy(talk: Talk, pushed: string, head: string, autoMerge: boolean): string {
  if (autoMerge) return 'it is set to merge by itself';
  const approved = approvedBy(talk);
  if (approved) return `@${approved} approved it`;
  const reviewing = reviewingNow(talk, pushed, head);
  return reviewing && `@${reviewing} is reviewing it`;
}
/** Whose approval stands, however old it is: what they approved would change under them. */
export function approvedBy(talk: Talk): string {
  return standing(talk).find((v) => v.state === 'APPROVED' && isPerson(v.user) && !byFactory(v))?.user?.login ?? '';
}
/** What each one decided last. */
function standing(talk: Talk): Review[] {
  const last = new Map<string, Review>();
  for (const v of [...talk.reviews].sort((a, b) => ((a.submitted_at ?? '') < (b.submitted_at ?? '') ? -1 : 1))) {
    if (['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(v.state)) last.set(v.user?.login ?? '', v);
  }
  return [...last.values()];
}
/** A person has reviewed or commented since the last push, or has begun a review. Who, or ''. */
export function reviewingNow(talk: Talk, pushed: string, head = ''): string {
  const marks = dealt(talk);
  // The factory pushed HEAD at the end of a round: what was said while that worked came before the push.
  const since = marks.findLast((m) => m.head !== '' && m.head === head)?.gathered ?? latest([pushed, ...marks.map((m) => m.gathered)]);
  const notPerson = (c: Parameters<typeof byFactory>[0]): boolean => byFactory(c) || byReviewer(c);
  const ours = new Set(talk.reviews.filter(notPerson).map((v) => v.id));
  const said = [
    // One that is not sent yet: GitHub shows it to its author only.
    ...talk.reviews.filter((v) => !ours.has(v.id)).map((v) => ({ user: v.user, at: v.state === 'PENDING' ? '9' : v.submitted_at ?? '' })),
    ...talk.comments.filter((c) => !notPerson(c)).map((c) => ({ user: c.user, at: c.created_at })),
    ...talk.inline.filter((c) => !notPerson(c) && !ours.has(c.pull_request_review_id ?? 0)).map((c) => ({ user: c.user, at: c.created_at })),
  ];
  return said.filter((s) => isPerson(s.user) && s.at >= since).sort((a, b) => (a.at < b.at ? -1 : 1)).at(-1)?.user?.login ?? '';
}

/** GitHub's "Request changes" by someone in ALLOWED_AUTHORS that still stands, given SINCE (openSince). Their
 *  login, or ''. */
export const changesRequested = (talk: Talk, since: string): string =>
  standing(talk).find((v) => v.state === 'CHANGES_REQUESTED' && allowed(v.user?.login ?? '') && (v.submitted_at ?? '') >= since)?.user?.login ?? '';
