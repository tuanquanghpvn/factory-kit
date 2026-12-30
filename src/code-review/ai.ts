// The AI review of the loop: the markers that it and the answers to it carry on GitHub, its rounds, and what its findings lead to.
import { allowed, writesForFactory } from '../lib/accounts.ts';
import { withoutAiPrefix } from '../lib/ai-comment.ts';
import { config } from '../lib/config.ts';
import { cameOn, eventsOf, hasLabel, issueOfPr, labeledAt, repoName, viewIssue, viewPr, type Issue, type PullRequest } from '../lib/github.ts';
import { die } from '../lib/io.ts';
import { LABEL, REVIEW_STATES } from '../lib/kit.ts';
import { quote } from '../lib/text.ts';
import { sentAt, talkOn, type Talk } from '../steward/people.ts';
import type { Verdict } from './claude.ts';
import { worstFirst, type Finding } from './findings.ts';
import type { Subject } from './subject.ts';

/** clean: nothing left to fix. changes: the agent has something to fix. human: only a person can go on. */
export type Result = 'clean' | 'changes' | 'human';
/** Who has to act on a finding. */
export type For = 'agent' | 'human' | 'nobody';
export interface ReviewMark { round: number; head: string; result: Result; at: string }

// ---- the markers -------------------------------------------------------------------------------
export const reviewMark = (m: Omit<ReviewMark, 'at'>): string => `<!-- factory-ai-review:v1 round=${m.round} head=${m.head} result=${m.result} -->`;
export const findingMark = (id: string, who: For): string => `<!-- factory-ai-finding:v1 id=${id} for=${who} -->`;
/** Of a review that a person asked for, and whose findings they may have chosen: it is no round and has no result. */
export const CHOSEN_MARK = '<!-- factory-chosen-review:v1 -->';
/** Comes after the first marker of the comment in which the agent answers. */
export const answersMark = (answers: ReadonlyMap<string, string>): string =>
  `<!-- factory-ai-answers:v1 ${[...answers].map(([id, status]) => `${id}=${status}`).join(' ')} -->`;

const REVIEW = /^<!-- factory-ai-review:v1 round=(\d+) head=([0-9a-f]+) result=(clean|changes|human) -->/;
const FINDING = /^<!-- factory-ai-finding:v1 id=(\d+\.\d+) for=(agent|human|nobody) -->\n/;
const ANSWERS = /^(?:<!-- factory-.*-->\r?\n)*<!-- factory-ai-answers:v1 (.*) -->/;
/** Anybody can write a marker: it counts from those who decide and from the factory. */
const counts = (c: { user: { login: string } | null }): boolean => allowed(c.user?.login ?? '') || writesForFactory(c.user?.login ?? '');
const byTime = <T extends { at: string }>(list: T[]): T[] => list.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));

/** Those whose author is in ALLOWED_AUTHORS or is the factory, the oldest first. */
export const reviewMarks = (talk: Talk): ReviewMark[] => byTime(talk.reviews.filter(counts).flatMap((v): ReviewMark[] => {
  const m = REVIEW.exec(v.body ?? '');
  return m && v.submitted_at ? [{ round: Number(m[1]), head: m[2]!, result: m[3] as Result, at: v.submitted_at }] : [];
}));
/** When the latest round 1 was posted: the numbers of the findings begin again with it. */
const begunAt = (marks: readonly ReviewMark[]): string => (marks.findLast((m) => m.round === 1) ?? marks[0])?.at ?? '';

/** The comments that answer the findings of these rounds, the oldest first. */
const answerComments = (talk: Talk): { at: string; body: string; answers: string }[] => {
  const since = begunAt(reviewMarks(talk));
  return byTime(talk.comments.filter(counts).flatMap((c) => {
    const answers = ANSWERS.exec(c.body ?? '')?.[1];
    return answers !== undefined && c.created_at >= since ? [{ at: c.created_at, body: c.body!, answers }] : [];
  }));
};
/** What the agent answered last to each finding of these rounds: "fixed" or "declined". */
const answersIn = (talk: Talk): Map<string, string> =>
  new Map(answerComments(talk).flatMap((c) => c.answers.split(' ').map((a) => a.split('=') as [string, string])));
/** The numbers of those that it declined. */
export const declinedIn = (talk: Talk): Set<string> => new Set([...answersIn(talk)].filter(([, status]) => status === 'declined').map(([id]) => id));
/** The numbers of the findings of these rounds that go to the human when a review repeats them: the agent declined them, or they were
 *  for the human before. */
export function humansWhenRepeated(talk: Talk): Set<string> {
  const since = begunAt(reviewMarks(talk));
  return new Set([...declinedIn(talk), ...postedFindings(talk).filter((f) => f.for === 'human' && f.at >= since).map((f) => f.id)]);
}

