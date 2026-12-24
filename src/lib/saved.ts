// Saved work that any machine can continue (SAVED_WORK=remote): what this machine shares, what it can go
// on with, and what another one has taken over. saved-ref.ts has the ref, saved-pack.ts what is in it.
import path from 'node:path';
import { config, readEnv } from './config.ts';
import { isDir, isFile, now, remove, withLock } from './files.ts';
import { ghJson, issueNumbers, type Comment } from './github.ts';
import { log } from './io.ts';
import { branchExists, fcmd, inData, kit, LABEL, worktreeFor } from './kit.ts';
import { allowedAuthors, dropParked, factoryAccount, isFactoryComment, notLocked, resumableReady, savedStateOf, worktreePrint } from './parked.ts';
import { git, gitOk } from './proc.ts';
import { kindOf, pack, putFiles, putHere, unpack, type Refused } from './saved-pack.ts';
import { claimedBy, clearRecord, commitTree, deleteOurs, deleteRef, dropSaved, fetchTip, freeClaim, isAncestor, isOurs, keptHere, moveRef, recorded, recordOf, savedRef, savedTips, saveRecord, sharing, treeOf, type SavedRecord } from './saved-ref.ts';
import { sha256 } from './text.ts';

const prefixes = (): string[] => [config.FEATURE_BRANCH_PREFIX, config.BUG_BRANCH_PREFIX];
const bugState = (n: number): string => inData('bugs', String(n), 'state.env');
const worktreeOf = (n: number, branch: string): string =>
  worktreeFor(branch, path.join(kit.worktrees, `${branch.startsWith(config.BUG_BRANCH_PREFIX) ? 'fix' : 'feat'}-${n}`));
/** Where the work of an issue stopped on this machine: the commit and what was uncommitted. */
function stoppedAt(n: number): { sha: string; print: string } | null {
  const f = savedStateOf(n);
  const s = f && readEnv(f, ['PARKED_SHA', 'PARKED_TREE']);
  if (s) return { sha: s.PARKED_SHA, print: s.PARKED_TREE || sha256('') };
  const bug = readEnv(bugState(n), ['INVESTIGATED_SHA']);
  return bug && { sha: bug.INVESTIGATED_SHA, print: sha256('') };
}

// ---- sharing what was just saved -------------------------------------------------------------
/** The marker of a factory comment that names the saved work it speaks of. */
export const savedMarker = (tree: string): string => `<!-- factory-saved:v1 ${tree} -->`;

/** Pushes the saved state of an issue with the files of its worktree. The state here stays as it is. */
export function share(n: number, branch: string, worktree: string, runId: string): { tree: string } | Refused {
  const done = tryShare(n, branch, worktree, runId);
  if ('why' in done) keptHere(n);
  return done;
}
function tryShare(n: number, branch: string, worktree: string, runId: string): { tree: string } | Refused {
  const visibility = ghJson<{ visibility?: string }>(['repo', 'view', '--json', 'visibility'])?.visibility ?? 'UNKNOWN';
  if (!['PRIVATE', 'INTERNAL'].includes(visibility) && !config.ALLOW_SAVED_WORK_ON_PUBLIC_REPO) {
    return { category: 'public', why: visibility === 'PUBLIC' ? 'the repository is public, and `ALLOW_SAVED_WORK_ON_PUBLIC_REPO` is not set' : 'GitHub did not say whether the repository is private' };
  }
  const made = pack(n, branch, worktree);
  if ('why' in made) return made;
  const before = recordOf(n)?.commit;
  const commit = commitTree(made.tree, [made.head, ...(before ? [before] : [])], `factory: saved work of #${n} (run ${runId})`);
  const how = commit ? moveRef(n, branch, commit, true) : 'failed';
  if (how === 'ok') return { tree: made.tree };
  return how === 'moved' ? { category: 'moved', why: `origin has other saved work of this issue (\`${savedRef(branch)}\`)` }
    : { category: 'push_failed', why: 'it could not be pushed to origin' };
}

// ---- what another machine did ------------------------------------------------------------------
let settledAt = 0;
/** Looks at each issue this machine shared. Work that went on elsewhere, or is finished, is forgotten
 *  here with its worktree and branch, when they are exactly what was shared; anything else stays. Asks
 *  origin at most every 15 seconds, and not at all when nothing was shared. */
