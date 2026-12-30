// The end of a review of the loop: it is posted with its round and its result, and the label says whose turn it is.
import fs from 'node:fs';
import path from 'node:path';
import { byAi, withoutAiPrefix } from '../lib/ai-comment.ts';
import { tempDir, writeJson } from '../lib/files.ts';
import { gh, ghJson, hasLabel, setLabel, unlabel, viewIssue, viewPr } from '../lib/github.ts';
import { die, log } from '../lib/io.ts';
import { LABEL, REVIEW_STATES } from '../lib/kit.ts';
import { notify } from '../lib/news.ts';
import type { About } from '../lib/news-text.ts';
import { fitting } from '../lib/reviewers.ts';
import { inertLine, STILL_OPEN, withAiOpen } from '../lib/text.ts';
import { refreshVerified } from '../lib/verified.ts';
import { talkOn } from '../steward/people.ts';
import { newerOnPr, putOnPr, showOnPr } from '../watch/mirror.ts';
import { decide, findingMark, postedFindings, reviewMark, reviewMarks, type Asked, type For, type Judged, type Result, type ReviewMark, type Round } from './ai.ts';
import type { Verdict } from './claude.ts';
import { placeOf } from './findings.ts';
import { mustBePosted, postedAbout, postToGitHub, write, type Form } from './post.ts';
import { inReview, MAX_TRIES, saveTries, triesOf, updateRecord, type Review, type ReviewRecord } from './record.ts';

/** One of the loop, with MARK first: each of ALL its findings is there once, with its number and its marker. Those for the agent
 *  come first. TEXT: the review with this list of findings. */
function loopForm(round: Round, mark: string, all: number, text: (list: string) => string): Form<Judged> {
  const at = `round ${round.round}/${round.limit}`;
  const one = (f: Judged, place: string): string => byAi('review', `${findingMark(f.id, f.for)}\n**${f.id}** ${place}${f.body}`, at, f.severity);
  const order: readonly For[] = ['agent', 'human', 'nobody'];
  return {
    says: [at],
    comment: (f) => one(f, ''),
    body: (rest) => `${mark}\n${text([
      ...(rest.length < all ? ['Those on a line of the diff are comments there.'] : []),
      ...order.flatMap((who) => rest.filter((f) => f.for === who)).map((f) => one(f, placeOf(f))),
    ].join('\n\n'))}`,
  };
}

