// Posting a review: one review of type COMMENT, with an inline comment for each finding on a line of
// the diff.
import fs from 'node:fs';
import { isFactoryAccount } from '../lib/accounts.ts';
import { byAi } from '../lib/ai-comment.ts';
import { parseJson, readJson, readText, utc, writeJson } from '../lib/files.ts';
import { gh, ghJson, hasLabel, setLabel, viewIssue, viewPr, type Login } from '../lib/github.ts';
import { die, log, say } from '../lib/io.ts';
import { LABEL, REVIEW_STATES } from '../lib/kit.ts';
import { notify } from '../lib/news.ts';
import type { About } from '../lib/news-text.ts';
import { run } from '../lib/proc.ts';
import { plural } from '../lib/text.ts';
import { talkOn } from '../steward/people.ts';
import { CHOSEN_MARK, decide, findingMark, reviewMark, reviewMarks, type Asked, type For, type Judged, type Result, type Round } from './ai.ts';
import type { Verdict } from './claude.ts';
import { countBySeverity, diffLines, hasFindings, normalize, placeOf, reviewText, type Finding } from './findings.ts';
import { discardReview, inReview, readRecord, updateRecord, type Review, type ReviewRecord } from './record.ts';

/** How a review is written on GitHub. BODY gets the findings that have no comment of their own on a line of the diff. SAYS: for the
 *  prefix of all that has none yet. */
interface Form<F extends Finding> { says: readonly string[]; body(rest: readonly F[]): string; comment(f: F): string }

/** One that a person asked for. BY: who chose the findings, when a person did. */
function chosenForm(r: Review, ...by: string[]): Form<Finding> {
  const marked = (text: string): string => `${CHOSEN_MARK}\n${text}`;
  return { says: by, body: () => marked(readText(inReview(r.id, 'review.md')) ?? ''), comment: (f) => marked(`**[${f.severity}]** ${f.body}`) };
}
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

/** Posts the review with its findings. Null when GitHub refused it. */
function postToGitHub<F extends Finding>(r: Review, findings: readonly F[], form: Form<F>): { url: string; inline: number } | null {
  const onDiff = diffLines(readText(inReview(r.id, 'pr.diff')) ?? '');
  const hasLine = (f: F): boolean => f.line > 0 && onDiff.has(`${f.path}\t${f.line}`);
  const file = inReview(r.id, 'post.json');
  const send = (inline: readonly F[], stderr: 'keep' | 'show'): ReturnType<typeof run> => {
    writeJson(file, {
      commit_id: r.headSha, event: 'COMMENT', body: byAi('review', form.body(findings.filter((f) => !inline.includes(f))), ...form.says),
      comments: inline.map((f) => ({ path: f.path, line: f.line, side: 'RIGHT', body: byAi('review', form.comment(f), ...form.says) })),
    });
    return run('gh', ['api', `repos/${r.repo}/pulls/${r.pr}/reviews`, '--method', 'POST', '--input', file], { stderr });
  };
  let inline = findings.filter(hasLine);
  let sent = send(inline, 'keep');
  if (sent.code !== 0) {
    log(`  posting with inline comments failed (${sent.stderr.slice(0, 200).trimEnd()}); posting the review without them`);
    inline = [];
    sent = send(inline, 'show');
    if (sent.code !== 0) return null;
  }
  fs.writeFileSync(inReview(r.id, 'posted.json'), sent.stdout);
  return { url: parseJson<{ html_url?: string }>(sent.stdout)?.html_url || r.url, inline: inline.length };
}

/** For the news. Its number is the pull request's: a review may have no issue. */
const postedAbout = (r: Pick<Review, 'title'> & { pr: string | number }, words: string): About =>
  ({ issue: Number(r.pr), title: r.title, state: 'turn', what: `code review posted (${words})`, you: 'read it on the PR' });

