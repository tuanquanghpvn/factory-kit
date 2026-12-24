// Where a project stands, from GitHub alone: its tracking issue (label factory:project) holds the approved
// document, and the issue of each task names the project and the task in its handoff block. Every machine reads the same.
import { allowed, isFactoryAccount, knowAccounts } from '../lib/accounts.ts';
import { notOurs } from '../lib/approval.ts';
import { contractYaml, type Contract } from '../lib/contracts.ts';
import { hasLabel, issuesWithLabel, viewIssue, type Issue } from '../lib/github.ts';
import { die } from '../lib/io.ts';
import { block, contentHash, handoffField, hasBlock } from '../lib/issues.ts';
import { fcmd, LABEL } from '../lib/kit.ts';
import { featureIssues, type TaskIssue } from '../lib/queue.ts';
import { allPrs, mergedInto, taskPr, type Prs, type TaskPr } from '../lib/task-pr.ts';
import { cleanControls, linesOf, plural } from '../lib/text.ts';
import { readProject, type Milestone, type Project } from './document.ts';

/** Of the first milestone that is not merged. to_start: none of its issues is there. incomplete: some are missing.
 *  stuck: one was closed without a merge or merged into another branch, or two issues build the same task. invalid: the document does not count. */
export type Stage = 'to_start' | 'incomplete' | 'running' | 'stuck' | 'finished' | 'invalid';
export interface ProjectTask { id: string; goal: string; issue: number | null; url: string; state: 'none' | 'building' | 'review' | 'merged' | 'elsewhere' | 'dropped' }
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
  const why = notOurs(issue.number, issue);
  if (why) return `${why}. When its document is right, someone in ALLOWED_AUTHORS puts it back: ${fcmd('project')} revise ${issue.number}, with gh signed in as themselves`;
  return project ?? `its document is not valid: ${errors[0]}`;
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

export const UNREAD = 'could not read the pull requests on GitHub, so what is merged is not known: nothing was changed';
/** The pull requests to judge by; the command ends when GitHub does not tell them. */
export const readPrs = (): Prs => allPrs() ?? die(UNREAD);
function prOf(i: TaskIssue, prs: Prs): TaskPr {
  const pr = taskPr(i, prs);
  return pr.state === 'unread' ? die(UNREAD) : pr;
}

interface Found { task: ProjectTask; pr: TaskPr | null; twice: number[] }
/** What became of one task. An issue that was closed without a merge counts no longer once the document asks for
 *  something else under that id. */
function findTask(contract: Contract, children: readonly TaskIssue[], prs: Prs): Found {
  const own = children.filter((i) => taskIdOf(i) === contract.id).map((i) => { const pr = prOf(i, prs); return { i, pr, state: stateOfTask(i, pr) }; })
    .filter((o) => o.state !== 'dropped' || carries(o.i, contract)).sort((a, b) => b.i.number - a.i.number);
  const live = own.filter((o) => o.state !== 'dropped');
  const found = live.find((o) => o.state === 'merged') ?? live[0] ?? own[0];
  return {
    task: { id: contract.id, goal: cleanControls(contract.goal), issue: found?.i.number ?? null, url: found?.i.url ?? '', state: found?.state ?? 'none' },
    pr: found?.pr ?? null, twice: found?.state !== 'merged' && live.length > 1 ? live.map((o) => o.i.number).reverse() : [],
  };
}
function stateOfTask(i: TaskIssue, pr: TaskPr): ProjectTask['state'] {
  if (pr.state === 'merged') return 'merged';
  if (pr.state === 'elsewhere') return pr.waits ? 'review' : 'elsewhere';
  if (i.state !== 'OPEN') return 'dropped';
  if (pr.state === 'open') return 'review';
  // Closed by a person who has not queued the issue again.
  return pr.state === 'closed' && ![LABEL.ready, LABEL.progress, LABEL.needsInfo].some((l) => hasLabel(i, l)) ? 'dropped' : 'building';
}

/** Those that are being built, wait for a review or are merged. */
export const liveOnes = (children: readonly TaskIssue[], prs: Prs): TaskIssue[] => children.filter((i) => stateOfTask(i, prOf(i, prs)) !== 'dropped');
/** How many milestones, from the first on, are merged. */
export function milestonesOver({ milestones }: Project, children: readonly TaskIssue[], prs: Prs): number {
  const open = milestones.findIndex((m) => m.tasks.some((t) => findTask(t, children, prs).task.state !== 'merged'));
  return open < 0 ? milestones.length : open;
}