/** A finding as it is on GitHub. PATH and LINE are of an inline comment, else '' and 0. TEXT: without its marker. */
export interface Posted { id: string; for: For; path: string; line: number; text: string; at: string }
/** The findings of all rounds, inline or in the text of a review, in the order in which they were posted. */
export function postedFindings(talk: Talk): Posted[] {
  const read = (body: string, at: string, path = '', line = 0): Posted[] => {
    const m = FINDING.exec(body);
    return m ? [{ id: m[1]!, for: m[2] as For, path, line, text: body.slice(m[0].length).trimEnd(), at }] : [];
  };
  const lf = (body: string | null | undefined): string => (body ?? '').replaceAll('\r\n', '\n');
  return byTime([
    ...talk.inline.filter(counts).flatMap((c) => read(lf(c.body), sentAt(talk, c), c.path, c.line ?? c.original_line ?? 0)),
    ...talk.reviews.filter((v) => counts(v) && REVIEW.test(v.body ?? '')).flatMap((v) => {
      const body = lf(v.body);
      const footer = body.lastIndexOf('\n---\n<sub>');
      return (footer < 0 ? body : body.slice(0, footer)).split(/^(?=<!-- factory-ai-finding:v1 )/m).flatMap((block) => read(block, v.submitted_at ?? ''));
    }),
  ]);
}

/** The findings that a person chose for a review. Its text lists all of them, so of those only the ones count that have no comment
 *  on a line of the diff. They have no number: ''. */
