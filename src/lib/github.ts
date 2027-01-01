// GitHub: every call goes through gh.
import { die, exit } from './io.ts';
import { run, type RunOptions } from './proc.ts';
import { parseJson } from './files.ts';
import { branchOf, kindOfBranch } from './kinds.ts';
import { kit, labelNames, labelNow } from './kit.ts';

export interface Named { name: string }
export interface Login { login: string }
export interface Comment { id: string; author: Login | null; body: string | null; createdAt: string; includesCreatedEdit?: boolean; authorAssociation?: string }
export interface Issue {
  number: number; title: string; body: string | null; url: string; state: string; createdAt: string; updatedAt: string;
  author: Login | null; labels: Named[]; comments: Comment[];
}
export interface PullRequest {
  number: number; url: string; title: string; body: string | null; state: 'OPEN' | 'CLOSED' | 'MERGED'; isDraft: boolean;
  headRefName: string; headRefOid: string; baseRefName: string; isCrossRepository: boolean;
  author: Login | null; labels: Named[]; createdAt: string; mergedAt: string | null; closedAt: string | null;
  autoMergeRequest?: object | null; closingIssuesReferences: { url: string }[];
}

/** The output of gh, or null when it failed (its message is shown unless told otherwise). */
export function gh(args: readonly string[], options: RunOptions = {}): string | null {
  const r = run('gh', args, options);
  return r.code === 0 ? r.stdout : null;
}
/** Whether GitHub says that there is no such issue or pull request; false also when it does not answer. */
export function isGone(kind: 'issue' | 'pr', n: number): boolean {
  const r = run('gh', [kind, 'view', String(n), '--json', 'number'], { stderr: 'keep' });
  return r.code !== 0 && /could not resolve to an? (?:issue|pull ?request)/i.test(r.stderr);
}
/** As gh, for a call that must work: the command ends when it does not. */
export function ghMust(args: readonly string[], options: RunOptions = {}): string {
  return gh(args, options) ?? exit(1);
}
const quiet: RunOptions = { stderr: 'drop' };
export const ghJson = <T>(args: readonly string[], options: RunOptions = quiet): T | null => parseJson<T>(gh(args, options));

type Listed<K extends keyof Issue> = Pick<Issue, K>[];
/** The open issues with a label, oldest first; null when GitHub could not be asked. */
export function issuesWithLabel<K extends keyof Issue>(label: string, fields: readonly K[], options: RunOptions = quiet): Listed<K | 'number' | 'createdAt'> | null {
  const list = ghJson<Listed<K | 'number' | 'createdAt'>>(['issue', 'list', '--state', 'open', '--label', label, '--limit', '100',
    '--json', [...new Set(['number', 'createdAt', ...fields])].join(',')], options);
  return list?.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0)) ?? null;
}
export const issueNumbers = (label: string): number[] => (issuesWithLabel(label, []) ?? []).map((i) => i.number);
/** As issuesWithLabel, for what only shows how things are: before the loop, a run or a batch has moved the repository to
 *  the label names of now, also the issues with the old name. Their labels come with the names of now. */
export function issuesShown<K extends keyof Issue>(label: string, fields: readonly K[], options: RunOptions = quiet): Listed<K | 'number' | 'createdAt' | 'labels'> | null {
  const lists = labelNames(label).map((name) => issuesWithLabel(name, [...fields, 'labels'], options));
  if (lists.includes(null)) return null;
  const all = lists.flatMap((l) => l ?? []).map((i) => ({ ...i, labels: i.labels.map((l) => ({ ...l, name: labelNow(l.name) })) }));
  return [...new Map(all.map((i) => [i.number, i])).values()];
}

export const viewIssue = <K extends keyof Issue>(n: number | string, fields: readonly K[], options?: RunOptions): Pick<Issue, K> | null =>
  ghJson(['issue', 'view', String(n), '--json', fields.join(',')], options);
export const viewPr = <K extends keyof PullRequest>(n: number | string, fields: readonly K[], options?: RunOptions): Pick<PullRequest, K> | null =>
  ghJson(['pr', 'view', String(n), '--json', fields.join(',')], options);
/** The pull requests of a branch of this repository, open or not, oldest first: a fork can have a branch of the
 *  same name. Null when GitHub could not be asked. */