const verdictText = { looks_good: 'looks good', needs_changes: 'needs changes', cannot_judge: 'could not judge' } as const;
/** Keeps the text of a review and prints it. Gives the text with another list of findings. WORDS: its verdict. */
function write(r: Review, verdict: Verdict, words: string, cost: number): (list: string) => string {
  const textWith = (list?: string): string =>
    reviewText(r, verdict, { verdict: words[0]!.toUpperCase() + words.slice(1), cost, ...(list === undefined ? {} : { list }) });
  const text = textWith();
  fs.writeFileSync(inReview(r.id, 'review.md'), text);
  say(`\n${text}`);
  return textWith;
}
function mustBePosted(r: Review, posted: ReturnType<typeof postToGitHub>): NonNullable<typeof posted> {
  if (!posted) {
    updateRecord(r.id, { outcome: 'post_failed' });
    die(`could not post the review on PR #${r.pr}`);
  }
  updateRecord(r.id, { outcome: 'reviewed', posted: true, posted_url: posted.url, inline_comments: posted.inline });
  log(`posted: ${posted.url}`);
  return posted;
}
/** The review of a session that this command started, which only comments: printed, and posted with POST. */
export function finishReview(r: Review, verdict: Verdict, post: boolean): void {
  const words = verdictText[verdict.verdict];
  write(r, verdict, words, readRecord(r.id)?.claude.cost_usd ?? 0);
  if (!post) {
    updateRecord(r.id, { outcome: 'reviewed', posted: false });
    log('not posted (add --post to post it on the PR)');
    return;
  }
  const posted = mustBePosted(r, postToGitHub(r, verdict.findings, chosenForm(r)));
  notify('Factory: code review posted', `#${r.pr} ${r.title} (${words})`, { link: posted.url, about: postedAbout(r, words) });
}

// ---- a review of the loop ------------------------------------------------------------------------
const resultText = { clean: 'looks good', changes: 'needs changes', human: 'for you to decide' } as const;
const NOT_REVIEWED = 'not reviewed by AI';
const WHY_NOT = {
  not_open: 'it is not open any more', new_commits: 'it has new commits since this review began', reviewed_elsewhere: 'another review of it was posted meanwhile',
} as const;
/** Looks again right before something is posted: why nothing may be posted any more, or null. Then nothing is, and the record says so. */
function overtaken(id: string, asked: Asked): keyof typeof WHY_NOT | null {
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
  applyResult(asked, result, words, posted.url);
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
  applyResult(asked, 'human', NOT_REVIEWED, sent.html_url || asked.url);
}

/** What follows from the RESULT of a review that is posted. The label comes last: who finds it finds all else done, and until then the
 *  next check does this again. */
export function applyResult(asked: Asked, result: Result, words: string = resultText[result], link = asked.url): void {
  // Only a pull request of the factory gets a round.
  const to = result === 'changes' && asked.issue !== null ? LABEL.changes : LABEL.review;
  // With the label on the pull request only, its issue is not in this state.
  if (!setReviewState(asked.on === asked.pr ? null : asked.issue, asked.pr, LABEL.aiReview, to)) {
    log(`${LABEL.aiReview} was not changed: somebody has changed the label meanwhile, or GitHub did not take it`);
    return;
  }
  log(`#${asked.on}: ${LABEL.aiReview} -> ${to}`);
  if (to !== LABEL.review) return;
  const about: About = asked.issue === null ? postedAbout(asked, words)
    : { issue: asked.issue, title: asked.title, state: 'turn', what: `the draft PR is ready, and the AI review is done (${words})`, you: 'review it, then merge, request changes, or close' };
  notify(asked.issue === null ? 'Factory: code review posted' : 'Factory: draft PR ready', `#${about.issue} ${asked.title} (${words})`, { link, about });
}
/** Moves the label on the issue first, then on the pull request, which shows the same; without an issue on the pull request alone.
 *  Read again right before: a label that somebody has set meanwhile stays. False when FROM did not go to TO. */
export function setReviewState(issue: number | null, pr: number, from: string, to: string): boolean {
  if (issue === null) return showOnPr(pr, to, from);
  const now = viewIssue(issue, ['labels']);
  const moved = now !== null && hasLabel(now, from) && setLabel(issue, from, to);
  const state = moved ? to : now && REVIEW_STATES.find((l) => l !== from && hasLabel(now, l));
  if (state && !showOnPr(pr, state)) log(`  (could not put ${state} on PR #${pr})`);
  return moved;
}
/** The review state STATE, and no other, on a pull request. ONLY_FROM: only when it has that one. */
function showOnPr(pr: number, state: string, onlyFrom = ''): boolean {
  const now = viewPr(pr, ['labels']);
  if (!now || (onlyFrom && !hasLabel(now, onlyFrom))) return false;
  const others = REVIEW_STATES.filter((l) => l !== state && hasLabel(now, l));
  return gh(['pr', 'edit', String(pr), ...others.flatMap((l) => ['--remove-label', l]), '--add-label', state], { stderr: 'drop' }) !== null;
}

