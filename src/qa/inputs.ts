// What QA collects before the plan: which pull requests, and for each what was asked for and what changed.
import fs from 'node:fs';
import path from 'node:path';
import { approvedIssue } from '../code-review/subject.ts';
import { signedIn } from '../lib/accounts.ts';
import { config } from '../lib/config.ts';
import { parseContract } from '../lib/contracts.ts';
import { now, readText, remove, utc, writeAtomic } from '../lib/files.ts';
import { gh, ghJson, isGone, issueOfPr, type Comment, type Named } from '../lib/github.ts';
import { die, log } from '../lib/io.ts';
import { block, hasBlock, mdSection } from '../lib/issues.ts';
import { defaultBaseBranch, inData, kit } from '../lib/kit.ts';
import { git, gitOk } from '../lib/proc.ts';
import { revertedPrs, type Commit } from '../lib/reverts.ts';
import { linesOf } from '../lib/text.ts';
import { markersIn } from './marker.ts';
import type { Carried, Input } from './plan.ts';
import { outcomeWithLabel } from './result.ts';
import { select, type Merged } from './select.ts';
import { inSession, newSession, save, type Session } from './session.ts';

const FIELDS = 'number,title,body,url,author,mergedAt,mergeCommit,labels,headRefName,headRefOid,baseRefName,isCrossRepository';
const MOST = 1000;

// ---- from when -------------------------------------------------------------------------------
const sinceFile = (): string => inData('qa', 'since');
/** DATE as a time, stored for the next time. */
export function storeSince(date: string): void {
  const at = /^\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z)?$/.test(date) ? Date.parse(date) : NaN;
  if (Number.isNaN(at) || at / 1000 > now()) die('--since needs a day that is over, as YYYY-MM-DD');
  writeAtomic(sinceFile(), `${utc(Math.floor(at / 1000))}\n`);
}
/** That of --since, else the last release, else the newest tag. */
function startingPoint(): string {
  const stored = readText(sinceFile())?.trim();
  if (stored) return stored;
  const release = ghJson<{ published_at?: string }>(['api', 'repos/{owner}/{repo}/releases/latest'])?.published_at;
  const tag = release ? null : git(['for-each-ref', '--sort=-creatordate', '--count=1', '--format=%(creatordate:unix)', 'refs/tags']);
  const at = release ?? (tag ? utc(Number(tag)) : die('there is no release and no tag to start from: say since which day, with --since YYYY-MM-DD'));
  writeAtomic(sinceFile(), `${at}\n`);
  log(`starting point: ${at} (${release ? 'the latest release' : 'the newest tag'}); --since changes it`);
  return at;
}
export const readSince = (): string | null => readText(sinceFile())?.trim() || null;

