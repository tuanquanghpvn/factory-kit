// Runs that ended while GitHub did not take their last label or comment (run/labels.ts): the loop finishes that at its
// next check, or the next command that starts work does. Only while the run is the last that claimed the issue.
import fs from 'node:fs';
import path from 'node:path';
import type { Owed } from '../batch/state.ts';
import { knowAccounts } from '../lib/accounts.ts';
import { byAi } from '../lib/ai-comment.ts';
import { stillRuns } from '../lib/alive.ts';
import { notApproved } from '../lib/approval.ts';
import { readJson, readText, tempDir, writeJson } from '../lib/files.ts';
import { commentOn, gh, repoName, viewIssue } from '../lib/github.ts';
import { log } from '../lib/io.ts';
import { branchOf, KINDS } from '../lib/kinds.ts';
import { fcmd, kit, LABEL, labelNow, PARK_MARK } from '../lib/kit.ts';
import { notify } from '../lib/news.ts';
import { stoppedAbout, stoppedWhat, stoppedYou } from '../lib/news-text.ts';
import { dropEditedComments, issueAnswers } from '../lib/parked.ts';
import { git } from '../lib/proc.ts';
import type { RunJson } from '../lib/run-json.ts';
import { change, claimedOnce, standing } from '../run/labels.ts';
import { claimSubject } from '../run/worktree.ts';
import { reviewingNow, talkOn, withdrawnMark } from '../steward/people.ts';
import { lookAfter, records, still, type Left } from './records.ts';

type Owing = Left & { owed: Owed };
const owing = (): Owing[] => records().flatMap((l) => (l.a.owed && !stillRuns(l.a.pid, l.a.who) ? [{ ...l, owed: named(l.a.owed) }] : []));
/** An older version can have written it, with the names of then. */
const named = (o: Owed): Owed => ({ ...o, remove: o.remove.map(labelNow), add: o.add && labelNow(o.add) });
const runOf = ({ a }: Left): RunJson | null => readJson<RunJson>(path.join(a.run_dir ?? '', 'run.json'));

/** What GitHub still has to take, for the status. label: the one to come, null when only another goes or a comment is missing. */
export interface Unfinished { issue: number; title: string; label: string | null; since: string; run_id: string }
export const unfinished = (): Unfinished[] => owing().map((o) => ({ issue: o.n, title: runOf(o)?.title ?? '', label: o.owed.add, since: o.owed.since, run_id: o.a.run_id }));
export const UNFINISHED = 'Ended, and GitHub does not show it yet';
export const unfinishedLine = (u: Unfinished): string =>
  `#${u.issue}  ${u.title}  its run has ended, and GitHub did not take ${u.label ?? 'its last change'} (since ${u.since}). The loop tries again at each check, and so does ${fcmd('run')}`;

