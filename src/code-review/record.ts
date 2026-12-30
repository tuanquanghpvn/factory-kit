// The record of a review, <data>/reviews/ID/ (review.json, and what the review read and wrote), and
// the hold that a review has on its pull request.
import fs from 'node:fs';
import path from 'node:path';
import { writePid } from '../lib/alive.ts';
import { readEnv } from '../lib/config.ts';
import { isFile, now, readJson, readText, remove, utc, writeJson } from '../lib/files.ts';
import { die, log } from '../lib/io.ts';
import { inData, kitVersion } from '../lib/kit.ts';
import { reviewLockHeld, runningPid } from '../lib/loop.ts';
import { saveEnv } from '../lib/parked.ts';
import { git } from '../lib/proc.ts';
import type { Severity } from '../lib/reviewers.ts';
import type { Result } from './ai.ts';

export type VerdictName = 'looks_good' | 'needs_changes' | 'cannot_judge';
export type Counts = Partial<Record<Severity, number>>;
export interface Call { role: string; ok: boolean; cost_usd: number; turns: number }
export interface CodexRecord { status: 'reviewed' | 'off' | 'failed'; reason: string | null; seconds: number | null; findings: number | null }
export interface ReviewRecord {
  schema: 1; review_id: string; started_at: string; pr: number; kit: string;
  outcome: 'refused' | 'prepared' | 'discarded' | 'reviewed' | 'post_failed' | 'usage_limit' | 'failed' | null;
  claude: { calls: Call[]; cost_usd: number; turns: number };
  reason?: 'in_review' | 'not_open' | 'new_commits' | 'reviewed_elsewhere' | 'not_asked';
  finished_at?: string;
  title?: string; author?: string; head_sha?: string; pr_url?: string;
  mode?: 'ran-gates' | 'read-only'; read_only_reason?: string | null;
  diff?: string; spec_issue?: number | null;
  verdict?: VerdictName; findings?: Counts;
  round?: number; result?: Result;   // of a review of the loop
  reviewers?: { codex: CodexRecord };
  posted?: boolean; posted_url?: string; inline_comments?: number;
  label?: 'changes-requested' | 'unchanged' | null;
  chosen?: Counts;         // by a person; a review without one, of the loop or the terminal, has none
  new_findings?: Counts;   // those of them that the pull request did not list as still open; older versions did not say
}

/** What the steps after "prepare" need to know of a review. */
export interface Review {
  id: string; pr: string; title: string; url: string;
  repo: string;         // owner/name on GitHub
  headSha: string;
  readOnly: string;     // why nothing of it may run on this machine; '' when its code may
  worktree: string;     // '' when read only
  work: string;         // the folder the reviewer works in
  rel: string;          // the folder of the diff and the spec, seen from there: '' or 'NAME/'
  specFrom: string;     // who checked that spec when no person is known to have approved it, else ''
  specIssue: string; specNote: string; gatesLine: string;
  codexScope: 'files' | 'diff';
}

export const reviewDir = (id: string): string => inData('reviews', id);
export const inReview = (id: string, name: string): string => path.join(reviewDir(id), name);
export const readRecord = (id: string): ReviewRecord | null => readJson<ReviewRecord>(inReview(id, 'review.json'));

export function createRecord(pr: string): string {
  const at = utc();
  const id = `${at.replace(/[-:]/g, '')}-pr${pr}-${process.pid}`;
  const record: ReviewRecord = {
    schema: 1, review_id: id, started_at: at, pr: Number(pr), kit: kitVersion(), outcome: null, claude: { calls: [], cost_usd: 0, turns: 0 },
  };
  writeJson(inReview(id, 'review.json'), record);
  return id;
}
/** Always on top of what is in the file: another command can have discarded the review meanwhile. */
export function updateRecord(id: string, change: Partial<ReviewRecord> | ((r: ReviewRecord) => Partial<ReviewRecord>)): void {
  const record = readRecord(id) ?? die(`${inReview(id, 'review.json')} is not readable`);
  writeJson(inReview(id, 'review.json'), { ...record, ...(typeof change === 'function' ? change(record) : change) });
}

