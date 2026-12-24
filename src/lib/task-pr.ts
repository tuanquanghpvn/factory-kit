// The pull request of a task's issue, and whether its work is on the branch that the issue is for: merged there, or into
// another branch that was merged there afterwards (a stack), or by a pull request of a person that closes the issue.
import { ghJson, isFactoryBranch, prsOfBranch, type Issue, type PullRequest } from './github.ts';
import { block, handoffField } from './issues.ts';
import { branchOf } from './kinds.ts';

type Pr = Pick<PullRequest, 'number' | 'url' | 'state' | 'baseRefName' | 'mergedAt'>;
const FIELDS = ['number', 'url', 'state', 'baseRefName', 'mergedAt'] as const;
/** Where the pull requests are read from; null when GitHub could not be asked. */
export interface Prs {
  ofBranch(branch: string): Pr[] | null;      // oldest first
  closing(issueUrl: string): Pr[] | null;     // the merged ones that close this issue
}
const LIMIT = 1000;
/** All of them with one call, for many tasks. */
export function allPrs(): Prs | null {
  const list = ghJson<Pick<PullRequest, (typeof FIELDS)[number] | 'headRefName' | 'isCrossRepository' | 'closingIssuesReferences'>[]>(['pr', 'list', '--state', 'all',
    '--limit', String(LIMIT), '--json', [...FIELDS, 'headRefName', 'isCrossRepository', 'closingIssuesReferences'].join(',')])?.sort((a, b) => a.number - b.number);
  return list ? {
    ofBranch(branch) {
      const own = list.filter((p) => !p.isCrossRepository && p.headRefName === branch);
      return own.length || list.length < LIMIT ? own : prsOfBranch(branch, FIELDS);
    },
    closing: (url) => list.filter((p) => p.state === 'MERGED' && p.closingIssuesReferences.some((i) => i.url === url)),
  } : null;
}
const oneByOne: Prs = { ofBranch: (branch) => prsOfBranch(branch, FIELDS), closing: (url) => allPrs()?.closing(url) ?? null };

/** elsewhere: merged, but into BASE and not from there into WANTED; waits: BASE has an open pull request itself.
 *  unread: GitHub could not be asked. */
export interface TaskPr { state: 'none' | 'open' | 'closed' | 'elsewhere' | 'merged' | 'unread'; branch: string; url: string; base: string; wanted: string; mergedAt: string; waits: boolean }
export const mergedInto = (pr: TaskPr): string => `was merged into \`${pr.base}\`, not ${pr.wanted ? `\`${pr.wanted}\`` : 'the trunk'}`;

export function taskPr(issue: Pick<Issue, 'number' | 'body' | 'state' | 'url'>, prs: Prs = oneByOne): TaskPr {
  const branch = branchOf('feature', issue.number);
  const wanted = handoffField('base_branch', block('handoff', issue.body ?? ''));
  const none: TaskPr = { state: 'none', branch, url: '', base: '', wanted, mergedAt: '', waits: false };
  const pr = prs.ofBranch(branch);
  if (!pr) return { ...none, state: 'unread' };
  const last = pr.at(-1);
  // A person may have finished it on a branch of their own.
  const byHand = issue.state !== 'OPEN' && last?.state !== 'MERGED' ? prs.closing(issue.url) : [];
  if (!byHand) return { ...none, state: 'unread' };
  for (const p of last?.state === 'MERGED' ? [last] : byHand) {
    const at = arrived(p, wanted, prs, new Set());
    if (at === null) return { ...none, state: 'unread' };
    if (at) return { ...none, state: 'merged', url: p.url, base: p.baseRefName, mergedAt: at };
  }
  if (!last) return none;
  return { ...none, state: last.state === 'OPEN' ? 'open' : last.state === 'CLOSED' ? 'closed' : 'elsewhere', url: last.url, base: last.baseRefName, mergedAt: last.mergedAt ?? '',
    waits: last.state === 'MERGED' && prs.ofBranch(last.baseRefName)?.at(-1)?.state === 'OPEN' };
}
/** When a merged pull request reached WANTED, '' when it did not, null when GitHub could not be asked. An issue that
 *  names no branch: any that is not one of the factory's. */
function arrived(pr: Pr, wanted: string, prs: Prs, seen: Set<string>): string | null {
  const base = pr.baseRefName;
  if (wanted ? base === wanted : !isFactoryBranch(base)) return pr.mergedAt ?? '';
  if (seen.has(base)) return '';
  seen.add(base);
  const next = prs.ofBranch(base);
  if (!next) return null;
  for (const p of next.filter((x) => x.state === 'MERGED' && (x.mergedAt ?? '') >= (pr.mergedAt ?? ''))) {
    const at = arrived(p, wanted, prs, seen);
    if (at !== '') return at;
  }
  return '';
}
