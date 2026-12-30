// factory-code-review - an independent review of any pull request, as comments.
//
//   factory-code-review N            review PR N and print the review (nothing is posted)
//   factory-code-review N --post     review PR N and post it on the PR; with the label
//                                    factory:ai-review on it or on its factory issue, as a
//                                    round of the loop's review
//   factory-code-review N --post --when-asked
//                                    the same, and nothing when no such label asks for it (any
//                                    more): the watch starts it so
//   factory-code-review --pending    open PRs with factory:ai-review on them or on their factory
//                                    issue, put on by someone in ALLOWED_AUTHORS, or by the
//                                    factory on its own; one number per line (for the watch)
//
// For /factory:code-review, where a Claude session reviews with the human and they choose
// what is posted (a review that is prepared holds its PR and its worktree for two hours):
//   factory-code-review N --prepare            fetch PR N, its spec and comments, run its gates
//                                              when it may run; the last line is JSON
//   factory-code-review --codex ID             Codex reads it too (CODE_REVIEW_CODEX=true);
//                                              last line "CODEX: status=reviewed|off|failed ..."
//   factory-code-review --post-review ID [--changes-requested]
//                                              post the findings in the review's chosen.json;
//                                              with the flag, the issue of a factory PR goes
//                                              from factory:human-review to changes-requested
//   factory-code-review --discard ID           end it without posting
//
// A fresh Claude session reviews the PR, with Claude Code's code-review skill at the level
// AI_REVIEW_LEVEL where the PR's code may run: against the approved spec when the PR closes a factory issue, else against the PR
// description, with superpowers' code-reviewer checklist when superpowers is installed.

// Whose code runs: only a PR written by someone in ALLOWED_AUTHORS, or opened by the factory's
// own account (FACTORY_ACCOUNT), from a branch of this repository (not a fork), is checked out in a worktree where its dependencies are
// installed and the gates run (CODE_REVIEW_RUN_CODE=allowed, the default). Any other PR
// is reviewed read-only: its files are copied into a folder that is not a repository, and
// the reviewer has no shell at all. CODE_REVIEW_RUN_CODE=never makes every review read-only.
//
// Posting: one review of type COMMENT, with an inline comment per finding where the line
// is part of the diff. The factory never approves, requests changes or merges. Text is
// scrubbed for secrets. A review of the loop says its round and its result, gives each finding a
// number, and ends with a label: factory:changes-requested when the factory has something to fix on its own
// PR, else factory:human-review. A label that somebody set meanwhile stays, and
// so does factory:changes-requested on the issue. No other review changes one.
// It posts nothing when the PR was closed or got new commits or another review meanwhile. After three
// failed tries on a commit it says so on the PR, and it is the human's turn. A verdict that GitHub
// did not take is kept, and posted by the next try.
//
// Exit codes: 0 reviewed, 1 error, 6 cannot review (PR not open, already in review, not asked for any more, new
//             commits since it was prepared), 7 Claude usage limit reached (the label stays;
//             the watch retries later). --codex: 3 Codex failed, 4 Codex is off.

import { askedOn, postedSince, readAsked, readRound, type Asked } from '../code-review/ai.ts';
import { askClaude, type Verdict } from '../code-review/claude.ts';
import { codexReview } from '../code-review/codex.ts';
import { countBySeverity } from '../code-review/findings.ts';
import { applyPosted, finishRound, giveUp, overtaken, refuse } from '../code-review/finish-round.ts';
import { finishReview, postChosen } from '../code-review/post.ts';
import { prepare } from '../code-review/prepare.ts';
import { createRecord, discardReview, dropHold, dropTries, inReview, loadPrepared, MAX_TRIES, readRecord, reviewDir, savePrepared, saveTries, takeHold, triesOf, updateRecord, type Review, type Tries } from '../code-review/record.ts';
import { makeWorkplace, readSubject } from '../code-review/subject.ts';
import { allowed, knowAccounts, writesForFactory } from '../lib/accounts.ts';
import { loadConfig } from '../lib/config.ts';
import { onEnd, parseJson, readJson, utc } from '../lib/files.ts';
import { ghMust, hasLabel, issueOfPr, issuesWithLabel, lastLabeled, viewIssue, type PullRequest } from '../lib/github.ts';
import { die, err, exit, log, out, say, teeTo, usage } from '../lib/io.ts';
import { ensureDataDirs, enterRepo, LABEL, requireSetup } from '../lib/kit.ts';
import { leaveClaudeSession, requireCommands, sleep } from '../lib/proc.ts';
import { cleanUpWhenStopped } from '../lib/stop.ts';
import { retryUnit } from '../run/labels.ts';

