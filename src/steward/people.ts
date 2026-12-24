// What people do on a pull request: whether one of them is reviewing it now, or has asked for changes.
import { allowed, isFactoryAccount, writesForFactory } from '../lib/accounts.ts';
import { pages, type IssueEvent, isLabeled } from '../lib/github.ts';
import { LABEL } from '../lib/kit.ts';

interface User { login: string; type?: string }
export interface Review { id: number; user: User | null; state: string; submitted_at?: string | null; body?: string | null }
export interface Remark { user: User | null; created_at: string; body?: string | null; pull_request_review_id?: number | null }
export interface Talk { reviews: Review[]; comments: Remark[]; inline: Remark[] }

/** Null when GitHub cannot be asked. */
export function talkOn(repo: string, pr: number): Talk | null {
  const list = <T>(what: string): T[] | null => pages<T>([`repos/${repo}/${what}?per_page=100`], { stderr: 'drop' });
  const [reviews, comments, inline] = [list<Review>(`pulls/${pr}/reviews`), list<Remark>(`issues/${pr}/comments`), list<Remark>(`pulls/${pr}/comments`)];
  return reviews && comments && inline ? { reviews, comments, inline } : null;
}

const byFactory = (c: { user: User | null; body?: string | null }): boolean => (c.body ?? '').includes('<!-- factory-') && writesForFactory(c.user?.login ?? '');
const isPerson = (u: User | null): boolean => u !== null && u.type !== 'Bot' && !u.login.endsWith('[bot]') && !isFactoryAccount(u.login);
/** The bodies of the factory's own comments. */
export const factorySaid = (talk: Talk): string[] => talk.comments.filter(byFactory).map((c) => c.body ?? '');
/** When the factory last answered a review here: what was said before that is dealt with. */
const answeredAt = (talk: Talk): string => talk.comments.filter((c) => byFactory(c) && c.body!.startsWith('<!-- factory-review-response')).map((c) => c.created_at).sort().at(-1) ?? '';

/** A person has reviewed or commented since the last push (PUSHED: the time of its last commit), or has begun
 *  a review. Who, or ''. An approval counts too: what they approved would change under them. */
export function reviewingNow(talk: Talk, pushed: string): string {
  const since = [pushed, answeredAt(talk)].sort().at(-1)!;
  const ours = new Set(talk.reviews.filter(byFactory).map((v) => v.id));
  const said = [
    // One that is not sent yet: GitHub shows it to its author only.
    ...talk.reviews.filter((v) => !ours.has(v.id)).map((v) => ({ user: v.user, at: v.state === 'PENDING' ? '9' : v.submitted_at ?? '' })),
    ...talk.comments.filter((c) => !byFactory(c)).map((c) => ({ user: c.user, at: c.created_at })),
    ...talk.inline.filter((c) => !byFactory(c) && !ours.has(c.pull_request_review_id ?? 0)).map((c) => ({ user: c.user, at: c.created_at })),
  ];
  return said.filter((s) => isPerson(s.user) && s.at >= since).sort((a, b) => (a.at < b.at ? -1 : 1)).at(-1)?.user?.login ?? '';
}

/** GitHub's "Request changes" by someone in ALLOWED_AUTHORS that still stands, given since the factory last
 *  handed the pull request over. Their login, or ''. */
export function changesRequested(talk: Talk, handedOver: string): string {
  const since = [handedOver, answeredAt(talk)].sort().at(-1)!;
  const last = new Map<string, Review>();
  for (const v of [...talk.reviews].sort((a, b) => ((a.submitted_at ?? '') < (b.submitted_at ?? '') ? -1 : 1))) {
    if (['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(v.state) && allowed(v.user?.login ?? '')) last.set(v.user!.login, v);
  }
  return [...last.values()].find((v) => v.state === 'CHANGES_REQUESTED' && (v.submitted_at ?? '') >= since)?.user?.login ?? '';
}
/** When the issue last came to the human for a review. */
export const handedOverAt = (events: readonly IssueEvent[], otherwise: string): string =>
  events.findLast((e) => isLabeled(e, LABEL.review))?.created_at || otherwise;