export function chosenFindings(talk: Talk): Posted[] {
  const chosen = (c: { user: { login: string } | null; body?: string | null }): boolean => counts(c) && (c.body ?? '').startsWith(CHOSEN_MARK);
  const one = (text: string, at: string, path = '', line = 0): Posted => ({ id: '', for: 'agent', path, line, text, at });
  const lf = (body: string | null | undefined): string => (body ?? '').replaceAll('\r\n', '\n');
  const comments = talk.inline.filter(chosen);
  const inline = comments.map((c) => one(lf(c.body).slice(CHOSEN_MARK.length + 1).trimEnd(), sentAt(talk, c), c.path, c.line ?? c.original_line ?? 0));
  // As the list has it, which names the line of that time: a push can have moved it since.
  const said = inline.map((f, i) => `\`${f.path}:${comments[i]!.original_line ?? f.line}\` ${withoutAiPrefix(f.text).replace(/^\*\*\[\w+\]\*\* /, '').replaceAll('\n', ' ')}`);
  return byTime([...inline, ...talk.reviews.filter(chosen).flatMap((v) => {
    const at = v.submitted_at ?? '';
    const list = lf(v.body).split(/^### Findings \(\d+\)$/m).slice(1).at(-1) ?? '';
    return [...list.matchAll(/^- (\*\*\[(?:critical|important|minor)\]\*\* .*)$/gm)].map((m) => m[1]!)
      .filter((l) => !inline.some((f, i) => f.at === at && l.includes(said[i]!))).map((l) => one(l, at));
  })]);
}

// ---- the label that asks for a review ----------------------------------------------------------
/** Whose label asks the loop for a review of a pull request: the number of its factory issue, when that has it, else its own. Null
 *  when neither does, and while a run has the issue. */
export function askedOn(pr: Pick<PullRequest, 'number' | 'labels'>, issue: Pick<Issue, 'number' | 'labels'> | null): number | null {
  if (issue && hasLabel(issue, LABEL.progress)) return null;
  return issue && hasLabel(issue, LABEL.aiReview) ? issue.number : hasLabel(pr, LABEL.aiReview) ? pr.number : null;
}
/** A pull request that waits for a review of the loop, as it is when that begins. ISSUE: the factory issue that it is for, and STATE the
 *  review state of that, null without one. ON: askedOn. SINCE: when that label came on, '' when GitHub does not say. */
export interface Asked { repo: string; pr: number; title: string; url: string; head: string; issue: number | null; state: string | null; on: number; since: string; marks: ReviewMark[] }
/** Null when nothing asks for one, or it is not open. */
export function readAsked(n: string): Asked | null {
  const p = viewPr(n, ['number', 'title', 'url', 'state', 'labels', 'headRefName', 'headRefOid', 'isCrossRepository']);
  if (p?.state !== 'OPEN') return null;
  const issue = issueOfPr(p);
  const its = issue === null ? null : viewIssue(issue, ['number', 'labels']) ?? die(`could not read issue #${issue} of PR #${n}`);
  const on = askedOn(p, its);
  if (on === null) return null;
  const state = its && (REVIEW_STATES.find((l) => hasLabel(its, l)) ?? null);
  const repo = repoName();
  const since = labeledAt(repo, on, (l) => l === LABEL.aiReview);
  const talk = talkOn(repo, p.number);
  if (since === null || !talk) die(`could not read what was said on PR #${n}`);
  return { repo, pr: p.number, title: p.title, url: p.url, head: p.headRefOid, issue, state, on, since, marks: reviewMarks(talk) };
}
/** The review that the label asks for, when it is posted already: only what follows from its result can be missing. One from before
 *  the label is finished business. */
export const postedSince = ({ marks, head, since }: Pick<Asked, 'marks' | 'head' | 'since'>): ReviewMark | null =>
  (since ? marks.findLast((m) => m.head === head && m.at > since) ?? null : null);

// ---- the rounds --------------------------------------------------------------------------------
/** HUMAN_SINCE: when it last became the turn of the human, or ''. What they ask for then begins at round 1 again, also when that was
 *  while the last review was reading. ASKED: when the label that asks for a review came on, each time. */
export function nextRound(marks: readonly ReviewMark[], humanSince: string, asked: readonly string[] = []): number {
  const last = marks.at(-1);
  if (!last || last.at <= humanSince) return 1;
  const answered = asked.filter((at) => at <= last.at).sort().at(-1) ?? last.at;   // the label that the last review was for
  return answered >= humanSince ? last.round + 1 : 1;
}
/** The round that a review of the loop is. LAST: the review before it, null in round 1. HUMANS: humansWhenRepeated. EARLIER: the findings so far with their
 *  answers, and what the people who decide said on the pull request; '' without any. */
export interface Round { round: number; limit: number; last: ReviewMark | null; humans: ReadonlySet<string>; earlier: string }
/** Null when GitHub cannot be asked. */
export function readRound(s: Subject): Round | null {
  const talk = talkOn(s.repo, Number(s.pr));
  const events = eventsOf(s.factoryIssue ?? s.pr);
  const onPr = s.factoryIssue === null ? [] : eventsOf(s.pr);   // it can have been asked for there
  if (!talk || !events || !onPr) return null;
  const marks = reviewMarks(talk);
  const round = nextRound(marks, cameOn(events, LABEL.review).at(-1)?.created_at ?? '', [events, onPr].flatMap((list) => cameOn(list, LABEL.aiReview)).map((e) => e.created_at));
  const last = round > 1 ? marks.at(-1)! : null;
  return { round, limit: config.AI_REVIEW_ROUNDS, last, humans: last ? humansWhenRepeated(talk) : new Set(), earlier: earlierText(talk, last ? begunAt(marks) : null) };
}
/** Written by the factory, whoever's account it used. Its reviews had no marker in older versions. */
const isFactoryText = (body: string): boolean => body.includes('<!-- factory-') || body.startsWith('## Factory code review');
/** SINCE: when these rounds began, null in the first one. */
function earlierText(talk: Talk, since: string | null): string {
  const parts: string[] = [];
  if (since !== null) {
    const answers = answersIn(talk);
    parts.push('# The findings so far', ...postedFindings(talk).filter((f) => f.at >= since).map((f) =>
      `## ${f.id}${f.path ? ` \`${f.path}:${f.line}\`` : ''}\n\n${quote(f.text)}\n\nAnswer: ${answers.get(f.id) ?? 'none'}`));
    const said = answerComments(talk).map((c) => quote(c.body.split(/\r?\n/).filter((l) => !l.startsWith('<!-- factory-')).join('\n')));
    if (said.length) parts.push('# What the agent answered, in its own words', ...said);
  }
  const people = byTime([
    ...talk.reviews.map((v) => ({ ...v, at: v.submitted_at ?? '', place: '' })),
    ...talk.comments.map((c) => ({ ...c, at: c.created_at, place: '' })),
    ...talk.inline.map((c) => ({ ...c, at: sentAt(talk, c), place: ` on \`${c.path}:${c.line ?? c.original_line ?? '?'}\`` })),
  ].filter((c) => c.at && c.body?.trim() && allowed(c.user?.login ?? '') && !isFactoryText(c.body)));
  if (people.length) parts.push('# What the people who decide said', ...people.map((c) => `@${c.user!.login}${c.place}, ${c.at}:\n\n${quote(c.body!)}`));
  return parts.length ? `${parts.join('\n\n')}\n` : '';
}

// ---- the decision ------------------------------------------------------------------------------
export interface Judged extends Finding { id: string; for: For }
/** What a review leads to: the agent fixes what it can while there are rounds left, all else that is not minor is for the human. */
export function decide(v: Verdict, round: number, limit: number, humans: ReadonlySet<string>): { result: Result; findings: Judged[] } {
  const judged = v.verdict !== 'cannot_judge';
  const whose = (f: Finding): For =>
    f.severity === 'minor' ? 'nobody' : !judged || f.in_task || round >= limit || (f.repeats !== null && humans.has(f.repeats)) ? 'human' : 'agent';
  const findings = worstFirst(v.findings).map((f, i) => ({ ...f, id: `${round}.${i + 1}`, for: whose(f) }));
  const some = (who: For): boolean => findings.some((f) => f.for === who);
  return { result: some('agent') ? 'changes' : !judged || some('human') ? 'human' : 'clean', findings };
}