type Step = 'codex' | 'post-review' | 'discard';
interface Options { pr: string; post: boolean; whenAsked: boolean; pending: boolean; preparing: boolean; changes: boolean; step: { name: Step; id: string } | null }

export default async function codeReview(args: string[]): Promise<number> {
  const o = parse(args);
  if (!o) { out(usage(import.meta.filename)); return 0; }
  loadConfig();
  requireCommands('git', 'gh');
  leaveClaudeSession();
  enterRepo();
  requireSetup();
  ensureDataDirs();
  knowAccounts();
  cleanUpWhenStopped();
  if (o.pending) return listPending();
  if (o.step) return continueReview(o.step.name, o.step.id, o.changes);
  if (!o.pr) { err(usage(import.meta.filename)); die('say which pull request: factory code-review N'); }
  return review(o.pr, o);
}

/** Null: --help. */
function parse(args: string[]): Options | null {
  const o: Options = { pr: '', post: false, whenAsked: false, pending: false, preparing: false, changes: false, step: null };
  // One step in a command. /factory:code-review may run some steps without asking the human
  // (prepare, Codex, discard) and never the post: a command must not be able to carry both.
  const oneStep = (): void => {
    if (o.preparing || o.step) die('one of --prepare, --codex, --post-review and --discard in a command');
  };
  for (let a = args.shift(); a !== undefined; a = args.shift()) {
    switch (a) {
      case '--post': o.post = true; break;
      case '--when-asked': o.whenAsked = true; break;
      case '--pending': o.pending = true; break;
      case '--prepare': oneStep(); o.preparing = true; break;
      case '--codex': case '--post-review': case '--discard':
        oneStep();
        o.step = { name: a === '--codex' ? 'codex' : a === '--discard' ? 'discard' : 'post-review', id: args.shift() || die(`${a} needs a review id`) };
        break;
      case '--changes-requested': o.changes = true; break;
      case '-h': case '--help': return null;
      default:
        if (!/^#?[0-9]+$/.test(a)) die(`unknown argument: ${a} (see --help)`);
        o.pr = a.replace('#', '');
    }
  }
  const step = o.preparing ? 'prepare' : o.step?.name;
  if (o.changes && step !== 'post-review') die('--changes-requested goes with --post-review only');
  if (step && (o.post || o.pending)) die(`--post and --pending do not go with --${step}`);
  if (o.whenAsked && !o.post) die('--when-asked goes with --post only');
  if (o.step && o.pr) die(`--${step} takes a review id, not a pull request number`);
  return o;
}

/** Open ones with the label, or whose factory issue has it. */
function listPending(): number {
  type Listed = Pick<PullRequest, 'number' | 'labels' | 'headRefName' | 'isCrossRepository'>;
  // gh gives the newest first, and as many as it is told to.
  const list = (...which: string[]): Listed[] => parseJson<Listed[]>(
    ghMust(['pr', 'list', '--state', 'open', ...which, '--limit', '1000', '--json', 'number,labels,headRefName,isCrossRepository'])) ?? [];
  const asked = new Map((issuesWithLabel(LABEL.aiReview, ['labels']) ?? exit(1)).map((i) => [i.number, i]));
  const found = [...list('--label', LABEL.aiReview), ...(asked.size ? list().filter((p) => asked.has(issueOfPr(p) ?? 0)) : [])];
  const prs = [...new Map(found.map((p) => [p.number, p])).values()].sort((a, b) => a.number - b.number);
  for (const pr of prs) {
    const n = issueOfPr(pr);
    const issue = n === null ? null : asked.get(n) ?? (hasLabel(pr, LABEL.aiReview) ? viewIssue(n, ['number', 'labels']) : null);
    const on = askedOn(pr, issue);
    const by = on === null ? '' : lastLabeled(on, LABEL.aiReview)?.by ?? '';
    // The factory asks for a review of its own pull requests only.
    if (allowed(by) || (n !== null && writesForFactory(by))) say(String(pr.number));
  }
  return 0;
}

/** Codex, post or discard, for a review that was prepared before. */
async function continueReview(step: Step, id: string, changes: boolean): Promise<number> {
  if (/[^A-Za-z0-9-]/.test(id)) die(`not a review id: ${id}`);
  const record = readRecord(id) ?? die(`no review ${id}`);
  if (step === 'discard') {
    discardReview(id);
    log(`review ${id}: ${readRecord(id)?.outcome}`);
    return 0;
  }
  if (record.outcome !== 'prepared') die(`review ${id} is ${record.outcome}: prepare it again (factory code-review N --prepare)`);
  const prepared = loadPrepared(id) ?? die(`${inReview(id, 'prepared.env')} is not readable: prepare it again (factory code-review N --prepare)`);
  return step === 'codex' ? codexReview(prepared) : postChosen(prepared, changes);
}

async function review(pr: string, { preparing, post, whenAsked }: Options): Promise<number> {
  const id = createRecord(pr);
  teeTo(inReview(id, 'review.log'));
  log(`code review ${id} of PR #${pr} | data: ${reviewDir(id)}`);
  const refused = takeHold(pr, preparing);
  if (refused) {
    log(refused);
    updateRecord(id, { outcome: 'refused', reason: 'in_review' });
    return 6;
  }
  const place = { worktree: '' };
  let keep = false;   // a prepared review keeps its worktree and its hold
  onEnd(() => {
    if (keep) return;
    dropHold(pr, place.worktree);
    updateRecord(id, { finished_at: utc() });
  });

  const asked = post ? readAsked(pr) : null;
  if (asked) return reviewForLoop(id, asked, place, whenAsked);
  if (whenAsked) {
    updateRecord(id, { outcome: 'refused', reason: 'not_asked' });
    log(`nothing asks for a review of PR #${pr} any more: nothing was read or posted`);
    return 6;
  }
  const subject = readSubject(id, pr);
  place.worktree = subject.worktree;
  const workplace = await makeWorkplace(subject);
  if (preparing) {
    prepare(subject, workplace);
    keep = true;
    return 0;
  }
  finishReview(workplace, await askClaude(subject, workplace, null), post);
  return 0;
}

interface Place { worktree: string }
/** A review that the label asks for. */
async function reviewForLoop(id: string, asked: Asked, place: Place, byLoop: boolean): Promise<number> {
  const done = postedSince(asked);
  if (done) {
    log(`round ${done.round} of the AI review is posted already: only its result is applied`);
    updateRecord(id, { outcome: 'reviewed', posted: false, round: done.round, result: done.result });
    applyPosted(asked, done);
    return 0;
  }
  const tries = triesOf(asked.pr, asked.head, asked.since);
  // The last one was killed, or GitHub did not take that the AI gave up.
  if (tries.failed >= MAX_TRIES) { giveUp(id, asked, tries.failed); return 1; }
  tries.failed++;
  saveTries(asked.pr, tries);
  try {
    return await tryForLoop(id, asked, tries, place, byLoop);
  } finally {
    const outcome = readRecord(id)?.outcome;
    if (outcome === 'reviewed') { if (!triesOf(asked.pr, asked.head, asked.since).unlisted) dropTries(asked.pr); }
    else if (outcome === 'refused' || outcome === 'usage_limit') saveTries(asked.pr, { ...tries, failed: tries.failed - 1 });
    else if (tries.failed >= MAX_TRIES) giveUp(id, asked, tries.failed);
  }
}
async function tryForLoop(id: string, asked: Asked, tries: Tries, place: Place, byLoop: boolean): Promise<number> {
  const subject = readSubject(id, String(asked.pr));
  if (subject.headSha !== asked.head) { refuse(id, asked, 'new_commits'); return 6; }
  const round = readRound(subject);
  if (!round) {
    updateRecord(id, { outcome: 'failed' });
    die(`could not read what was said on PR #${asked.pr}`);
  }
  const saved = tries.verdict_id === null ? null : savedVerdict(tries.verdict_id);
  if (saved) {
    log(`the verdict of review ${tries.verdict_id} is there, and GitHub did not take it: it is posted now`);
    updateRecord(id, { verdict: saved.verdict.verdict, findings: countBySeverity(saved.verdict.findings) });
    return finishRound({ ...saved.review, id }, saved.verdict, asked, round, saved.cost);
  }
  place.worktree = subject.worktree;
  const workplace = await makeWorkplace(subject);
  // The gates took a while, and another machine can have posted its review. Two loops that saw the label together do not look together.
  if (byLoop) await sleep(Math.random() * 5 * retryUnit());
  if (overtaken(id, asked)) return 6;
  const verdict = await askClaude(subject, workplace, round);
  savePrepared(workplace);
  tries.verdict_id = id;
  saveTries(asked.pr, tries);
  return finishRound(workplace, verdict, asked, round, readRecord(id)?.claude.cost_usd ?? 0);
}
function savedVerdict(id: string): { review: Review; verdict: Verdict; cost: number } | null {
  const [review, verdict] = [loadPrepared(id), readJson<Verdict>(inReview(id, 'verdict.json'))];
  return review && verdict && { review, verdict, cost: readRecord(id)?.claude.cost_usd ?? 0 };
}
