// Posting a review: one review of type COMMENT, with an inline comment for each finding on a line of
// the diff.
import fs from 'node:fs';
import { isFactoryAccount } from '../lib/accounts.ts';
import { byAi } from '../lib/ai-comment.ts';
import { parseJson, readJson, readText, utc, writeJson } from '../lib/files.ts';
import { ghJson, hasLabel, issueOfPr, setLabel, viewIssue, viewPr, type Login } from '../lib/github.ts';
import { die, log, say } from '../lib/io.ts';
import { LABEL } from '../lib/kit.ts';
import { notify } from '../lib/news.ts';
import type { About } from '../lib/news-text.ts';
import { run } from '../lib/proc.ts';
import { plural } from '../lib/text.ts';
import { CHOSEN_MARK } from './ai.ts';
import type { Verdict } from './claude.ts';
import { countBySeverity, diffLines, hasFindings, normalize, reviewText, type Finding } from './findings.ts';
import { discardReview, inReview, readRecord, updateRecord, type Review } from './record.ts';

/** How a review is written on GitHub. BODY gets the findings that have no comment of their own on a line of the diff. SAYS: for the
 *  prefix of all that has none yet. */
export interface Form<F extends Finding> { says: readonly string[]; body(rest: readonly F[]): string; comment(f: F): string }

/** One that a person asked for. BY: who chose the findings, when a person did. */
function chosenForm(r: Review, ...by: string[]): Form<Finding> {
  const marked = (text: string): string => `${CHOSEN_MARK}\n${text}`;
  return { says: by, body: () => marked(readText(inReview(r.id, 'review.md')) ?? ''), comment: (f) => marked(`**[${f.severity}]** ${f.body}`) };
}
/** Posts the review with its findings. Null when GitHub refused it. */
export function postToGitHub<F extends Finding>(r: Review, findings: readonly F[], form: Form<F>): { url: string; inline: number } | null {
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
export const postedAbout = (r: Pick<Review, 'title'> & { pr: string | number }, words: string): About =>
  ({ issue: Number(r.pr), title: r.title, state: 'turn', what: `code review posted (${words})`, you: 'read it on the PR' });

const verdictText = { looks_good: 'looks good', needs_changes: 'needs changes', cannot_judge: 'could not judge' } as const;
/** Keeps the text of a review and prints it. Gives the text with another list of findings. WORDS: its verdict. */
export function write(r: Review, verdict: Verdict, words: string, cost: number): (list: string) => string {
  const textWith = (list?: string): string =>
    reviewText(r, verdict, { verdict: words[0]!.toUpperCase() + words.slice(1), cost, ...(list === undefined ? {} : { list }) });
  const text = textWith();
  fs.writeFileSync(inReview(r.id, 'review.md'), text);
  say(`\n${text}`);
  return textWith;
}
export function mustBePosted(r: Review, posted: ReturnType<typeof postToGitHub>): NonNullable<typeof posted> {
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
  const now = viewPr(r.pr, ['headRefOid', 'state', 'headRefName', 'isCrossRepository']) ?? die(`could not read PR #${r.pr}`);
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
    label: requestChanges ? askForChanges(issueOfPr(now), login ?? '') : null, chosen: countBySeverity(findings),
    new_findings: countBySeverity(findings.filter((f) => !f.known)),
  });
  discardReview(r.id);   // its worktree and its hold; the outcome stays
  const words = plural(findings.length, 'finding');
  notify('Factory: code review posted', `#${r.pr} ${r.title} (${words})`, { link: posted.url, about: postedAbout(r, words) });
  log(`posted: ${posted.url}`);
  say(`POSTED: ${posted.url}`);
  return 0;
}
/** Hands the ISSUE that the factory opened the pull request for back to the factory, when it waits for the human's review. */
function askForChanges(issue: number | null, login: string): 'changes-requested' | 'unchanged' {
  if (isFactoryAccount(login)) {
    log(`the label was left as it is: gh is signed in as the factory's own account, and only a person can ask for changes. Put ${LABEL.changes} on the issue yourself`);
    return 'unchanged';
  }
  const i = issue === null ? null : viewIssue(issue, ['labels']);
  if (issue !== null && i && hasLabel(i, LABEL.review) && setLabel(issue, LABEL.review, LABEL.changes)) {
    log(`issue #${issue}: ${LABEL.review} -> ${LABEL.changes}`);
    return 'changes-requested';
  }
  log(`the label was left as it is: the factory did not open this pull request for an issue in ${LABEL.review}`);
  return 'unchanged';
}
