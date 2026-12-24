// The factory's own ref on origin for saved work, refs/factory/saved/<branch>, and what this machine
// knows of it (SAVED_WORK=remote).
//
// Each change of hands is one commit on the ref, a child of the one before: saved, claimed by a run,
// claim freed. So every push is an ordinary one, without force, and of two machines that push at once
// one is refused. Deleting it uses a lease on the commit this machine last saw. It is no branch: no pull
// request shows it, and an ordinary clone or fetch does not bring it.
import { config } from './config.ts';
import { names, readJson, remove, writeJson } from './files.ts';
import { ghJson } from './github.ts';
import { log } from './io.ts';
import { inData, kit, placeOfUrl, pushUrls } from './kit.ts';
import { git, gitOk, run, type RunOptions } from './proc.ts';

const PREFIX = 'refs/factory/saved/';
export const savedRef = (branch: string): string => PREFIX + branch;
export const sharing = (): boolean => config.SAVED_WORK === 'remote';

/** What this machine last pushed or took for an issue: <data>/saved/N.json. */
export interface SavedRecord {
  branch: string; commit: string;
  prev?: string;     // while a push goes on, or its end is not known: what the ref had before; '' for nothing
  pushed: boolean;   // the saved state here is the one in that commit; false: this machine has something newer
  saved?: string;    // the commit that a comment of the factory names; COMMIT can be a claim on it
  done?: boolean;    // the work is finished, and the ref still has to be deleted
}
const recordFile = (n: number | string): string => inData('saved', `${n}.json`);
export const recordOf = (n: number | string): SavedRecord | null => readJson<SavedRecord>(recordFile(n));
export const saveRecord = (n: number | string, rec: SavedRecord): void => writeJson(recordFile(n), rec);
/** The issues with a record. */
export const recorded = (): number[] => names(inData('saved')).flatMap((f) => { const m = /^([0-9]+)\.json$/.exec(f); return m ? [Number(m[1])] : []; });
/** Forgets the record, not the ref on origin. */
export function clearRecord(n: number | string): void {
  const rec = recordOf(n);
  remove(recordFile(n));
  if (rec) git(['update-ref', '-d', savedRef(rec.branch)], kit.repo);
}
/** The state here is newer than the one on origin. */
export function keptHere(n: number | string): void {
  const rec = recordOf(n);
  if (rec) saveRecord(n, { ...rec, pushed: false });
}
/** The ref is as this machine left it (or as it was before a push whose end is not known). */
export const isOurs = (rec: SavedRecord, tip: string): boolean => tip === rec.commit || (rec.prev !== undefined && tip === rec.prev);

const quiet: RunOptions = { stderr: 'drop', env: { GIT_TERMINAL_PROMPT: '0' } };
const inRepo = (args: readonly string[], options: RunOptions = quiet) => run('git', args, { ...options, cwd: kit.repo });

// ---- what origin has -------------------------------------------------------------------
let seen: { at: number; tips: Map<string, string> } | null = null;
/** The saved work on origin, branch to commit; null when origin cannot be read. Without FRESH an answer of
 *  the last 15 seconds will do. */
