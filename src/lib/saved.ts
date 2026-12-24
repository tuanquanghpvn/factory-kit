// Saved work that any machine can continue (SAVED_WORK=remote): what this machine shares, what it can go
// on with, and what another one has taken over. saved-ref.ts has the ref, saved-pack.ts what is in it.
import fs from 'node:fs';
import path from 'node:path';
import { moveFiles, wasContained } from '../container/own-git.ts';
import { allowed, writesForFactory } from './accounts.ts';
import { config, readEnv } from './config.ts';
import { isDir, isFile, now, remove, tempDir, withLock } from './files.ts';
import { commentOn, issueNumbers, prsOfBranch, viewIssue } from './github.ts';
import { block, handoffField } from './issues.ts';
import { log } from './io.ts';
import { kindOfBranch } from './kinds.ts';
import { branchExists, defaultBaseBranch, fcmd, inData, kit, LABEL, worktreeFor } from './kit.ts';
import { dropParked, notLocked, resumableReady, saveEnv, savedStateOf, worktreePrint } from './parked.ts';
import { git, gitOk } from './proc.ts';
import { lastMark, marksOf, releasedSince, savedMarker } from './saved-marks.ts';
import { ignoredHere, kindOf, nameFiles, pack, putFiles, putHere, STATE_FORM, unpack, type Refused, type SavedWork } from './saved-pack.ts';
import { claimedBy, clearRecord, commitTree, deleteOurs, deleteRef, dropSaved, fetchCommit, freeClaim, holds, hostedRepo, isAncestor, isOurs, keptHere, moveRef, pushProblem, recorded, recordOf, savedRef, savedTips, saveRecord, sharing, type SavedRecord } from './saved-ref.ts';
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
/** Pushes the saved state of an issue with the files of its worktree. The state here stays as it is. */
export function share(n: number, branch: string, worktree: string, runId: string): Shared | Refused {
  const done = tryShare(n, branch, worktree, runId);
  if ('why' in done) keptHere(n);
  return done;
}
/** left: files that only this machine's own git ignores leave out, so nobody else knows of them. */
type Shared = { commit: string; left: string[] };
function tryShare(n: number, branch: string, worktree: string, runId: string): Shared | Refused {
  if (kindOfBranch(branch) === 'goal') return { category: 'goal', why: 'an attempt at a goal is judged by numbers measured here, and those of another machine do not compare with them' };
  const repo = hostedRepo();
  const visibility = repo?.visibility ?? 'UNKNOWN';
  if (!['PRIVATE', 'INTERNAL'].includes(visibility) && !config.ALLOW_SAVED_WORK_ON_PUBLIC_REPO) {
    return { category: 'public', why: visibility === 'PUBLIC' ? 'the repository is public, and `ALLOW_SAVED_WORK_ON_PUBLIC_REPO` is not set' : 'GitHub did not say whether the repository is private' };
  }
  const elsewhere = pushProblem(repo);
  if (elsewhere) return { category: 'other_origin', why: elsewhere };
  const made = pack(n, branch, worktree);
  if ('why' in made) return made;
  const left = ignoredHere(worktree);
  if (!left) return { category: 'unreadable', why: 'git could not read all of the worktree' };
  const before = recordOf(n)?.commit;
  const commit = commitTree(made.tree, [made.head, ...(before ? [before] : [])], `factory: saved work of #${n} (run ${runId})`);
  const how = commit ? moveRef(n, branch, commit, true, commit) : 'failed';
  if (commit && how === 'ok') return { commit, left };
  return how === 'moved' ? { category: 'moved', why: `origin has other saved work of this issue (\`${savedRef(branch)}\`)` }
    : { category: 'push_failed', why: 'it could not be pushed to origin' };
}

// ---- what another machine did ------------------------------------------------------------------
/** What became of the work that this machine shared.
 *  here      it is as this machine left it, or origin has lost it: the copy here is the one that counts
 *  elsewhere another machine claimed it or went on with it, and origin has all that was shared
 *  over      its pull request was opened, or it was released
 *  moved     origin has something else and nobody says why, or what the factory said about it was changed
 *  unknown   GitHub or origin cannot be asked */
