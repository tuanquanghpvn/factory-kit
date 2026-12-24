// Where a project stands, from GitHub alone: its tracking issue (label factory:project) holds the approved
// document, and the issue of each task names the project and the task in its handoff block. Every machine reads the same.
import { allowed, isFactoryAccount, knowAccounts } from '../lib/accounts.ts';
import { notOurs } from '../lib/approval.ts';
import { contractYaml, type Contract } from '../lib/contracts.ts';
import { hasLabel, issuesWithLabel, viewIssue, type Issue } from '../lib/github.ts';
import { die } from '../lib/io.ts';
import { block, contentHash, handoffField, hasBlock } from '../lib/issues.ts';
import { fcmd, LABEL } from '../lib/kit.ts';
import { featureIssues, lastPr, taskPr, type TaskIssue, type TaskPr } from '../lib/queue.ts';
import { cleanControls, linesOf, plural } from '../lib/text.ts';
import { readProject, type Milestone, type Project } from './document.ts';

/** to_start: no issue of the milestone is there, and the one before is merged. incomplete: some are missing. stuck: one
 *  was closed without a merge, or two issues build the same task. invalid: the document does not count. */
export type Stage = 'to_start' | 'incomplete' | 'running' | 'stuck' | 'finished' | 'invalid';
export interface ProjectTask { id: string; goal: string; issue: number | null; url: string; state: 'none' | 'building' | 'review' | 'merged' | 'dropped' }
export interface ProjectState {
  issue: number; title: string; url: string; stage: Stage;
  milestone: number; milestones: number; milestone_title: string;   // the one that runs or can start, and how many there are
  tasks: ProjectTask[]; why: string; since: string;
}
export const TRACKED = ['number', 'title', 'url', 'body', 'state', 'createdAt', 'updatedAt', 'author', 'labels'] as const;
export type Tracked = Pick<Issue, (typeof TRACKED)[number]>;

/** The document in a tracking issue. */
export const documentOf = (body: string): string => block('project', body);
/** The approved project, or why its text does not count. */
export function approvedProject(issue: Tracked): Project | string {
  const body = issue.body ?? '';
  if (!hasBlock('project', body)) return 'it has no document of a project';
  if (contentHash('project', body) !== handoffField('content_sha256', block('handoff', body))) {
    return `its document was edited by hand after it was approved: change it with ${fcmd('project')} revise ${issue.number}`;
  }
  const { project, errors } = readProject(documentOf(body));
  return notOurs(issue.number, issue) ?? project ?? `its document is not valid: ${errors[0]}`;
}

/** Written by someone who decides, or by the factory. */
export function isOurs(i: Pick<Issue, 'author'>): boolean {
  knowAccounts();
  const login = i.author?.login ?? '';
  return allowed(login) || isFactoryAccount(login);
}
/** The issues that belong to project N. */
export function childrenOf(n: number, issues: readonly TaskIssue[]): TaskIssue[] {
  return issues.filter((i) => isOurs(i) && handoffField('project', block('handoff', i.body ?? '')) === String(n));
}
export const taskIdOf = (i: Pick<TaskIssue, 'body'>): string => handoffField('task_id', block('handoff', i.body ?? ''));
/** The issue carries this very contract. */
export const carries = (i: Pick<TaskIssue, 'body'>, contract: Contract): boolean =>
  linesOf(block('contract', i.body ?? '')).filter((l) => !l.startsWith('```')).join('\n') === contractYaml(contract).trimEnd();

/** The task's pull request. One that was merged into another task's branch is on the trunk once that branch was
 *  merged there afterwards. */
function landed(issue: number): TaskPr {
  const own = taskPr(issue);
  let pr = own;
  for (let i = 0; pr.state === 'stacked' && i < 20; i++) {
    const below = lastPr(pr.base);
    if (below.mergedAt < pr.mergedAt) return own;
    pr = below;
  }
  return pr.state === 'merged' ? { ...own, state: 'merged', mergedAt: pr.mergedAt } : own;
}

interface Found { task: ProjectTask; mergedAt: string; twice: number[] }
/** What became of one task. An issue that was closed without a merge counts no longer once the document asks for
 *  something else under that id. */
function findTask(contract: Contract, children: readonly TaskIssue[]): Found {
  const own = children.filter((i) => taskIdOf(i) === contract.id).map((i) => ({ i, pr: landed(i.number) })).map(({ i, pr }) => ({ i, pr, state: stateOfTask(i, pr.state) }))
    .filter((o) => o.state !== 'dropped' || carries(o.i, contract)).sort((a, b) => b.i.number - a.i.number);
  const live = own.filter((o) => o.state !== 'dropped');
  const found = live.find((o) => o.state === 'merged') ?? live[0] ?? own[0];
  return {
    task: { id: contract.id, goal: cleanControls(contract.goal), issue: found?.i.number ?? null, url: found?.i.url ?? '', state: found?.state ?? 'none' },
    mergedAt: found?.pr.mergedAt ?? '', twice: found?.state !== 'merged' && live.length > 1 ? live.map((o) => o.i.number).reverse() : [],
  };
}
function stateOfTask(i: TaskIssue, pr: TaskPr['state']): ProjectTask['state'] {
  if (pr === 'merged') return 'merged';
  if (i.state !== 'OPEN') return 'dropped';
  if (pr === 'open' || pr === 'stacked') return 'review';
  // Closed by a person who has not queued the issue again.
  return pr === 'closed' && ![LABEL.ready, LABEL.progress, LABEL.needsInfo].some((l) => hasLabel(i, l)) ? 'dropped' : 'building';
}