export function prsOfBranch<K extends keyof PullRequest>(branch: string, fields: readonly K[]): Pick<PullRequest, K | 'number'>[] | null {
  const list = ghJson<Pick<PullRequest, K | 'number' | 'isCrossRepository'>[]>(['pr', 'list', '--head', branch, '--state', 'all',
    '--json', [...new Set(['number', 'isCrossRepository', ...fields])].join(',')]);
  return list?.filter((p) => !p.isCrossRepository).sort((a, b) => a.number - b.number) ?? null;
}
/** The last of them; null without one, undefined when GitHub could not be asked. */
export function prOfBranch<K extends keyof PullRequest>(branch: string, fields: readonly K[]): Pick<PullRequest, K | 'number'> | null | undefined {
  const list = prsOfBranch(branch, fields);
  return list ? list.at(-1) ?? null : undefined;
}
export const hasLabel = (item: { labels: Named[] }, label: string): boolean => item.labels.some((l) => l.name === label);

/** Swaps an issue's label; false when GitHub refused. */
export const setLabel = (issue: number | string, remove: string | readonly string[], add: string): boolean =>
  gh(['issue', 'edit', String(issue), ...[remove].flat().flatMap((l) => ['--remove-label', l]), '--add-label', add]) !== null;
/** Takes labels off an issue; false when GitHub refused. */
export const unlabel = (issue: number | string, ...labels: string[]): boolean =>
  gh(['issue', 'edit', String(issue), ...labels.flatMap((l) => ['--remove-label', l])]) !== null;
export const commentOn = (issue: number | string, bodyFile: string): boolean => gh(['issue', 'comment', String(issue), '--body-file', bodyFile]) !== null;

export const me = (): string => ghJson<Login>(['api', 'user'], { stderr: 'show' })?.login ?? die('could not read who gh is signed in as');
// gh repo view goes by the current folder only, also with GH_REPO.
export const repoName = (): string => kit.remote || (ghJson<{ nameWithOwner: string }>(['repo', 'view', '--json', 'nameWithOwner'], { stderr: 'show' })?.nameWithOwner ?? exit(1));
export const repoVisibility = (): string => ghJson<{ visibility?: string }>(['repo', 'view', ...(kit.remote ? [kit.remote] : []), '--json', 'visibility'], { stderr: 'show' })?.visibility || 'UNKNOWN';

export interface Edit { by: string; at: string; title: string; body: string }
/** The last edit of the issue body, with the title and the body: who ('' when never edited, or when GitHub names nobody)
 *  and when ('' when never edited). Null when it cannot be read. */
export function issueEdit(issue: number | string): Edit | null {
  const [owner, name] = repoName().split('/') as [string, string];
  const r = ghJson<{ data: { repository: { issue: { editor: Login | null; lastEditedAt?: string | null; title?: string | null; body?: string | null } } } }>(['api', 'graphql',
    '-f', 'query=query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){issue(number:$n){editor{login} lastEditedAt title body}}}',
    '-f', `o=${owner}`, '-f', `r=${name}`, '-F', `n=${issue}`], { stderr: 'show' });
  const found = r?.data?.repository?.issue;
  return found ? { by: found.editor?.login ?? '', at: found.lastEditedAt ?? '', title: found.title ?? '', body: found.body ?? '' } : null;
}
/** Who last edited a comment on an issue or a pull request, or a review (its GraphQL id); '' when GitHub names nobody,
 *  null when it cannot be read. */
export function commentEditor(id: string): string | null {
  const r = ghJson<{ data: { node: { editor?: Login | null } | null } }>(['api', 'graphql',
    '-f', 'query=query($id:ID!){node(id:$id){... on Comment{editor{login}}}}', '-f', `id=${id}`], { stderr: 'show' });
  const node = r?.data?.node;
  return node && typeof node === 'object' ? (node.editor?.login ?? '') : null;
}