export function savedTips(fresh = true): Map<string, string> | null {
  if (!fresh && seen && Date.now() - seen.at < 15000) return seen.tips;
  const r = inRepo(['ls-remote', 'origin', `${PREFIX}*`]);
  if (r.code !== 0) return null;
  const tips = new Map(r.stdout.split('\n').flatMap((l) => {
    const [commit = '', ref = ''] = l.split('\t');
    return ref.startsWith(PREFIX) ? [[ref.slice(PREFIX.length), commit] as const] : [];
  }));
  seen = { at: Date.now(), tips };
  return tips;
}
const isHere = (commit: string): boolean => gitOk(['cat-file', '-e', `${commit}^{commit}`], kit.repo);
/** Gets a commit by its id, not what a ref has by now; git checks each new object. Nothing is checked out. */
export const fetchCommit = (commit: string): boolean => isHere(commit)
  || (inRepo(['-c', 'fetch.fsckObjects=true', 'fetch', '-q', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', 'origin', commit]).code === 0 && isHere(commit));
export const isAncestor = (older: string, newer: string): boolean => gitOk(['merge-base', '--is-ancestor', older, newer], kit.repo);
export const treeOf = (commit: string): string => git(['rev-parse', '-q', '--verify', `${commit}^{tree}`], kit.repo) ?? '';

/** A commit without fetching it, so that nobody can make a machine download something large; null when it cannot be read. */
function look(commit: string): { tree: string; parents: string[] } | null {
  if (isHere(commit)) {
    const [tree = '', parents = ''] = (git(['log', '-1', '--format=%T%n%P', commit], kit.repo) ?? '').split('\n');
    return tree ? { tree, parents: parents.split(' ').filter(Boolean) } : null;
  }
  const c = ghJson<{ tree?: { sha?: string }; parents?: { sha: string }[] }>(['api', `repos/{owner}/{repo}/git/commits/${commit}`]);
  return c?.tree?.sha && Array.isArray(c.parents) ? { tree: c.tree.sha, parents: c.parents.map((p) => p.sha) } : null;
}
/** TIP is the commit SAVED, or only claims of it and freed claims came after it: the same files, one after
 *  the other. Null when that cannot be read. */
export function holds(tip: string, saved: string): boolean | null {
  if (tip === saved) return true;
  const tree = look(saved)?.tree;
  if (!tree) return null;
  for (let at = tip, i = 0; i < 100; i++) {
    const c = look(at);
    if (!c) return null;
    if (c.tree !== tree || c.parents.length !== 1) return false;
    at = c.parents[0]!;
    if (at === saved) return true;
  }
  return false;
}

const CLAIMED = 'factory: claimed by run ';
/** The run that has claimed it; '' when it is free. */
export function claimedBy(tip: string): string {
  const subject = git(['log', '-1', '--format=%s', tip], kit.repo) ?? '';
  return subject.startsWith(CLAIMED) ? subject.slice(CLAIMED.length).replace(/[^\w-]/g, '').slice(0, 40) || 'unknown' : '';
}

export interface HostedRepo { visibility?: string; url?: string }
export const hostedRepo = (): HostedRepo | null => ghJson(['repo', 'view', '--json', 'visibility,url']);
/** Why nothing of saved work may be pushed: origin could be another repository than the one that GitHub was asked
 *  about. '' when it is that one. Asked before each push, since the address can change. With
 *  ALLOW_SAVED_WORK_ON_PUBLIC_REPO an SSH host of another name will do, when it has the same owner and name. */
export function pushProblem(repo = hostedRepo()): string {
  const place = placeOfUrl(repo?.url ?? '');
  if (!place) return 'GitHub did not say which repository this is';
  const [to = '', ...more] = pushUrls();
  const goes = placeOfUrl(to);
  const name = (p: string): string => p.slice(p.indexOf('/'));
  if (!more.length && (goes === place || (config.ALLOW_SAVED_WORK_ON_PUBLIC_REPO && goes && !/^https:/i.test(to) && name(goes) === name(place)))) return '';
  return `\`origin\` does not push to \`${place}\` alone (a host alias of the SSH configuration counts as another host)`;
}

// ---- changing it -----------------------------------------------------------------------
const WHO = { NAME: 'factory', EMAIL: 'factory@localhost' };
/** A commit of the factory's own; null when git refuses. */
export function commitTree(tree: string, parents: readonly string[], message: string): string | null {
  const env = Object.fromEntries(['AUTHOR', 'COMMITTER'].flatMap((w) => Object.entries(WHO).map(([k, v]) => [`GIT_${w}_${k}`, v])));
  const r = inRepo(['commit-tree', tree, ...parents.flatMap((p) => ['-p', p]), '-m', message], { stderr: 'show', env });
  return r.code === 0 ? r.stdout.trim() : null;
}
// Without the hooks of the repository: they are for pushes of its code.
const push = (...args: string[]): boolean => inRepo(['push', '-q', '--no-verify', ...args]).code === 0;

/** Moves the ref to COMMIT, a child of what it has, and records it. PUSHED: as in SavedRecord. moved:
 *  someone else was first; failed: origin cannot be reached or refuses. */
export function moveRef(n: number | string, branch: string, commit: string, pushed: boolean, saved = recordOf(n)?.saved): 'ok' | 'moved' | 'failed' {
  const before = recordOf(n);
  const prev = before?.commit ?? '';
  // Written first: a run that is killed right after the push still knows its own commit.
  const mine: SavedRecord = { branch, commit, pushed, ...(saved ? { saved } : {}) };
  saveRecord(n, { ...mine, prev });
  let tip: string | undefined = commit;
  if (!push('origin', `${commit}:${savedRef(branch)}`)) {
    const tips = savedTips();
    if (!tips) return 'failed';   // not known whether it arrived: prev stays
    tip = tips.get(branch);
  }
  if (tip === commit) {
    saveRecord(n, mine);
    git(['update-ref', savedRef(branch), commit], kit.repo);   // keeps its objects here
    return 'ok';
  }
  if (before) saveRecord(n, before);
  else clearRecord(n);
  return (tip ?? '') === prev ? 'failed' : 'moved';
}
/** Claims the saved work of an issue for RUN, before it goes on. none: there is none on origin. */
export function claimSaved(n: number | string, runId: string): 'none' | 'ok' | 'moved' | 'failed' {
  const rec = recordOf(n);
  if (!rec || rec.done) return 'none';
  const claim = commitTree(treeOf(rec.commit), [rec.commit], CLAIMED + runId);
  return claim ? moveRef(n, rec.branch, claim, rec.pushed) : 'failed';
}
/** Frees a claim: the work as it was saved can go on anywhere. */
export function freeClaim(n: number | string, branch: string, tip: string): boolean {
  const freed = commitTree(treeOf(tip), [tip], `factory: claim on #${n} freed`);
  if (!freed || !push('origin', `${freed}:${savedRef(branch)}`)) return false;
  const rec = recordOf(n);
  if (rec && isOurs(rec, tip)) {
    const { prev: _, ...known } = rec;
    saveRecord(n, { ...known, commit: freed });
  }
  return true;
}
/** Deletes the ref when it still has COMMIT. True when it is gone, or someone else's by now. */
export function deleteRef(branch: string, commit: string): boolean {
  const ref = savedRef(branch);
  if (push(`--force-with-lease=${ref}:${commit}`, 'origin', `:${ref}`)) return true;
  const tips = savedTips();
  return tips !== null && tips.get(branch) !== commit;
}
/** Deletes what this machine left there, also when the end of its last push is not known. */
export function deleteOurs(rec: SavedRecord): boolean {
  if (rec.prev === undefined) return deleteRef(rec.branch, rec.commit);
  const tips = savedTips();
  const tip = tips?.get(rec.branch) ?? '';
  return tips !== null && (!tip || !isOurs(rec, tip) || deleteRef(rec.branch, tip));
}
/** The work of an issue is finished, or may not be continued: nothing of it stays on origin. When origin
 *  cannot be reached a later run deletes it (settleSaved). */
export function dropSaved(n: number | string): void {
  const rec = recordOf(n);
  if (!rec) return;
  saveRecord(n, { ...rec, done: true });
  if (deleteOurs(rec)) clearRecord(n);
  else log(`could not delete ${savedRef(rec.branch)} on origin: a later run tries again`);
}