/** Those that are being built, wait for a review or are merged. */
export const liveOnes = (children: readonly TaskIssue[]): TaskIssue[] => children.filter((i) => stateOfTask(i, landed(i.number).state) !== 'dropped');

/** ISSUES: every feature issue. */
export function stateOf(issue: Tracked, issues: readonly TaskIssue[]): ProjectState {
  const at = { issue: issue.number, title: cleanControls(issue.title), url: cleanControls(issue.url) };
  const project = approvedProject(issue);
  if (typeof project === 'string') return { ...at, stage: 'invalid', milestone: 0, milestones: 0, milestone_title: '', tasks: [], why: project, since: issue.updatedAt };
  return { ...at, ...stand(project, childrenOf(issue.number, issues), issue) };
}
const called = (m: Milestone): string => `milestone ${m.n} (${cleanControls(m.title)})`;
const upper = (text: string): string => text.slice(0, 1).toUpperCase() + text.slice(1);

/** A milestone starts only once the one before is merged, so the last one that has an issue is the current one. */
function stand({ milestones }: Project, children: readonly TaskIssue[], issue: Tracked): Omit<ProjectState, 'issue' | 'title' | 'url'> {
  const has = (id: string): boolean => children.some((i) => taskIdOf(i) === id);
  const started = milestones.findLastIndex((m) => m.tasks.some((t) => has(t.id)));
  const is = (m: Milestone, stage: Stage, tasks: ProjectTask[], why: string, since = issue.updatedAt): Omit<ProjectState, 'issue' | 'title' | 'url'> =>
    ({ stage, milestone: m.n, milestones: milestones.length, milestone_title: cleanControls(m.title), tasks, why, since });
  const none = (m: Milestone): ProjectTask[] => m.tasks.map((t) => ({ id: t.id, goal: cleanControls(t.goal), issue: null, url: '', state: 'none' }));

  const m = milestones[Math.max(started, 0)]!;
  if (started < 0) return is(m, 'to_start', none(m), `${upper(called(m))} can start: ${plural(m.tasks.length, 'issue')} to create.`, issue.createdAt);
  const found = m.tasks.map((t) => findTask(t, children));
  const tasks = found.map((f) => f.task);
  const merged = tasks.filter((t) => t.state === 'merged').length;
  if (merged === tasks.length) {
    const since = found.map((f) => f.mergedAt).sort().at(-1) || issue.updatedAt;
    const next = milestones[started + 1];
    return next ? is(next, 'to_start', none(next), `${upper(called(m))} is merged. Go on with ${called(next)}, ${plural(next.tasks.length, 'issue')}, or adjust the plan first?`, since)
      : is(m, 'finished', tasks, 'Every milestone is merged. Try the whole, then close the project, or add a milestone.', since);
  }
  const twice = found.flatMap((f) => (f.twice.length ? [`${f.twice.map((n) => `#${n}`).join(' and ')} both build ${f.task.id}: close one`] : []));
  const dropped = tasks.filter((t) => t.state === 'dropped').map((t) => `#${t.issue} (${t.id}) was closed without a merge`);
  if (twice.length || dropped.length) return is(m, 'stuck', tasks, `${upper(called(m))} cannot end as planned: ${[...twice, ...dropped].join('; ')}.`);
  const missing = tasks.filter((t) => t.state === 'none').map((t) => t.id);
  if (missing.length) return is(m, 'incomplete', tasks, `${upper(called(m))}: ${tasks.length - missing.length} of ${plural(tasks.length, 'issue')} created. Missing: ${missing.join(', ')}.`);
  return is(m, 'running', tasks, `${upper(called(m))}: ${merged} of ${tasks.length} merged.`);
}

/** Every open project; null when GitHub could not be asked. Without one only that is asked. */
export function projectStates(): ProjectState[] | null {
  const open = issuesWithLabel(LABEL.project, TRACKED);
  if (!open?.length) return open && [];
  const issues = featureIssues(1000);
  return issues && open.map((i) => stateOf(i, issues));
}

/** The tracking issue N; ends the command when it is none, or closed. */
export function trackingIssue(n: number): Tracked {
  const issue = viewIssue(n, TRACKED, { stderr: 'show' }) ?? die(`could not read #${n} on GitHub`);
  if (!hasLabel(issue, LABEL.project)) die(`#${n} is not a project (${LABEL.project})`);
  if (issue.state !== 'OPEN') die(`the project #${n} is closed`);
  return issue;
}

/** Task ID of project N as it was approved, and the issue that builds it when there is one. Ends the command when its
 *  milestone may not start yet, or GitHub cannot be asked: nothing may be created then. */
export function taskOfProject(n: number, id: string): { contract: Contract; milestone: Milestone; built: ProjectTask | null } {
  const issue = trackingIssue(n);
  const project = approvedProject(issue);
  if (typeof project === 'string') return die(`nothing can be created for the project #${n}: ${project}`);
  const milestone = project.milestones.find((m) => m.tasks.some((t) => t.id === id)) ?? die(`the project #${n} has no task ${id}`);
  const contract = milestone.tasks.find((t) => t.id === id)!;
  const issues = featureIssues(1000) ?? die('could not read the issues on GitHub: nothing was created');
  const children = childrenOf(n, issues);
  const { task } = findTask(contract, children);
  if (task.state === 'dropped') die(`#${task.issue} builds ${id} and was closed without a merge: reopen it, or change or remove the task with ${fcmd('project')} revise ${n}`);
  if (task.issue !== null) return { contract, milestone, built: task };
  const now = stand(project, children, issue);
  if (milestone.n !== now.milestone) die(`${called(milestone)} cannot get an issue now: ${now.why}`);
  return { contract, milestone, built: null };
}
