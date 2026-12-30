// factory-code-review - an independent review of any pull request, as comments.
//
//   factory-code-review N            review PR N and print the review (nothing is posted)
//   factory-code-review N --post     review PR N and post it on the PR; with the label
//                                    factory:ai-review on it, as a round of the loop's review
//   factory-code-review --pending    PRs labeled factory:ai-review by someone in
//                                    ALLOWED_AUTHORS, one number per line (for the watch)
//
// For /factory:code-review, where a Claude session reviews with the human and they choose
// what is posted (a review that is prepared holds its PR and its worktree for two hours):
//   factory-code-review N --prepare            fetch PR N, its spec and comments, run its gates
//                                              when it may run; the last line is JSON
//   factory-code-review --codex ID             Codex reads it too (CODE_REVIEW_CODEX=true);
//                                              last line "CODEX: status=reviewed|off|failed ..."
//   factory-code-review --post-review ID [--changes-requested]
//                                              post the findings in the review's chosen.json;
//                                              with the flag, the factory issue it closes goes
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
// number, and takes factory:ai-review off the PR; no other review changes that label.
//
// Exit codes: 0 reviewed, 1 error, 6 cannot review (PR not open, already in review, new
//             commits since it was prepared), 7 Claude usage limit reached (the label stays;
//             the watch retries later). --codex: 3 Codex failed, 4 Codex is off.

import { readRound } from '../code-review/ai.ts';
import { askClaude } from '../code-review/claude.ts';
import { codexReview } from '../code-review/codex.ts';
import { finishReview, postChosen } from '../code-review/post.ts';
import { prepare } from '../code-review/prepare.ts';
import { createRecord, discardReview, dropHold, inReview, loadPrepared, readRecord, reviewDir, takeHold, updateRecord } from '../code-review/record.ts';
import { makeWorkplace, readSubject } from '../code-review/subject.ts';
import { allowed, knowAccounts } from '../lib/accounts.ts';
import { loadConfig } from '../lib/config.ts';
import { onEnd, parseJson, utc } from '../lib/files.ts';
import { ghMust, lastLabeled } from '../lib/github.ts';
import { die, err, log, out, say, teeTo, usage } from '../lib/io.ts';
import { ensureDataDirs, enterRepo, LABEL, requireSetup } from '../lib/kit.ts';
import { leaveClaudeSession, requireCommands } from '../lib/proc.ts';
import { cleanUpWhenStopped } from '../lib/stop.ts';

type Step = 'codex' | 'post-review' | 'discard';
interface Options { pr: string; post: boolean; pending: boolean; preparing: boolean; changes: boolean; step: { name: Step; id: string } | null }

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
  const o: Options = { pr: '', post: false, pending: false, preparing: false, changes: false, step: null };
  // One step in a command. /factory:code-review may run some steps without asking the human
  // (prepare, Codex, discard) and never the post: a command must not be able to carry both.
  const oneStep = (): void => {
    if (o.preparing || o.step) die('one of --prepare, --codex, --post-review and --discard in a command');
  };
  for (let a = args.shift(); a !== undefined; a = args.shift()) {
    switch (a) {
      case '--post': o.post = true; break;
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
  if (o.step && o.pr) die(`--${step} takes a review id, not a pull request number`);
  return o;
}

function listPending(): number {
  const list = ghMust(['pr', 'list', '--state', 'open', '--label', LABEL.aiReview, '--limit', '100', '--json', 'number']);
  for (const { number } of parseJson<{ number: number }[]>(list) ?? []) {
    const by = lastLabeled(number, LABEL.aiReview)?.by;
    if (by && allowed(by)) say(String(number));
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

async function review(pr: string, { preparing, post }: Options): Promise<number> {
  const id = createRecord(pr);
  teeTo(inReview(id, 'review.log'));
  log(`code review ${id} of PR #${pr} | data: ${reviewDir(id)}`);
  const refused = takeHold(pr, preparing);
  if (refused) {
    log(refused);
    updateRecord(id, { outcome: 'refused', reason: 'in_review' });
    return 6;
  }
  let worktree = '';
  let keep = false;   // a prepared review keeps its worktree and its hold
  onEnd(() => {
    if (keep) return;
    dropHold(pr, worktree);
    updateRecord(id, { finished_at: utc() });
  });

  const subject = readSubject(id, pr);
  worktree = subject.worktree;
  const workplace = await makeWorkplace(subject);
  if (preparing) {
    prepare(subject, workplace);
    keep = true;
    return 0;
  }
  const round = post && subject.forLoop ? readRound(subject) : null;
  if (post && subject.forLoop && !round) {
    updateRecord(id, { outcome: 'failed' });
    die(`could not read what was said on PR #${pr}`);
  }
  finishReview(workplace, await askClaude(subject, workplace, round), post, round);
  return 0;
}