const resultText = { clean: 'looks good', changes: 'needs changes', human: 'for you to decide' } as const;
const NOT_REVIEWED = 'not reviewed by AI';
const WHY_NOT = {
  not_open: 'it is not open any more', new_commits: 'it has new commits since this review began', reviewed_elsewhere: 'another review of it was posted meanwhile',
} as const;
/** Looks again right before a session is paid for or something is posted: why nothing may be posted any more, or null. Then nothing is, and the record says so. */
export function overtaken(id: string, asked: Asked): keyof typeof WHY_NOT | null {
  const now = viewPr(asked.pr, ['state', 'headRefOid']);
  const talk = now && talkOn(asked.repo, asked.pr);
  if (!now || !talk) return die(`could not read PR #${asked.pr} again, so nothing was posted`);
  const why = now.state !== 'OPEN' ? 'not_open' : now.headRefOid !== asked.head ? 'new_commits' : reviewMarks(talk).length > asked.marks.length ? 'reviewed_elsewhere' : null;
  if (why) refuse(id, asked, why);
  return why;
}
export function refuse(id: string, asked: Asked, reason: keyof typeof WHY_NOT & ReviewRecord['reason']): void {
  updateRecord(id, (r) => (r.outcome === null ? { outcome: 'refused', reason } : {}));   // one that failed did so before
  log(`nothing was posted on PR #${asked.pr}: ${WHY_NOT[reason]}`);
}
/** Posts a review of the loop, and does what follows from its result. COST: of its session. The exit code. */
export function finishRound(r: Review, verdict: Verdict, asked: Asked, round: Round, cost: number): number {
  const { result, findings } = decide(verdict, round.round, round.limit, round.humans);
  updateRecord(r.id, { round: round.round, result });
  const words = verdict.verdict === 'cannot_judge' ? NOT_REVIEWED : resultText[result];
  const textWith = write(r, verdict, words, cost);
  if (overtaken(r.id, asked)) return 6;
  const mark = reviewMark({ round: round.round, head: r.headSha, result });
  const posted = mustBePosted(r, postToGitHub(r, findings, loopForm(round, mark, findings.length, textWith)));
  applyResult(asked, result, findings.filter((f) => f.for !== 'nobody').map((f) => openLine(f.id, placeOf(f) + f.body, f.severity)), words, posted.url);
  return 0;
}
/** After TRIES failed tries on a commit: the human reviews it without the AI, and the pull request says so. */
export function giveUp(id: string, asked: Asked, tries: number): void {
  if (overtaken(id, asked)) return;
  const mark = reviewMark({ round: (asked.marks.at(-1)?.round ?? 0) + 1, head: asked.head, result: 'human' });
  const file = inReview(id, 'post.json');
  writeJson(file, { commit_id: asked.head, event: 'COMMENT', comments: [], body: byAi('review', `${mark}\n**Not reviewed by AI**: ${tries} tries failed on commit \`${asked.head.slice(0, 12)}\`. `
    + `Why is in the log of review \`${id}\`, on the machine that runs the loop.\n\nIt is your turn: review it yourself, or put \`${LABEL.aiReview}\` back to have the AI try again.\n`) });
  const sent = ghJson<{ html_url?: string }>(['api', `repos/${asked.repo}/pulls/${asked.pr}/reviews`, '--method', 'POST', '--input', file], { stderr: 'show' });
  if (!sent) { log(`could not say on PR #${asked.pr} that no AI reviewed it: the next try says it`); return; }
  applyResult(asked, 'human', [], NOT_REVIEWED, sent.html_url || asked.url);
}
/** For a review that is posted already: what follows from it was stopped, or GitHub did not take it. */
export function applyPosted(asked: Asked, { round, result, at }: ReviewMark): void {
  const talk = talkOn(asked.repo, asked.pr) ?? die(`could not read what was said on PR #${asked.pr}`);
  const its = postedFindings(talk).filter((f) => f.at >= at && f.id.startsWith(`${round}.`) && f.for !== 'nobody');
  applyResult(asked, result, its.map((f) => openLine(f.id, (f.path ? `\`${f.path}:${f.line}\` ` : '') + withoutAiPrefix(f.text).replace(/^\*\*[\d.]+\*\* /, ''))));
}

// ---- what it leaves open -------------------------------------------------------------------------
/** One line of the list. The text is that of a model. The severity is not known of one that is read back from GitHub. */
const openLine = (id: string, text: string, severity = ''): string => `- **${id}** ${severity && `[${severity}] `}${inertLine(text, 500)}`;
/** Lists what the review leaves OPEN at the top of the description of the factory's own pull request, and puts factory:verified right.
 *  The list of the review before goes: a review names again what is still so. One that is not clean and names nothing did not judge.
 *  False when GitHub did not take the list. */