export interface IssueEvent { id?: number; event: string; label?: Named; actor: Login | null; created_at: string }
/** The JSON arrays that gh api --paginate prints one after the other, as one. */
export function pages<T>(args: readonly string[], options: RunOptions = {}): T[] | null {
  const text = gh(['api', ...args, '--paginate'], options);
  if (text === null) return null;
  const found: T[] = [];
  let depth = 0, from = 0, inText = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inText) { if (c === '\\') i++; else if (c === '"') inText = false; }
    else if (c === '"') inText = true;
    else if (c === '[' || c === '{') { if (depth++ === 0) from = i; }
    else if ((c === ']' || c === '}') && --depth === 0) {
      const page = parseJson<T[]>(text.slice(from, i + 1));
      if (!Array.isArray(page)) return null;
      found.push(...page);
    }
  }
  return found;
}
/** What happened to an issue or pull request, the first one first; null when GitHub cannot be asked. */
export const issueEvents = (issue: number | string): IssueEvent[] | null => pages<IssueEvent>([`repos/${repoName()}/issues/${issue}/events`]);
/** When a label that WHICH accepts last came on, '' when none did; null when GitHub cannot be asked. REPO: owner/name. */
export function labeledAt(repo: string, issue: number, which: (label: string) => boolean): string | null {
  const events = pages<IssueEvent>([`repos/${repo}/issues/${issue}/events`]);
  return events && (events.findLast((e) => e.event === 'labeled' && which(nameIn(e)) && !isMove(events, e))?.created_at ?? '');
}
const nameIn = (e: IssueEvent): string => labelNow(e.label?.name ?? '');
export const isLabeled = (e: IssueEvent, label: string): boolean => e.event === 'labeled' && nameIn(e) === label;
/** The new name came on while the old one was there: renameLabels did that, and nobody asked for anything by it. */
function isMove(events: readonly IssueEvent[], e: IssueEvent): boolean {
  const before = events.slice(0, events.indexOf(e)).findLast((x) => ['labeled', 'unlabeled'].includes(x.event) && nameIn(x) === nameIn(e));
  return before?.event === 'labeled' && before.label?.name !== e.label?.name;
}
/** The events that put a label on, without its move to a new name. */
export const cameOn = (events: readonly IssueEvent[], label: string): IssueEvent[] => events.filter((e) => isLabeled(e, label) && !isMove(events, e));
/** The latest time a label was added, and by whom; null when it never was. The command ends when GitHub
 *  cannot be asked: that is not the same as nobody. */
export function lastLabeled(issue: number | string, label: string): { by: string; at: string } | null {
  const e = cameOn(issueEvents(issue) ?? exit(1), label).at(-1);
  return e ? { by: e.actor?.login ?? '', at: e.created_at } : null;
}

/** As issueEvents, for one that must not end the command: GitHub can be away. */
export const eventsOf = (issue: number | string): IssueEvent[] | null => pages<IssueEvent>([`repos/{owner}/{repo}/issues/${issue}/events`], quiet);
/** When a label came on and went off, the first one first; null when GitHub cannot be asked. */
export const labelEvents = (issue: number | string, label: string): IssueEvent[] | null =>
  eventsOf(issue)?.filter((e) => ['labeled', 'unlabeled'].includes(e.event) && nameIn(e) === label) ?? null;
/** The id of the latest event that added a label, null when there was none, undefined when GitHub
 *  could not be asked. */
export function lastLabelEvent(issue: number | string, label: string): number | null | undefined {
  const events = labelEvents(issue, label);
  return events ? (events.findLast((x) => x.event === 'labeled')?.id ?? null) : undefined;
}

export const isFactoryBranch = (branch: string): boolean => kindOfBranch(branch) !== undefined;
/** The issue that a branch of the factory is for; null for any other branch. */
export function factoryIssueOf(branch: string): number | null {
  const kind = kindOfBranch(branch);
  const issue = kind ? branch.slice(branchOf(kind, '').length) : '';
  return /^[0-9]+$/.test(issue) ? Number(issue) : null;
}
/** The issue that the factory opened a pull request for; null for one that it did not open. */
export const issueOfPr = (p: Pick<PullRequest, 'headRefName' | 'isCrossRepository'>): number | null => (p.isCrossRepository ? null : factoryIssueOf(p.headRefName));

/** N may be an issue or the factory's pull request for it (they share GitHub's numbering): the
 *  issue's number; null for a pull request that the factory did not open. */
export function resolveIssueNumber(n: string): string | null {
  const head = viewPr(n, ['headRefName'])?.headRefName;
  if (!head) return n;
  const issue = factoryIssueOf(head);
  return issue === null ? null : String(issue);
}
