// Posting a review: one review of type COMMENT, with an inline comment for each finding on a line of
// the diff.
import fs from 'node:fs';
import { isFactoryAccount } from '../lib/accounts.ts';
import { byAi } from '../lib/ai-comment.ts';
import { parseJson, readJson, readText, utc, writeJson } from '../lib/files.ts';
import { gh, ghJson, hasLabel, setLabel, viewIssue, viewPr, type Login, type Named } from '../lib/github.ts';
import { die, log, say } from '../lib/io.ts';
import { LABEL } from '../lib/kit.ts';
import { notify } from '../lib/news.ts';
import type { About } from '../lib/news-text.ts';
import { run } from '../lib/proc.ts';
import { plural } from '../lib/text.ts';
import type { Verdict } from './claude.ts';
import { countBySeverity, diffLines, hasFindings, normalize, reviewText, type Finding } from './findings.ts';
import { discardReview, inReview, readRecord, updateRecord, type Review } from './record.ts';

/** Posts review.md with the findings, and takes the label off the pull request that asked for the
 *  review. CHOSEN: by whom, when a person chose them. Null when GitHub refused it. */
function postToGitHub(r: Review, findings: readonly Finding[], ...chosen: string[]): { url: string; inline: number } | null {
  const onDiff = diffLines(readText(inReview(r.id, 'pr.diff')) ?? '');
  const post = {
    commit_id: r.headSha, event: 'COMMENT', body: byAi('review', readText(inReview(r.id, 'review.md')) ?? '', ...chosen),
    comments: findings.filter((f) => f.line > 0 && onDiff.has(`${f.path}\t${f.line}`))
      .map((f) => ({ path: f.path, line: f.line, side: 'RIGHT', body: byAi('review', `**[${f.severity}]** ${f.body}`, ...chosen) })),
  };
  const file = inReview(r.id, 'post.json');
  const send = (stderr: 'keep' | 'show'): ReturnType<typeof run> => {
    writeJson(file, post);
    return run('gh', ['api', `repos/${r.repo}/pulls/${r.pr}/reviews`, '--method', 'POST', '--input', file], { stderr });
  };
  let sent = send('keep');
  if (sent.code !== 0) {
    log(`  posting with inline comments failed (${sent.stderr.slice(0, 200).trimEnd()}); posting the review without them`);
    post.comments = [];
    sent = send('show');
    if (sent.code !== 0) return null;
  }
  fs.writeFileSync(inReview(r.id, 'posted.json'), sent.stdout);
  const pr = readJson<{ labels: Named[] }>(inReview(r.id, 'pr.json'));
  if (pr && hasLabel(pr, LABEL.aiReview) && gh(['pr', 'edit', r.pr, '--remove-label', LABEL.aiReview], { stderr: 'drop' }) === null) {
    log(`  (could not remove ${LABEL.aiReview})`);
  }
  return { url: parseJson<{ html_url?: string }>(sent.stdout)?.html_url || r.url, inline: post.comments.length };
}

/** For the news. Its number is the pull request's: a review may have no issue. */
const postedAbout = (r: Review, words: string): About =>
  ({ issue: Number(r.pr), title: r.title, state: 'turn', what: `code review posted (${words})`, you: 'read it on the PR' });

const verdictText = { looks_good: 'looks good', needs_changes: 'needs changes', cannot_judge: 'could not judge' } as const;
/** The review of a session that this command started: printed, and posted with POST. */
export function finishReview(r: Review, verdict: Verdict, post: boolean): void {
  const words = verdictText[verdict.verdict];
  const text = reviewText(r, verdict, { verdict: words[0]!.toUpperCase() + words.slice(1), cost: readRecord(r.id)?.claude.cost_usd ?? 0 });
  fs.writeFileSync(inReview(r.id, 'review.md'), text);
  say(`\n${text}`);
  if (!post) {
    updateRecord(r.id, { outcome: 'reviewed', posted: false });
    log('not posted (add --post to post it on the PR)');
    return;
  }
  const posted = postToGitHub(r, verdict.findings);
  if (!posted) {
    updateRecord(r.id, { outcome: 'post_failed' });
    die(`could not post the review on PR #${r.pr}`);
  }
  updateRecord(r.id, { outcome: 'reviewed', posted: true, posted_url: posted.url, inline_comments: posted.inline });
  notify('Factory: code review posted', `#${r.pr} ${r.title} (${words})`, { link: posted.url, about: postedAbout(r, words) });
  log(`posted: ${posted.url}`);
}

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
  const posted = postToGitHub(r, findings, chosenBy) ?? die(`could not post the review on PR #${r.pr}: it still waits, so try again`);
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