function showOpen(asked: Asked, result: Result, open: readonly string[]): boolean {
  if (asked.issue === null) return true;
  let shown = true;
  if (open.length || result === 'clean') {
    const now = viewPr(asked.pr, ['body']);
    const body = now && withAiOpen(now.body ?? '', open.length ? `${STILL_OPEN}\n\nThe AI review of commit \`${asked.head.slice(0, 12)}\` found this. Look at it before you merge. A new AI review replaces this list: put \`${LABEL.aiReview}\` on the pull request.\n\n${
      fitting(OPEN_ROOM, OPEN_MAX, 'the review')(open).text}` : '');
    const file = path.join(tempDir('factory-open'), 'body.md');
    if (body !== null) fs.writeFileSync(file, body);
    shown = body !== null && (body === now?.body || gh(['pr', 'edit', String(asked.pr), '--body-file', file], { stderr: 'drop' }) !== null);
    if (!shown) log('  (could not write what is still open into the PR description)');
  }
  refreshVerified(asked.pr, !shown && open.length ? '' : undefined);
  return shown;
}
/** Counts one more time that the list was not taken. False: that was the last try. */
function triesAgain({ pr, head, since }: Asked): boolean {
  const unlisted = (triesOf(pr, head, since).unlisted ?? 0) + 1;
  saveTries(pr, { head, since, failed: 0, verdict_id: null, unlisted });
  return unlisted < MAX_TRIES;
}
/** GitHub takes 65536 characters, and the lists of the run have their share. */
const OPEN_ROOM = 6000;
const OPEN_MAX = 12;

/** What follows from the RESULT of a review that is posted. OPEN: the lines of what it leaves open. The label comes last: who finds it
 *  finds all else done, and until then the next check does this again. When GitHub never takes the list, the human hears that. */
function applyResult(asked: Asked, result: Result, open: readonly string[], words: string = resultText[result], link = asked.url): void {
  const listed = showOpen(asked, result, open);
  if (!listed && triesAgain(asked)) {
    log(`${LABEL.aiReview} stays: the next check tries again to list what is still open, without another review`);
    return;
  }
  if (!listed) log(`what is still open is not in the PR description after ${MAX_TRIES} tries: it is the turn of the human`);
  // Only a pull request of the factory gets a round.
  const to = result === 'changes' && asked.issue !== null && listed ? LABEL.changes : LABEL.review;
  if (!setReviewState(asked, to)) {
    log(`${LABEL.aiReview} was not changed: changes are requested, somebody has changed the label meanwhile, or GitHub did not take it`);
    return;
  }
  log(`#${asked.on}: ${LABEL.aiReview} -> ${to}`);
  if (to !== LABEL.review) return;
  const about: About = asked.issue === null ? postedAbout(asked, words)
    : { issue: asked.issue, title: asked.title, state: 'turn', what: `the draft PR is ready, and the AI review is done (${words})${listed ? '' : ', but the list of what is still open could not be written into the PR description'}`,
      you: `${listed ? 'review it' : 'read the AI review on the PR'}, then merge, request changes, or close` };
  notify(asked.issue === null ? 'Factory: code review posted' : 'Factory: draft PR ready', `#${about.issue} ${asked.title} (${words})`, { link, about });
}
/** Moves the label on the issue first, then on the pull request, which shows the same; without an issue on the pull request alone.
 *  When only the pull request was labeled, the issue goes on from the review state that it had. Read again right before: a label that
 *  somebody has set meanwhile stays, on the issue or on the pull request, and so does a request for changes. False when nothing went
 *  to TO. */
function setReviewState({ issue, pr, on, state }: Asked, to: string): boolean {
  if (issue === null || state === null) return putOnPr(pr, to, LABEL.aiReview);
  if (on === pr && !hasLabel(viewPr(pr, ['labels']) ?? { labels: [] }, LABEL.aiReview)) return false;
  const now = viewIssue(issue, ['labels']);
  if (!now) return false;
  // A person's request for changes stays, whatever the review says: the round for it comes next.
  const asks = hasLabel(now, LABEL.changes);
  const theirs = asks ? null : newerOnPr(issue, state, pr);
  if (theirs === undefined) return false;   // the next check does this again
  const next = theirs ?? to;
  const moved = !asks && hasLabel(now, state) && (state === next || setLabel(issue, state, next));
  if (asks && state !== LABEL.changes && hasLabel(now, state)) unlabel(issue, state);
  const shown = moved ? next : asks ? LABEL.changes : REVIEW_STATES.find((l) => l !== state && hasLabel(now, l));
  if (shown) showOnPr(pr, shown);
  return (moved && next === to) || (asks && to === LABEL.changes);
}