// ---- what the human chose ------------------------------------------------------------------------
/** Posts what the human chose in the session (chosen.json). The exit code. */
export function postChosen(r: Review, requestChanges: boolean): number {
  const chosen = inReview(r.id, 'chosen.json');
  const raw = readJson(chosen);
  if (!hasFindings(raw)) die(`write what the human chose to ${chosen} first: {"summary": "...", "findings": [{severity, path, line, body, found_by, known}]}`);
  const choice = normalize(raw);
  const { findings } = choice;
  if (!findings.length) {
    log(`nothing was chosen, so there is nothing to post: discard the review instead (factory code-review --discard ${r.id})`);
    return 1;
  }
  const now = viewPr(r.pr, ['headRefOid', 'state']) ?? die(`could not read PR #${r.pr}`);
  const refuse = (why: string): number => { discardReview(r.id); log(why); return 6; };
  if (now.state !== 'OPEN') return refuse(`PR #${r.pr} is not open any more (${now.state}): nothing was posted, and the review is discarded`);
  if (now.headRefOid !== r.headSha) {
    return refuse(`the pull request has new commits since this review was prepared (${r.headSha.slice(0, 12)} then, ${now.headRefOid.slice(0, 12)} now): nothing was posted, and the review is discarded. Review it again: /factory:code-review ${r.pr}`);
  }
  writeJson(inReview(r.id, 'verdict.json'), choice);
  const login = ghJson<Login>(['api', 'user'])?.login;
  const chosenBy = `chosen by ${login ? `@${login}` : 'the human'}`;
  const by = readRecord(r.id)?.reviewers?.codex.status === 'reviewed' ? 'Claude and Codex' : 'Claude';
  fs.writeFileSync(inReview(r.id, 'review.md'), reviewText(r, choice, {
    verdict: findings.some((f) => f.severity !== 'minor') ? 'Needs changes' : '',
    lead: `${plural(findings.length, 'finding')}, ${chosenBy} from a review by ${by}.`,
  }));
  const posted = postToGitHub(r, findings, chosenForm(r, chosenBy)) ?? die(`could not post the review on PR #${r.pr}: it still waits, so try again`);
  updateRecord(r.id, {
    outcome: 'reviewed', posted: true, posted_url: posted.url, inline_comments: posted.inline, finished_at: utc(),
    label: requestChanges ? askForChanges(r.specIssue, login ?? '') : null, chosen: countBySeverity(findings),
    new_findings: countBySeverity(findings.filter((f) => !f.known)),
  });
  discardReview(r.id);   // its worktree and its hold; the outcome stays
  const words = plural(findings.length, 'finding');
  notify('Factory: code review posted', `#${r.pr} ${r.title} (${words})`, { link: posted.url, about: postedAbout(r, words) });
  log(`posted: ${posted.url}`);
  say(`POSTED: ${posted.url}`);
  return 0;
}
/** Hands the factory issue back to the factory, when it waits for the human's review. */
function askForChanges(issue: string, login: string): 'changes-requested' | 'unchanged' {
  if (isFactoryAccount(login)) {
    log(`the label was left as it is: gh is signed in as the factory's own account, and only a person can ask for changes. Put ${LABEL.changes} on the issue yourself`);
    return 'unchanged';
  }
  const i = issue ? viewIssue(issue, ['labels']) : null;
  if (i && hasLabel(i, LABEL.review) && setLabel(issue, LABEL.review, LABEL.changes)) {
    log(`issue #${issue}: ${LABEL.review} -> ${LABEL.changes}`);
    return 'changes-requested';
  }
  log(`the label was left as it is: this pull request closes no factory issue in ${LABEL.review}`);
  return 'unchanged';
}