export function savePrepared(r: Review): void {
  saveEnv(inReview(r.id, 'prepared.env'), {
    PR: r.pr, TITLE: r.title, URL: r.url, NWO: r.repo, HEAD_SHA: r.headSha, WHY_READONLY: r.readOnly, WT: r.worktree, WORK: r.work,
    REL: r.rel, SPEC_ISSUE: r.specIssue, SPEC_NOTE: r.specNote, SPEC_FROM: r.specFrom, GATES_LINE: r.gatesLine, CODEX_SCOPE: r.codexScope,
  });
}
export function loadPrepared(id: string): Review | null {
  const e = readEnv(inReview(id, 'prepared.env'), ['PR', 'TITLE', 'URL', 'NWO', 'HEAD_SHA', 'WHY_READONLY', 'WT', 'WORK', 'REL',
    'SPEC_ISSUE', 'SPEC_NOTE', 'SPEC_FROM', 'GATES_LINE', 'CODEX_SCOPE']);
  return e && {
    id, pr: e.PR, title: e.TITLE, url: e.URL, repo: e.NWO, headSha: e.HEAD_SHA, readOnly: e.WHY_READONLY, worktree: e.WT, work: e.WORK,
    rel: e.REL, specIssue: e.SPEC_ISSUE, specNote: e.SPEC_NOTE, specFrom: e.SPEC_FROM, gatesLine: e.GATES_LINE, codexScope: e.CODEX_SCOPE === 'files' ? 'files' : 'diff',
  };
}

// ---- the tries of the loop -----------------------------------------------------
/** What the reviews of the loop came to on this machine for the commit HEAD, since its label came on. FAILED counts one when it
 *  begins, so also one that is killed. VERDICT_ID: the review whose verdict GitHub did not take yet. UNLISTED: after the review is posted, how often
 *  GitHub did not take the list of what it leaves open. */
export interface Tries { head: string; since: string; failed: number; verdict_id: string | null; unlisted?: number }
/** So many failed ones on a commit, and it goes on to the human. */
export const MAX_TRIES = 3;
const triesFile = (pr: number): string => inData('reviews', 'tries', `${pr}.json`);
export function triesOf(pr: number, head: string, since: string): Tries {
  const t = readJson<Tries>(triesFile(pr));
  return t?.head === head && t.since === since ? t : { head, since, failed: 0, verdict_id: null };
}
export const saveTries = (pr: number, t: Tries): void => writeJson(triesFile(pr), t);
export const dropTries = (pr: number): void => remove(triesFile(pr));

// ---- the hold ------------------------------------------------------------------
// The folder reviews/active/PR: a running review holds the pull request with its process (pid), a
// prepared one that waits for the human with its id and the time (prepared), for CODE_REVIEW_HOLD
// seconds.
const holdDir = (pr: string): string => inData('reviews', 'active', pr);
const preparedReview = (hold: string): string | null => readText(path.join(hold, 'prepared'))?.trim().split(' ')[0] ?? null;
/** The worktree is named after the pull request, so a newer review of it uses the same folder: only
 *  the review that holds the pull request may look at it or put it back. */
export const holdsPr = (r: Review): boolean => preparedReview(holdDir(r.pr)) === r.id;

function newFolder(dir: string): boolean {
  try { fs.mkdirSync(dir); return true; } catch { return false; }
}
/** Takes the hold for this process; why it cannot, else null. */
export function takeHold(pr: string, preparing: boolean): string | null {
  const hold = holdDir(pr);
  const pidFile = path.join(hold, 'pid');
  const taken = `PR #${pr} is already being reviewed (${hold})`;
  fs.mkdirSync(path.dirname(hold), { recursive: true });
  if (!newFolder(hold)) {
    const old = preparedReview(hold);
    if (runningPid(pidFile) !== null) return taken;
    if (old !== null) {
      if (!preparing && reviewLockHeld(hold)) {
        return `a review of PR #${pr} waits for an answer in a Claude session (${old}): post or discard it there, or run /factory:code-review ${pr} again`;
      }
      discardReview(old);
      log(`replaced the prepared review ${old} of PR #${pr}`);
    } else if (!isFile(pidFile)) return taken;   // someone takes it at this moment
    remove(hold);
    if (!newFolder(hold)) return taken;
  }
  writePid(pidFile);
  return null;
}
/** From the hold of a process to that of a prepared review, without a moment in which there is none. */
export function keepHold(r: Review): void {
  fs.writeFileSync(path.join(holdDir(r.pr), 'prepared'), `${r.id} ${now()}\n`);
  remove(path.join(holdDir(r.pr), 'pid'));
}
export function dropHold(pr: string, worktree: string): void {
  if (worktree) git(['worktree', 'remove', '--force', worktree]);
  remove(holdDir(pr));
}

/** Ends a prepared review without posting. Its worktree and its hold go only while that hold is still
 *  this review's: a newer review of the same pull request uses the same worktree. False when there is
 *  no such review. */
export function discardReview(id: string): boolean {
  if (!readRecord(id)) return false;
  const review = loadPrepared(id);
  if (review?.pr && holdsPr(review)) dropHold(review.pr, review.worktree);
  updateRecord(id, (r) => (r.outcome === 'prepared' ? { outcome: 'discarded', finished_at: utc() } : {}));
  return true;
}