/** ISSUES: every feature issue. */
export function stateOf(issue: Tracked, issues: readonly TaskIssue[], prs: Prs): ProjectState {
  const at = { issue: issue.number, title: cleanControls(issue.title), url: cleanControls(issue.url) };
  const project = approvedProject(issue);
  if (typeof project === 'string') return { ...at, stage: 'invalid', milestone: 0, milestones: 0, milestone_title: '', tasks: [], why: project, since: issue.updatedAt };
  return { ...at, ...stand(project, childrenOf(issue.number, issues), prs, issue) };
}
const called = (m: Milestone): string => `milestone ${m.n} (${cleanControls(m.title)})`;
const upper = (text: string): string => text.slice(0, 1).toUpperCase() + text.slice(1);

/** The current milestone is the first one that is not merged. A later one can have issues already, when the plan was
 *  changed after they were created: they are built in the order of their dependencies, and it gets no more until then. */
function stand(project: Project, children: readonly TaskIssue[], prs: Prs, issue: Tracked): Omit<ProjectState, 'issue' | 'title' | 'url'> {
  const { milestones } = project;
  const over = milestonesOver(project, children, prs);
  const [before, m] = [milestones[over - 1], milestones[over] ?? milestones.at(-1)!];
  const found = m.tasks.map((t) => findTask(t, children, prs));
  const tasks = found.map((f) => f.task);
  const ahead = milestones.slice(over + 1).flatMap((x) => x.tasks.flatMap((t) => children.filter((i) => i.state === 'OPEN' && taskIdOf(i) === t.id).map((i) => `#${i.number}`)));
  const is = (stage: Stage, why: string, since = issue.updatedAt): Omit<ProjectState, 'issue' | 'title' | 'url'> => ({
    stage, milestone: m.n, milestones: milestones.length, milestone_title: cleanControls(m.title), tasks, since,
    why: ahead.length ? `${why} A later milestone has issues already: ${ahead.join(', ')}.` : why,
  });
  const mergedAt = (x: Milestone): string => x.tasks.map((t) => findTask(t, children, prs).pr?.mergedAt ?? '').sort().at(-1) || issue.updatedAt;

  if (over === milestones.length) return is('finished', 'Every milestone is merged. Try the whole, then close the project, or add a milestone.', mergedAt(m));
  if (tasks.every((t) => t.state === 'none')) {
    return before ? is('to_start', `${upper(called(before))} is merged. Go on with ${called(m)}, ${plural(tasks.length, 'issue')}, or adjust the plan first?`, mergedAt(before))
      : is('to_start', `${upper(called(m))} can start: ${plural(tasks.length, 'issue')} to create.`, issue.createdAt);
  }
  const wrong = found.flatMap(({ task: t, pr, twice }) => [
    ...(twice.length ? [`${twice.map((n) => `#${n}`).join(' and ')} both build ${t.id}: close one`] : []),
    ...(t.state === 'dropped' ? [`#${t.issue} (${t.id}) was closed without a merge`] : []),
    ...(t.state === 'elsewhere' ? [`#${t.issue} (${t.id}) ${cleanControls(mergedInto(pr!))}: merge that branch there too`] : []),
  ]);
  if (wrong.length) return is('stuck', `${upper(called(m))} cannot end as planned: ${wrong.join('; ')}.`);
  const missing = tasks.filter((t) => t.state === 'none').map((t) => t.id);
  if (missing.length) return is('incomplete', `${upper(called(m))}: ${tasks.length - missing.length} of ${plural(tasks.length, 'issue')} created. Missing: ${missing.join(', ')}.`);
  return is('running', `${upper(called(m))}: ${tasks.filter((t) => t.state === 'merged').length} of ${tasks.length} merged.`);
}

/** Every open project; null when GitHub could not be asked. Without one only that is asked. */
export function projectStates(): ProjectState[] | null {
  const open = issuesWithLabel(LABEL.project, TRACKED);
  if (!open?.length) return open && [];
  const issues = featureIssues(1000);
  const prs = issues && allPrs();
  return issues && prs && open.map((i) => stateOf(i, issues, prs));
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
  const prs = readPrs();
  const { task } = findTask(contract, children, prs);
  if (task.state === 'dropped') die(`#${task.issue} builds ${id} and was closed without a merge: reopen it, or change or remove the task with ${fcmd('project')} revise ${n}`);
  if (task.issue !== null) return { contract, milestone, built: task };
  const now = stand(project, children, prs, issue);
  if (milestone.n !== now.milestone) die(`${called(milestone)} cannot get an issue now: ${now.why}`);
  return { contract, milestone, built: null };
}