type Fate = 'here' | 'elsewhere' | 'over' | 'moved' | 'unknown';
const known = new Map<string, { at: number; fate: Fate }>();
/** With LOOK the comments are read also when origin has it as it was: they can say that it was released. */
function fateOf(n: number, rec: SavedRecord, tip: string, look = false): Fate {
  if (isOurs(rec, tip) && !look) return 'here';
  const key = [n, rec.commit, tip].join(' ');
  const last = known.get(key);
  if (!look && last && now() - last.at < 15) return last.fate;
  const fate = findFate(n, rec, tip);
  known.set(key, { at: now(), fate });
  return fate;
}
function findFate(n: number, rec: SavedRecord, tip: string): Fate {
  const marks = marksOf(n);
  if (!marks) return 'unknown';
  if (rec.saved && releasedSince(marks, rec.saved)) return 'over';
  const said = lastMark(n, marks);
  if (!said) return 'unknown';
  const changed = 'why' in said;   // it could have said that this was released
  if (isOurs(rec, tip)) return changed ? 'moved' : 'here';
  const opened = inPullRequest(n, rec);
  if (opened !== false) return opened ? 'over' : 'unknown';
  if (changed) return 'moved';
  if (!tip) return 'here';
  if (!/^[0-9a-f]{40,}$/.test(said.what)) return 'moved';
  const held = holds(tip, said.what);
  if (held === null) return 'unknown';
  return held && fetchCommit(tip) && isAncestor(rec.commit, tip) ? 'elsewhere' : 'moved';
}
/** A pull request that the factory opened from this branch, or merged, holds the commit the work stopped at, and the
 *  files that were uncommitted then. Null when that cannot be told. */
function inPullRequest(n: number, rec: SavedRecord): boolean | null {
  const list = prsOfBranch(rec.branch, ['state', 'headRefOid', 'author', 'body']);
  const stopped = stoppedAt(n);
  if (!list) return null;
  if (!stopped) return false;
  let unread = false;
  for (const p of list.filter((x) => x.state !== 'CLOSED' && /<!-- factory-pr:v1 [^>\n]*-->/.test(x.body ?? '') && (allowed(x.author?.login ?? '') || writesForFactory(x.author?.login ?? '')))) {
    if (!fetchCommit(p.headRefOid)) unread = true;
    else if (isAncestor(stopped.sha, p.headRefOid) && hasUncommitted(rec, stopped, p.headRefOid)) return true;
  }
  return unread ? null : false;
}
/** HEAD has each file as it was uncommitted here, or none where one was deleted. */
function hasUncommitted(rec: SavedRecord, stopped: { sha: string; print: string }, head: string): boolean {
  if (stopped.print === sha256('')) return true;
  const files = (a: string, b: string): string[] | null => git(['diff-tree', '-r', '-z', '--name-only', '--no-renames', a, b], kit.repo)?.split('\0').filter(Boolean) ?? null;
  const mine = rec.pushed ? files(stopped.sha, `${rec.commit}:work`) : null;
  const differ = mine && files(`${rec.commit}:work`, head);
  return !!mine && !!differ && !mine.some((f) => differ.includes(f));
}