export function settleSaved(atOnce = false): void {
  const all = recorded().map((n) => [n, recordOf(n)] as const);
  if (!all.length || (!atOnce && now() - settledAt < 15)) return;
  settledAt = now();
  const tips = savedTips();   // after the records: what they name was pushed before
  if (!tips) return;
  for (const [n, rec] of all) {
    if (!rec) continue;
    const tip = tips.get(rec.branch) ?? '';
    if (rec.done) { if (deleteOurs(rec)) clearRecord(n); }
    else if (!isOurs(rec, tip)) letGo(n, rec, tip);
  }
}
function letGo(n: number, rec: SavedRecord, tip: string): void {
  withLock(inData('bugs', '.take-lock'), () => {
    if (!notLocked(n) || JSON.stringify(recordOf(n)) !== JSON.stringify(rec)) return;
    const worktree = worktreeOf(n, rec.branch);
    if ((isDir(worktree) || branchExists(rec.branch)) && !(rec.pushed && arrived(rec, tip) && asShared(n, rec.branch, worktree))) return;
    git(['worktree', 'remove', '--force', worktree], kit.repo);
    git(['branch', '-D', rec.branch], kit.repo);
    dropParked(n);
    remove(inData('bugs', String(n)));
    clearRecord(n);
    log(`#${n}: its saved work ${tip ? 'went on on another machine' : 'is finished or was released elsewhere'}; the copy here is gone`);
  });
}
/** What this machine pushed is part of what origin has now, or was there before it was deleted. */
const arrived = (rec: SavedRecord, tip: string): boolean => (tip ? fetchTip(rec.branch, tip) && isAncestor(rec.commit, tip) : rec.prev === undefined);
function asShared(n: number, branch: string, worktree: string): boolean {
  const stopped = stoppedAt(n);
  if (!stopped || (branchExists(branch) && git(['rev-parse', `refs/heads/${branch}`], kit.repo) !== stopped.sha)) return false;
  return !isDir(worktree) || (git(['symbolic-ref', '-q', 'HEAD'], worktree) === `refs/heads/${branch}` && worktreePrint(worktree) === stopped.print);
}
/** This machine shared it, and origin has something else now: a run here must not go on with it. */
export function goneElsewhere(n: number): boolean {
  const rec = recordOf(n);
  const gone = (tips: Map<string, string> | null): boolean => !!rec && !!tips && !isOurs(rec, tips.get(rec.branch) ?? '');
  // Seen lately is good enough to say that it is here, not that it is gone.
  return !!rec && !rec.done && gone(savedTips(false)) && gone(savedTips());
}

// ---- what can go on here ---------------------------------------------------------------------------
/** Of these issues, those with free saved work on origin and none here, with its kind. */
export function sharedWork(issues: readonly number[]): Map<number, string> {
  const found = new Map<number, string>();
  const tips = sharing() && issues.length ? savedTips(false) : null;
  for (const n of tips?.size ? issues : []) {
    const branch = prefixes().map((p) => p + n).find((b) => tips!.has(b));
    const tip = branch && tips!.get(branch);
    if (!branch || !tip || recordOf(n) || savedStateOf(n) || isFile(bugState(n))) continue;
    if (fetchTip(branch, tip) && !claimedBy(tip)) found.set(n, kindOf(tip));
  }
  return found;
}
const isWork = (kind: string | undefined): boolean => kind !== undefined && kind !== 'root-cause';
/** The ready issues whose saved work continues with the next run here, also work another machine shared. */
export function continuable(): number[] {
  settleSaved();
  const here = resumableReady().filter((n) => !goneElsewhere(n));
  if (!sharing() || !savedTips(false)?.size) return here;
  const ready = issueNumbers(LABEL.ready);
  const shared = sharedWork(ready);
  return ready.filter((n) => here.includes(n) || isWork(shared.get(n)));
}
/** There is saved work of this issue that a run here would continue. */
export const hasSavedWork = (n: number): boolean => (savedStateOf(n) !== null ? !goneElsewhere(n) : isWork(sharedWork([n]).get(n)));

/** none: nothing on origin concerns this issue. here: this machine has it. brought: it is here now. */
export type Brought = 'none' | 'here' | 'brought' | { not: 'readable' | 'free' | 'valid'; why: string };
/** Before a run or an answer: the saved work of an issue as it is on origin, checked, becomes this
 *  machine's. COMMENTS: of the issue, only those that count (dropEditedComments). With LOOK nothing is
 *  written. */