// ---- the merged pull requests ------------------------------------------------------------------
export const baseBranch = (): string => config.BASE_BRANCH || defaultBaseBranch();
/** The base branch as it is on GitHub now; its commit. */
export function fetchBase(base: string): string {
  if (!gitOk(['fetch', '-q', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`], kit.repo)) die(`could not fetch ${base} from origin`);
  return git(['rev-parse', `refs/remotes/origin/${base}`], kit.repo) ?? die(`origin has no ${base}`);
}
function mergedSince(base: string, since: string): Merged[] {
  const found = ghJson<Merged[]>(['pr', 'list', '--state', 'merged', '--base', base, '--search', `merged:>=${since}`, '--limit', String(MOST), '--json', FIELDS], {}) ?? die('GitHub did not list the merged pull requests');
  if (found.length === MOST) log(`only ${MOST} merged pull requests were read: set a later starting point with --since`);
  return found.filter((p) => p.baseRefName === base && p.mergedAt && p.mergedAt >= since);
}
export function viewMerged(n: number, base: string): Merged | string {
  const p = ghJson<Merged & { state: string }>(['pr', 'view', String(n), '--json', `${FIELDS},state`]);
  if (!p) return `#${n} is not a pull request that can be read`;
  if (p.state !== 'MERGED') return `#${n} is not merged`;
  return p.baseRefName === base ? p : `#${n} was merged into ${p.baseRefName}, not into ${base}`;
}

/** The commit and the one before it, when the whole pull request is that one commit; null for one that was rebased. */
export function commitOf(p: Merged): { from: string; to: string; merge: boolean } | null {
  const to = p.mergeCommit?.oid ?? '';
  const [parents = '', subject = ''] = (to && git(['log', '-1', '--format=%P%n%s', to], kit.repo))?.split('\n') ?? [];
  const merge = parents.includes(' ');
  return parents && (merge || new RegExp(`#${p.number}\\b`).test(subject)) ? { from: parents.split(' ')[0]!, to, merge } : null;
}
const changes = (p: Merged, ...how: string[]): string | null => {
  const c = commitOf(p);
  if (c) return git(['diff', ...how, c.from, c.to], kit.repo);
  return gh(['pr', 'diff', String(p.number), ...how], { stderr: 'drop' });
};
/** Null when they cannot be read. */
const filesOf = (p: Merged): string[] | null => { const names = changes(p, '--name-only'); return names === null ? null : linesOf(names).filter(Boolean); };

/** For each of NUMBERS: those of ALL that were merged later and changed the same files, or whose files cannot be read. */
export function laterOnSameFiles(numbers: readonly number[], all: readonly Merged[], reverted: ReadonlySet<number>): Record<string, number[]> {
  const files = new Map<number, string[] | null>();
  const of = (p: Merged): string[] | null => {
    if (!files.has(p.number)) { files.set(p.number, filesOf(p)); if (!files.get(p.number)) log(`#${p.number}: its files cannot be read, so it counts as one that changed the same files`); }
    return files.get(p.number)!;
  };
  const meet = (p: Merged, q: Merged): boolean => { const [a, b] = [of(p), of(q)]; return !a || !b || a.some((f) => b.includes(f)); };
  return Object.fromEntries(all.filter((p) => numbers.includes(p.number)).map((p) => [p.number,
    all.filter((q) => q.number !== p.number && q.mergedAt >= p.mergedAt && !reverted.has(q.number) && meet(p, q)).map((q) => q.number)]));
}
/** For a commit: the one of the base branch itself that brought it there. That is the merge commit of its pull request,
 *  or the commit itself. */
function broughtBy(base: string): (sha: string) => string {
  const commits = (...how: string[]): string[] => linesOf(git(['rev-list', ...how], kit.repo) ?? '');
  const own = new Set(commits('--first-parent', `refs/remotes/origin/${base}`));
  return (sha) => (own.has(sha) ? sha : commits('--ancestry-path', `${sha}..refs/remotes/origin/${base}`).findLast((c) => own.has(c)) ?? sha);
}
/** All that was merged since then, and the numbers of those that were reverted. */
export function mergedAndReverted(base: string, since: string): { all: Merged[]; reverted: Set<number> } {
  const all = mergedSince(base, since);
  const of = broughtBy(base);
  const commits = (git(['log', '--grep=This reverts commit', '--format=%H%n%B%x00', `refs/remotes/origin/${base}`], kit.repo) ?? '')
    .split('\0').map((t) => t.trim()).filter(Boolean).map((t): Commit => ({ sha: t.slice(0, 40), message: t.slice(41), in: of(t.slice(0, 40)) }));
  return { all, reverted: revertedPrs(all, commits) };
}

// ---- what was asked for ------------------------------------------------------------------------
interface Asked { kind: Input['kind']; approved: string[]; text: string; finds: number[] }
/** Without what stands in N something would be left out silently. One that does not exist says nothing. */
function noAnswer(kind: 'issue' | 'pr', n: number, what: string): null {
  if (!isGone(kind, n)) die(`GitHub did not show #${n}, ${what}: try again`);
  log(`#${n}, ${what}, does not exist`);
  return null;
}
/** What a person approved in its factory issue. Nothing when somebody changed it since. */
function asked(issue: number | null): Asked {
  const nothing: Asked = { kind: null, approved: [], text: '', finds: [] };
  const found = issue === null ? null : approvedIssue(String(issue), () => noAnswer('issue', issue, 'which says what was approved'));
  if (!found || found.kind !== 'feature' && found.kind !== 'bug') return nothing;
  const { body, kind } = found;
  const text = block(kind === 'bug' ? 'bug' : 'spec', body);
  if (kind === 'bug') {
    const expected = mdSection('Expected behavior', text);
    const line = linesOf(text).map((l) => /^Found by QA in ((?:#\d+(?:, )?)+)\s*$/.exec(l)?.[1]).find(Boolean) ?? '';
    return { kind, approved: expected ? [expected] : [], text, finds: [...new Set([...line.matchAll(/#(\d+)/g)].map((m) => Number(m[1])))] };
  }
  const yaml = hasBlock('contract', body) ? linesOf(block('contract', body)).filter((l) => !l.startsWith('```')).join('\n') : '';
  return { kind, approved: yaml ? parseContract(yaml, 'the task contract').contract?.acceptance ?? [] : [], text, finds: [] };
}
/** The criteria of #FROM that did not pass, while QA has it open. */
function carriedFrom(from: number): Carried[] {
  const p = ghJson<{ labels: Named[]; comments: Comment[] }>(['pr', 'view', String(from), '--json', 'labels,comments']);
  if (!p) { noAnswer('pr', from, 'which one of the pull requests fixes'); return []; }
  const outcome = outcomeWithLabel(p.labels.map((l) => l.name));
  const last = outcome === 'failed' || outcome === 'manual' ? markersIn(p.comments).at(-1) : undefined;
  return last?.open.length ? [{ from, criteria: last.open }] : [];
}

function collect(s: Session, p: Merged): Input {
  const issue = issueOfPr(p);
  const { kind, approved, text, finds } = asked(issue);
  const folder = inSession(s, 'inputs', String(p.number));
  fs.mkdirSync(folder, { recursive: true });
  const put = (name: string, what: string): void => fs.writeFileSync(path.join(folder, name), what.endsWith('\n') ? what : `${what}\n`);
  put('pr.md', `# #${p.number} ${p.title}\n\nBy ${p.author?.login ?? 'nobody any more'}, merged ${p.mergedAt} as ${p.mergeCommit?.oid ?? '?'}\n\n${p.body ?? ''}`);
  put('change.diff', changes(p) ?? '(the diff cannot be read)');
  if (text) put('approved.md', text);
  return {
    number: p.number, title: p.title, url: p.url, author: p.author?.login ?? '', mergedAt: p.mergedAt, sha: p.mergeCommit?.oid ?? '',
    issue, kind, approved, approvedText: text && path.join(folder, 'approved.md'), carried: finds.filter((n) => n !== p.number).flatMap(carriedFrom), files: filesOf(p) ?? [], folder,
  };
}

export interface Wanted { numbers: number[]; everyone: boolean }
/** Selects, and makes a session of it; null when there is nothing to test. What is open is printed in both cases. */
export function prepare({ numbers, everyone }: Wanted): { session: Session | null; shown: object } {
  const base = baseBranch();
  const sha = fetchBase(base);
  const since = startingPoint();
  const named = numbers.map((n) => viewMerged(n, base));
  const refused = named.filter((p) => typeof p === 'string');
  if (refused.length) die(refused.join('\n'));
  const own = named.filter((p) => typeof p !== 'string');
  // What was merged after an older one that was named counts for it too.
  const { all, reverted } = mergedAndReverted(base, own.map((p) => p.mergedAt).concat(since).sort()[0]!);
  const known = [...new Map([...all, ...own].map((p) => [p.number, p])).values()];
  const chosen = select(known.filter((p) => p.mergedAt >= since || numbers.includes(p.number)),
    { mine: [signedIn(), config.FACTORY_ACCOUNT].filter(Boolean), everyone, numbers, reverted });
  const open = chosen.open.map((p) => ({ number: p.number, title: p.title, outcome: outcomeWithLabel(p.labels.map((l) => l.name))! }));
  const rest = { since, base, others_untested: chosen.others, reverted: chosen.reverted, open_from_earlier: open };
  if (!chosen.taken.length) return { session: null, shown: { session: null, ...rest, pull_requests: [] } };
  const s = newSession({
    base, sha, since, everyone, inputs: [], open, others: chosen.others, reverted: chosen.reverted,
    later: laterOnSameFiles([...chosen.taken, ...chosen.open].map((p) => p.number), known, reverted),
  });
  try { s.inputs = chosen.taken.map((p) => collect(s, p)); } catch (e) { remove(inSession(s)); throw e; }
  save(s);
  return { session: s, shown: { session: s.id, folder: inSession(s), ...rest, later_on_same_files: s.later, pull_requests: s.inputs } };
}