let settledAt = 0;
/** Looks at each issue this machine shared. Work that went on elsewhere, or is finished, is forgotten
 *  here with its worktree and branch, when GitHub shows that and they are exactly what was shared; anything
 *  else stays. Asks origin at most every 15 seconds, and not at all when nothing was shared. */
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
    else if (!isOurs(rec, tip)) letGo(n, rec, tip, fateOf(n, rec, tip));
  }
}
function letGo(n: number, rec: SavedRecord, tip: string, fate: Fate): void {
  const worktree = worktreeOf(n, rec.branch);
  const kept = (why: string): void => log(`#${n}: ${why}. The copy here stays: ${isDir(worktree) ? `worktree ${worktree}, ` : ''}branch ${rec.branch}`);
  if (fate === 'unknown') return;
  if (fate === 'here') { kept('its saved work is gone from origin, and nothing on GitHub says that it was finished or released'); return; }
  if (fate === 'moved') { kept('what became of its saved work is not known: no comment of the factory that counts says it'); return; }
  withLock(inData('bugs', '.take-lock'), () => {
    if (!notLocked(n) || JSON.stringify(recordOf(n)) !== JSON.stringify(rec)) return;
    const what = fate === 'over' ? 'is finished or was released elsewhere' : 'went on on another machine';
    if (!rec.pushed || ((isDir(worktree) || branchExists(rec.branch)) && !asShared(n, rec.branch, worktree))) { kept(`its saved work ${what}, but here is something that was not shared`); return; }
    // Git here does not look into files that an agent wrote in a container: a person can.
    const apart = isDir(worktree) && wasContained(worktree) ? `${worktree}-left-${now()}` : '';
    const left = isDir(worktree) && !apart ? ignoredHere(worktree) : [];
    if (!left || left.length) { kept(`its saved work ${what}, but ${left ? `only this machine's git ignores ${nameFiles(left)}, so nobody else has that` : 'git could not read the worktree'}`); return; }
    if (isOurs(rec, tip) && !deleteRef(rec.branch, tip)) return;
    if (apart && !moveFiles(worktree, apart)) { kept(`its saved work ${what}, but its files could not be moved to ${apart}`); return; }
    git(['worktree', 'remove', '--force', worktree], kit.repo);
    git(['branch', '-D', rec.branch], kit.repo);
    dropParked(n);
    remove(inData('bugs', String(n)));
    clearRecord(n);
    log(`#${n}: its saved work ${what}; the copy here is gone${apart ? `. Its files are in ${apart}: delete them when nothing of yours is in there` : ''}`);
  });
}
function asShared(n: number, branch: string, worktree: string): boolean {
  const stopped = stoppedAt(n);
  if (!stopped || (branchExists(branch) && git(['rev-parse', `refs/heads/${branch}`], kit.repo) !== stopped.sha)) return false;
  return !isDir(worktree) || wasContained(worktree) || (git(['symbolic-ref', '-q', 'HEAD'], worktree) === `refs/heads/${branch}` && worktreePrint(worktree) === stopped.print);
}
/** This machine shared it, and a run here must not go on with it: it is elsewhere, over, or that is not known. */
export function goneElsewhere(n: number): boolean {
  const rec = recordOf(n);
  if (!rec || rec.done) return false;
  const gone = (tips: Map<string, string> | null): boolean => !!tips && fateOf(n, rec, tips.get(rec.branch) ?? '') !== 'here';
  // Seen lately is good enough to say that it is here, not that it is gone.
  return gone(savedTips(false)) && gone(savedTips());
}

// ---- what can go on here ---------------------------------------------------------------------------
/** Whether the last word of the factory on the issue names what origin has at TIP. Asked before anything is
 *  fetched. void: it was finished or released, so what is there counts for nothing. */
function named(n: number, tip: string): { is: 'named'; commit: string } | { is: 'void' } | { is: 'kept' } | { is: 'unknown' } | { is: 'not'; why: string } {
  const said = lastMark(n);
  if (!said) return { is: 'unknown' };
  if ('why' in said) return { is: 'not', why: said.why };
  if (said.what === 'released') return { is: 'void' };
  if (said.what === 'kept') return { is: 'kept' };
  if (!said.what) return { is: 'not', why: 'no comment of the factory on this issue names it, so it is not known who put it there' };
  const held = holds(tip, said.what);
  return held === null ? { is: 'unknown' } : held ? { is: 'named', commit: said.what } : { is: 'not', why: 'it is not what the last comment of the factory on this issue names' };
}
/** Of these issues, those with free saved work on origin and none here, with its kind; unnamed: a run has to
 *  refuse it, and say so on the issue. */
export function sharedWork(issues: readonly number[]): Map<number, string> {
  const found = new Map<number, string>();
  const tips = sharing() && issues.length ? savedTips(false) : null;
  let mayClaim: boolean | undefined;
  for (const n of tips?.size ? issues : []) {
    const branch = prefixes().map((p) => p + n).find((b) => tips!.has(b));
    const tip = branch && tips!.get(branch);
    if (!branch || !tip || recordOf(n) || savedStateOf(n) || isFile(bugState(n))) continue;
    const { is } = named(n, tip);
    if (is === 'not') found.set(n, 'unnamed');
    else if (is === 'named' && (mayClaim ??= !pushProblem()) && fetchCommit(tip) && !claimedBy(tip)) found.set(n, kindOf(tip));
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
 *  machine's. With LOOK the state here stays as it is. */
export function bringSaved(n: number, look = false): Brought {
  if (!look) settleSaved(true);
  const rec = recordOf(n);
  if (!sharing() && !rec) return 'none';
  const tips = savedTips();
  if (!tips) return { not: 'readable', why: 'origin could not be asked for saved work' };
  const branch = rec?.branch ?? prefixes().map((p) => p + n).find((b) => tips.has(b));
  const tip = (branch && tips.get(branch)) ?? '';
  if (rec && !rec.done) {
    const fate = fateOf(n, rec, tip, true);
    if (fate === 'here') { if (!look) restoreBranch(n, rec); return 'here'; }
    if (fate === 'unknown') return { not: 'readable', why: 'GitHub or origin could not be asked what became of its saved work' };
    const said = fate === 'moved' ? lastMark(n) : null;
    if (said && 'why' in said) {
      return { not: 'valid', why: `What became of its saved work is not known: ${said.why}. The copy here stays (branch ${rec.branch}). If nobody released it, someone in ALLOWED_AUTHORS writes a comment with only this line, and it continues here: \`${savedMarker('kept')}\`.` };
    }
    if (fate === 'over' && !look) { letGo(n, rec, tip, fate); if (!recordOf(n)) return bringSaved(n); }
  }
  if (!branch || (!rec && !tip)) return 'none';
  if (rec || savedStateOf(n) || isFile(bugState(n))) {
    return { not: 'free', why: `its saved work went on elsewhere, and this machine has work of it that is not part of that: worktree ${worktreeOf(n, branch)}, branch ${branch}. Keep what you need of it, then remove both to go on with the work on origin` };
  }
  const invalid = (why: string): Brought => ({ not: 'valid', why: `The saved work on origin (\`${savedRef(branch)}\`) is not used: ${why}. It continues on the machine that saved it.` });
  const source = named(n, tip);
  if (source.is === 'void') {
    log(`#${n}: ${savedRef(branch)} on origin counts for nothing: that work was finished or released`);
    if (!look) deleteRef(branch, tip);
    return 'none';
  }
  if (source.is === 'kept') return { not: 'free', why: `its work went on after it was shared, and is only on the machine that handed it back. To start over: ${fcmd('release')} ${n}` };
  if (source.is === 'unknown') return { not: 'readable', why: 'GitHub could not be asked who put its saved work on origin' };
  if (source.is === 'not') return invalid(source.why);
  const elsewhere = pushProblem();
  if (elsewhere) return { not: 'free', why: `its saved work on origin cannot be claimed from here: ${elsewhere}` };
  if (!fetchCommit(tip)) return { not: 'readable', why: 'its saved work could not be fetched from origin' };
  const by = claimedBy(tip);
  if (by) return { not: 'free', why: `run ${by} on another machine has claimed its saved work. If that machine is gone: ${fcmd('release')} ${n} --claim` };

  const work = unpack(tip, n, branch);
  if (typeof work === 'string') return invalid(work);
  const base = work.state?.SAVED_BASE || issueBase(n);
  // The branch below a stacked one can be merged and gone.
  if (!startedFrom(work, base) && !(work.state?.SAVED_TRUNK && startedFrom(work, work.state.SAVED_TRUNK))) return invalid(`the commit it started from is not on \`${base}\` on origin`);
  if (look) return 'brought';
  return withLock(inData('bugs', '.take-lock'), (): Brought => {
    if (recordOf(n) || savedStateOf(n)) return 'here';   // another run of this machine was faster
    if (!makeBranch(branch, work.head)) return { not: 'free', why: `this machine has a branch ${branch} at another commit. Keep what you need of it, then remove it and its worktree to go on with the work on origin` };
    saveRecord(n, { branch, commit: tip, pushed: true, saved: source.commit });
    git(['update-ref', savedRef(branch), tip], kit.repo);
    putHere(work);
    log(`#${n}: brought its saved work from origin (${work.kind}, at ${work.head.slice(0, 12)})`);
    return 'brought';
  });
}
/** The branch that the issue names, or this machine's configuration. */
const issueBase = (n: number): string => handoffField('base_branch', block('handoff', viewIssue(n, ['body'])?.body ?? '')) || config.BASE_BRANCH || defaultBaseBranch();
/** Without this, commits that nobody reviewed could pass as the base, which is not looked at. */
function startedFrom(work: SavedWork, base: string): boolean {
  const ref = `refs/remotes/origin/${base}`;
  return gitOk(['fetch', '-q', '--no-tags', 'origin', `+refs/heads/${base}:${ref}`], kit.repo) && isAncestor(work.state?.SAVED_BASE_SHA ?? work.bug!.SAVED_BASE_SHA, ref);
}
/** Why the shared work of an issue does not go on here, and what to do when nobody else goes on with it; '' when that is
 *  not the reason. For the state that a person reads. */
export function sharedElsewhere(n: number): string {
  if (!sharing() && !recordOf(n)) return '';
  const got = bringSaved(n, true);
  return typeof got === 'string' ? '' : got.why;
}
/** BRANCH at COMMIT; false when it exists somewhere else. */
const makeBranch = (branch: string, commit: string): boolean => (branchExists(branch) ? git(['rev-parse', `refs/heads/${branch}`], kit.repo) === commit
  : gitOk(['update-ref', `refs/heads/${branch}`, commit, ''], kit.repo));
/** A branch that was deleted here comes back from what this machine shared. */
function restoreBranch(n: number, rec: SavedRecord): void {
  const sha = stoppedAt(n)?.sha;
  if (sha && rec.pushed && !branchExists(rec.branch) && isAncestor(sha, rec.commit)) makeBranch(rec.branch, sha);
}
/** The uncommitted files that were shared, into a clean worktree at its commit. none: what is saved here was
 *  not shared. failed: the worktree does not have all of them, so no run may go on in it. */
export function restoreFiles(n: number, worktree: string): 'done' | 'none' | 'failed' {
  const rec = recordOf(n);
  if (!rec?.pushed) return 'none';
  const print = putFiles(rec.commit, worktree) ? worktreePrint(worktree) : null;
  const f = savedStateOf(n);
  const state = f && readEnv(f, [...Object.keys(STATE_FORM), 'PARKED_SESSION']);
  if (!print || !state) return 'failed';
  saveEnv(f, { ...state, PARKED_TREE: print });   // git can show the same files in another way here
  return 'done';
}

// ---- factory release ---------------------------------------------------------------------------------
/** The branches of an issue that have saved work on origin, with its commit. With SAVED_WORK=local origin is only
 *  asked about work that this machine shared before. */
export const savedOnOrigin = (n: number, tips = sharing() || recordOf(n) ? savedTips() : null): { branch: string; tip: string }[] =>
  prefixes().flatMap((p) => { const tip = tips?.get(p + n); return tip ? [{ branch: p + n, tip }] : []; });
/** Says on the issue that nothing saved for it before counts any more, when something was. TEXT: why, for the human.
 *  False when it could not be said. */
export function voidSaved(n: number, text: string): boolean {
  const marks = marksOf(n);
  const last = marks?.at(-1)?.what;
  const shared = sharing() || recordOf(n) !== null;
  if (!marks) return !shared;
  // An edited comment alone says nothing of saved work.
  if (last === 'released' || (marks.every((m) => m.what === 'edited') && !recordOf(n) && !savedOnOrigin(n).length)) return true;
  const file = path.join(tempDir('factory-saved'), 'comment.md');
  fs.writeFileSync(file, `${savedMarker('released')}\n${text}\n`);
  return commentOn(n, file);
}
/** The work is in its pull request: nothing of it stays on origin, and no copy of it counts. */
export function finishSaved(n: number, pr: string): void {
  const rec = recordOf(n);
  if (rec && !rec.done && !voidSaved(n, `The pull request ${pr} holds this work. Its saved copy on origin is removed.`)) log(`could not say on #${n} that its saved work is finished`);
  dropSaved(n);
}
/** Starting over: nothing of the saved work stays on origin, whoever saved it. */
export function releaseSaved(n: number): void {
  for (const { branch, tip } of savedOnOrigin(n)) if (!deleteRef(branch, tip)) log(`could not delete ${savedRef(branch)} on origin`);
  if (recordOf(n)) dropSaved(n);
}
/** Frees the claim of a machine that is gone; in words why not, or ''. */
export function releaseClaim(n: number): string {
  const [at] = savedOnOrigin(n, savedTips());
  if (!at) return `origin has no saved work of #${n}`;
  const source = named(n, at.tip);
  if (source.is === 'unknown') return 'GitHub could not be asked who put its saved work on origin';
  if (source.is === 'kept') return 'the work went on after it was shared, and is only on the machine that handed it back: what origin has is older';
  if (source.is !== 'named') return `its saved work on origin counts for nothing: ${source.is === 'not' ? source.why : 'it was finished or released'}`;
  if (!fetchCommit(at.tip)) return 'its saved work could not be fetched from origin';
  if (!claimedBy(at.tip)) return `the saved work of #${n} is not claimed: any machine can continue it`;
  const elsewhere = pushProblem();
  if (elsewhere) return `nothing is pushed: ${elsewhere}`;
  return freeClaim(n, at.branch, at.tip) ? '' : 'the claim could not be freed: it moved, or origin cannot be reached';
}