export function settleOwed(): void {
  for (const o of owing()) lookAfter(o, () => settle(o));
}
/** False: GitHub could not be asked or told, or nothing proves whose issue it is. */
function settle(o: Owing): boolean {
  const { n, a, owed } = o;
  let s = standing(n, a, owed);
  if (s === 'unproven' || s === 'unclaimed') {
    const mine = claimedByBranch(o);
    if (mine === null || (!mine && s === 'unproven')) return false;
    // As before the claim: it starts again by itself.
    if (!mine) return true;
    s = 'ours';
  }
  if (s === 'unknown') return false;
  if (s === 'other' || s === 'moved' || s === 'closed') {
    log(`#${n}: ${s === 'other' ? 'another run has claimed it' : s === 'moved' ? 'somebody has changed its labels' : 'it was closed'} since its run ${a.run_id} ended: left as it is`);
    return true;
  }
  let { add } = owed;
  let comment = owed.comment;
  // The ready label would approve what was edited since.
  const unseen = s === 'ours' && add === LABEL.ready ? notApproved(n) : null;
  if (unseen) {
    add = LABEL.needsInfo;
    comment = path.join(tempDir('factory-owed'), 'comment.md');
    fs.writeFileSync(comment, byAi('question', `${PARK_MARK}\n**Factory handed this issue back to you.** Its run stopped at a usage limit, and the issue is not back in the queue. ${unseen}\n\n<sub>run ${a.run_id}</sub>\n`));
  }
  // As the run does it: a hand-back sets its label first (parkClaimed). Any other label comes last, since who finds it
  // goes on with what the comment says.
  const first = add === LABEL.needsInfo;
  const told = (): boolean => {
    // After your answer the question would stand there as a new one, without any.
    const answered = comment === owed.comment && (readText(comment) ?? '').includes(PARK_MARK) && answeredSince(n, owed.since);
    return answered !== null && (answered || said(n, comment));
  };
  if (!first && !told()) return false;
  if (s === 'ours') {
    if ((add === LABEL.review || add === LABEL.aiReview) && !keepWords(o, add)) return false;
    const wanted = { ...owed, add };
    if (!change(n, wanted, s)) {
      // The next check has to know what this one did.
      if (still(o)) writeJson(o.file, { ...a, owed: { ...wanted, add: owed.add } });
      return false;
    }
  }
  if (first && !told()) return false;
  const run = runOf(o);
  if (run && add === LABEL.needsInfo) writeJson(path.join(a.run_dir, 'run.json'), { ...run, back_to_human: true });
  log(`#${n}: ${add ? `-> ${add}` : 'finished'}, which GitHub had not taken from its run ${a.run_id}`);
  // UNSEEN: the run stopped at a usage limit, but the edit is why it comes back. Whether an agent asked something is not known here.
  const why = stoppedWhat(unseen ? 'not_approved' : run?.reason_category ?? '', false);
  const about = run?.title && add === LABEL.needsInfo ? stoppedAbout({ issue: n, title: run.title }, why, stoppedYou(false)) : undefined;
  notify(add === LABEL.needsInfo ? `Factory: #${n} needs you` : `Factory: #${n} has its label now`, [run?.title, add].filter(Boolean).join(': '),
    { link: run?.pr_url || undefined, about });
  return true;
}

/** The branch on origin names the run that made it, and the issue was claimed once at most since that began. Null when
 *  that cannot be read. */
function claimedByBranch({ n, a }: Left): boolean | null {
  const heads = git(['ls-remote', '--heads', 'origin', ...KINDS.map((kind) => `refs/heads/${branchOf(kind, n)}`)], kit.repo);
  const once = claimedOnce(n, a.started_at);
  if (heads === null || once === null) return null;
  return once && heads.split('\n').filter(Boolean).some((line) => {
    const tip = line.split('\t')[0]!;
    return (git(['log', '--format=%s', '--max-count=200', tip], kit.repo) ?? '').split('\n').includes(claimSubject(n, a.run_id));
  });
}
/** Someone who decides has written on the issue since. Null when GitHub does not say. */
function answeredSince(n: number, since: string): boolean | null {
  knowAccounts();
  const issue = viewIssue(n, ['comments']);
  if (!issue || dropEditedComments(issue) === null) return null;
  return issueAnswers(issue, '', since).some((s) => s.kind === 'answer');
}
/** The comment in FILE is on the issue, now or already. */
function said(n: number, file: string): boolean {
  const text = file ? readText(file) : null;
  if (text === null) return true;
  const comments = viewIssue(n, ['comments'])?.comments;
  if (!comments) return false;
  return comments.some((c) => (c.body ?? '').trim() === text.trim()) || commentOn(n, file);
}
/** What people wrote on the pull request before the label came is still to be dealt with (openSince in steward/people.ts). */
function keepWords(o: Owing, label: string): boolean {
  const pr = runOf(o)?.pr_url;
  const number = Number(/\/pull\/([0-9]+)/.exec(pr ?? '')?.[1] ?? 0);
  if (!number || runOf(o)?.review) return true;   // a review round has said up to where it read
  const talk = talkOn(repoName(), number);
  if (!talk) return false;
  const mark = withdrawnMark(o.owed.since);
  if (!reviewingNow(talk, o.owed.since) || talk.comments.some((c) => (c.body ?? '').startsWith(mark))) return true;
  const file = path.join(tempDir('factory-owed'), 'words.md');
  fs.writeFileSync(file, byAi('note', `${mark}\nThe label \`${label}\` came late, as GitHub had not taken it when the run ended. What you wrote here meanwhile still counts for the next round.\n`));
  return gh(['pr', 'comment', String(number), '--body-file', file]) !== null;
}