export function bringSaved(n: number, comments: readonly Comment[], look = false): Brought {
  if (!look) settleSaved(true);
  const rec = recordOf(n);
  if (!sharing() && !rec) return 'none';
  const tips = savedTips();
  if (!tips) return { not: 'readable', why: 'origin could not be asked for saved work' };
  const branch = rec?.branch ?? prefixes().map((p) => p + n).find((b) => tips.has(b));
  const tip = (branch && tips.get(branch)) ?? '';
  if (rec && isOurs(rec, tip)) { if (!look) restoreBranch(n, rec); return 'here'; }
  if (!branch || (!rec && !tip)) return 'none';
  if (rec || savedStateOf(n) || isFile(bugState(n))) {
    return { not: 'free', why: `its saved work went on elsewhere, and this machine has work of it that is not part of that: worktree ${worktreeOf(n, branch)}, branch ${branch}. Keep what you need of it, then remove both to go on with the work on origin` };
  }
  if (!fetchTip(branch, tip)) return { not: 'readable', why: 'its saved work could not be fetched from origin' };
  const by = claimedBy(tip);
  if (by) return { not: 'free', why: `run ${by} on another machine has claimed its saved work. If that machine is gone: ${fcmd('release')} ${n} --claim` };

  const invalid = (why: string): Brought => ({ not: 'valid', why: `The saved work on origin (\`${savedRef(branch)}\`) is not used: ${why}.` });
  if (!comments.some((c) => namesTree(c, treeOf(tip)))) return invalid('no comment of the factory on this issue names it, so it is not known who put it there');
  const work = unpack(tip, n, branch);
  if (typeof work === 'string') return invalid(work);
  if (look) return 'brought';
  const base = work.state?.SAVED_BASE;
  if (base) git(['fetch', '-q', '--no-tags', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`], kit.repo);
  return withLock(inData('bugs', '.take-lock'), (): Brought => {
    if (recordOf(n) || savedStateOf(n)) return 'here';   // another run of this machine was faster
    if (!makeBranch(branch, work.head)) return { not: 'free', why: `this machine has a branch ${branch} at another commit. Keep what you need of it, then remove it and its worktree to go on with the work on origin` };
    saveRecord(n, { branch, commit: tip, pushed: true });
    git(['update-ref', savedRef(branch), tip], kit.repo);
    putHere(work);
    log(`#${n}: brought its saved work from origin (${work.kind}, at ${work.head.slice(0, 12)})`);
    return 'brought';
  });
}
/** A comment by the factory, or by someone in ALLOWED_AUTHORS, with the marker of this tree. The tree's
 *  hash covers all that is in it, so whoever can only push cannot put other work there. */
function namesTree(c: Comment, tree: string): boolean {
  const by = c.author?.login ?? '';
  return tree !== '' && isFactoryComment(c) && by !== '' && (allowedAuthors().includes(by) || by === factoryAccount()) && (c.body ?? '').split(/\r?\n/).includes(savedMarker(tree));
}
/** BRANCH at COMMIT; false when it exists somewhere else. */
const makeBranch = (branch: string, commit: string): boolean => (branchExists(branch) ? git(['rev-parse', `refs/heads/${branch}`], kit.repo) === commit
  : gitOk(['update-ref', `refs/heads/${branch}`, commit, ''], kit.repo));
/** A branch that was deleted here comes back from what this machine shared. */
function restoreBranch(n: number, rec: SavedRecord): void {
  const sha = stoppedAt(n)?.sha;
  if (sha && rec.pushed && !branchExists(rec.branch) && isAncestor(sha, rec.commit)) makeBranch(rec.branch, sha);
}
/** The uncommitted files that RUN shared, into a clean worktree at its commit; false without them. */
export function restoreFiles(n: number, worktree: string): boolean {
  const rec = recordOf(n);
  return !!rec?.pushed && putFiles(rec.commit, worktree);
}

// ---- factory release ---------------------------------------------------------------------------------
/** The branches of an issue that have saved work on origin, with its commit. */
export const savedOnOrigin = (n: number): { branch: string; tip: string }[] => {
  const tips = savedTips();
  return prefixes().flatMap((p) => { const tip = tips?.get(p + n); return tip ? [{ branch: p + n, tip }] : []; });
};
/** Starting over: nothing of the saved work stays on origin, whoever saved it. */
export function releaseSaved(n: number): void {
  for (const { branch, tip } of savedOnOrigin(n)) if (!deleteRef(branch, tip)) log(`could not delete ${savedRef(branch)} on origin`);
  if (recordOf(n)) dropSaved(n);
}
/** Frees the claim of a machine that is gone; in words why not, or ''. */
export function releaseClaim(n: number): string {
  const [at] = savedOnOrigin(n);
  if (!at) return `origin has no saved work of #${n}`;
  if (!fetchTip(at.branch, at.tip)) return 'its saved work could not be fetched from origin';
  if (!claimedBy(at.tip)) return `the saved work of #${n} is not claimed: any machine can continue it`;
  return freeClaim(n, at.branch, at.tip) ? '' : 'the claim could not be freed: it moved, or origin cannot be reached';
}
