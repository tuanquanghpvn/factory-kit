// The state of one repository for the desk (factory status --json): what needs the human, what runs, what
// is held and why. From GitHub and this machine's files; without a checkout here (kit.remote) from GitHub alone.
import { batchStatus } from '../batch/status.ts';
import { isActive } from '../batch/state.ts';
import { waitsForApproval } from '../lib/approval.ts';
import { config } from '../lib/config.ts';
import { readJson } from '../lib/files.ts';
import { ghJson, hasLabel, isFactoryBranch, issuesWithLabel, labeledAt, viewIssue, type Issue, type PullRequest } from '../lib/github.ts';
import { die } from '../lib/io.ts';
import { block, handoffField, hasBlock } from '../lib/issues.ts';
import { fcmd, inData, kit, LABEL, repoOfKey } from '../lib/kit.ts';
import { loopsIn, runnerOf } from '../lib/loop.ts';
import { handbackOn, notLocked, questionOn, questions, saidSince, savedStateOf, type Question } from '../lib/parked.ts';
import { dependencyState, runnableReadyIssues } from '../lib/queue.ts';
import type { RunJson } from '../lib/run-json.ts';
import { goneElsewhere, sharedElsewhere } from '../lib/saved.ts';
import { chomp, cleanControls } from '../lib/text.ts';
import { projectStates, type ProjectState } from '../project/state.ts';
import { memoryOf, stewardStop } from '../steward/memory.ts';
import { proposalOf } from '../routines/marker.ts';
import { pausedNow } from '../watch/control.ts';
import { loopProblem } from '../watch/health.ts';
import { unfinished, type Unfinished } from '../watch/owed.ts';
import { lastCheck } from '../watch/status.ts';
import { blockedBy, inOrder, type Decision, type Waiting } from './order.ts';

export interface RepoState {
  repo: string; checkout: string | null;   // null: not on this machine
  decisions: Decision[];
  waiting: number; max_review: number; full: boolean;
  running: { issue: number; title: string; stage: string; elapsed_s: number; run_id: string }[];
  elsewhere: { issue: number; title: string }[];   // in progress, not on this machine
  unfinished: Unfinished[];                        // their run here has ended, and GitHub did not take its last label or comment yet
  queued: number[];
  changes: number[];                               // review changes that the factory will address
  repairs: number[];                               // pull requests that the steward repairs next: not to be reviewed until then
  ready: number[];                                 // can start
  projects: ProjectState[];                        // the open ones, each with its current milestone
  held: { issue: number | null; why: string }[];   // issue null: it holds the whole repository
  loop: { on: boolean; runner: { pid: number; folder: string } | null; last_check: { at: string | null; state: string } | null } | null;
}

type Listed = Pick<Issue, 'number' | 'title' | 'url' | 'body' | 'createdAt' | 'updatedAt' | 'author' | 'labels'>;
const listed = (label: string): Listed[] => issuesWithLabel(label, ['title', 'url', 'body', 'createdAt', 'updatedAt', 'author', 'labels'])
  ?? die(`could not read the issues of ${repoOfKey(kit.key)} on GitHub`);
/** The label of each kind that waits; an approval has none of its own. */
const WAITS: Partial<Record<Decision['kind'], string>> = { question: LABEL.needsInfo, root_cause: LABEL.fixReview, measurement: LABEL.fixReview, review: LABEL.review };
const riskOf = (body: string): string => /^[\s-]*risk:\s*["']?(low|medium|high)\b/m.exec(block('contract', body))?.[1] ?? '';

export function repoState(): RepoState {
  const repo = repoOfKey(kit.key);
  const [review, fixReview, needsInfo, changes, progress, ready] = [LABEL.review, LABEL.fixReview, LABEL.needsInfo, LABEL.changes, LABEL.progress, LABEL.ready].map(listed) as
    [Listed[], Listed[], Listed[], Listed[], Listed[], Listed[]];
  const prs = new Map<number, number>();
  const heads = new Map<number, string>();
  for (const p of ghJson<Pick<PullRequest, 'number' | 'headRefName' | 'headRefOid'>[]>(['pr', 'list', '--state', 'open', '--limit', '100', '--json', 'number,headRefName,headRefOid'])
    ?? die(`could not read the pull requests of ${repo} on GitHub`)) {
    const n = Number(/[0-9]+$/.exec(p.headRefName)?.[0]);
    if (n && isFactoryBranch(p.headRefName)) { prs.set(n, p.number); heads.set(n, p.headRefOid); }
  }

  const known = new Map([...review, ...fixReview, ...needsInfo, ...changes, ...progress, ...ready].map((i) => [i.number, i]));
  const reasons = new Map<number, string>();   // why a ready issue waits for others
  const waiting = waitingFor([...known.values()], ready, reasons);
  const here = kit.remote ? null : batchStatus();
  const decisions: Decision[] = [];
  const labeled = (kind: Decision['kind'], n: number): string => labeledAt(repo, n, (l) => (WAITS[kind] ? l === WAITS[kind] : l.startsWith('factory:')))
    ?? die(`could not read since when #${n} of ${repo} waits`);
  const add = (kind: Decision['kind'], i: Listed, next: string, more: Partial<Decision> = {}): void => {
    const at = more.labeled ?? labeled(kind, i.number);
    decisions.push({
      repo, kind, issue: i.number, pr: prs.get(i.number) ?? null, title: cleanControls(i.title), url: cleanControls(i.url), risk: riskOf(i.body ?? ''),
      blocks: blockedBy(i.number, waiting, (n) => prs.has(n), config.STACKING), holds: 0, since: at || i.updatedAt, labeled: at,
      question: '', run_id: '', work: null, missing: [], next: `${next} --repo ${repo}`, ...more,
    });
  };
  const batch = (what: string, i: Listed): string => `${fcmd('batch')} ${what} ${i.number}`;
  // A run sets the label before it has said why: until it ends there is nothing to decide.
  const settled = (i: Listed): boolean => !isActive(i.number);
  // The question of work that went on elsewhere (SAVED_WORK=remote) is the last one on the issue.
  const asked = (kit.remote ? [] : questions([])?.filter((q) => !goneElsewhere(q.issue))) ?? die(`could not read the open questions of ${repo} on GitHub`);
  // What a routine or the factory's own account wrote waits for a person. An issue of that account can have no
  // label but its kind.
  const written = [...known.values(), ...listed(LABEL.proposed), ...(config.FACTORY_ACCOUNT ? [...listed(LABEL.feature), ...listed(LABEL.bug), ...listed(LABEL.goal)] : [])];
  const unapproved = [...new Map(written.map((i) => [i.number, i])).values()]
    .filter((i) => ![LABEL.review, LABEL.fixReview, LABEL.progress].some((l) => hasLabel(i, l)) && waitsForApproval(i.number, i) !== null);
  const isUnapproved = (i: Listed): boolean => unapproved.some((u) => u.number === i.number);

  for (const i of needsInfo.filter((x) => settled(x) && !hasLabel(x, LABEL.project))) {
    if (!isUnapproved(i)) { const at = labeled('question', i.number); add('question', i, batch('answer', i), { labeled: at, ...questionOf(i.number, asked, at) }); }
  }
  for (const i of fixReview.filter(settled)) add(hasLabel(i, LABEL.goal) ? 'measurement' : 'root_cause', i, batch('approve', i));
  for (const i of unapproved.filter(settled)) {
    const kind = proposalOf(i.body ?? '') ? 'proposal' : 'approval';
    if (hasBlock('handoff', i.body ?? '')) add(kind, i, batch('approve', i));
    else if (kind === 'proposal') add(kind, i, '', { next: `/factory:new ${i.number}, in a session of ${repo}; to reject it, close it` });
  }
  const projects = projectStates() ?? die(`could not read the projects of ${repo} on GitHub`);
  for (const p of projects.filter((x) => x.stage !== 'running')) decisions.push(milestoneDecision(repo, p));
  // A round of the steward leaves its issue waiting for the review: until it ends there is nothing to review.
  const repairs = review.filter((i) => hasLabel(i, LABEL.steward) && (kit.remote || config.STEWARD) && !hasLabel(i, LABEL.progress));
  const inRepair = (i: Listed): boolean => repairs.includes(i) || hasLabel(i, LABEL.progress);
  for (const i of review.filter((x) => settled(x) && !inRepair(x))) {
    const pr = prs.get(i.number);
    const stuck = pr && !kit.remote && config.STEWARD ? memoryOf(pr, heads.get(i.number) ?? '').stuck : '';
    add('review', i, batch('review', i), { question: cleanControls(stuck) });
  }

  const canStart = kit.remote ? ready.map((i) => i.number).filter((n) => !waiting.some((w) => w.issue === n)) : runnableReadyIssues();
  const runs = ready.filter((i) => canStart.includes(i.number) && !isUnapproved(i)).map((i) => i.number);
  // What MAX_REVIEW limits: a question counts where its work is saved.
  const counts = (d: Decision): boolean => d.kind === 'review' || d.kind === 'root_cause' || d.kind === 'measurement' || d.work === 'here';
  const count = decisions.filter(counts).length + review.filter(inRepair).length;
  const full = count >= config.MAX_REVIEW;
  for (const d of decisions) {
    d.holds = d.blocks.length + (full && counts(d) ? runs.length : 0);
  }
  const running = (here?.running ?? []).map(({ issue, title, stage, elapsed_s, run_id }) => ({ issue, title: cleanControls(title), stage, elapsed_s, run_id }));
  const left = kit.remote ? [] : unfinished().map((u) => ({ ...u, title: cleanControls(u.title) }));
  return {
    repo, checkout: kit.repo || null, decisions: inOrder(decisions), waiting: count, max_review: config.MAX_REVIEW, full,
    running, unfinished: left, elsewhere: progress.filter((i) => ![...running, ...left].some((r) => r.issue === i.number)).map((i) => ({ issue: i.number, title: cleanControls(i.title) })),
    queued: here?.batch && here.batch.state !== 'done' && here.batch.state !== 'died' ? here.batch.queued : [],
    changes: changes.map((i) => i.number), repairs: repairs.map((i) => i.number), ready: runs, projects,
    held: [...heldRepo(full, count, runs.length + changes.length + repairs.length, here?.batch ?? null), ...ready.filter((i) => !canStart.includes(i.number)).map((i) => ({ issue: i.number, why: whyHeld(i.number, reasons.get(i.number)) }))],
    loop: kit.remote ? null : loopHere(),
  };
}

/** What a project asks: to go on, to change the plan, or to be closed. */
function milestoneDecision(repo: string, p: ProjectState): Decision {
  const next = p.stage === 'finished' ? `gh issue close ${p.issue} --repo ${repo}, or /factory:new ${p.issue} to add a milestone` : `/factory:new ${p.issue}, in a session of ${repo}`;
  return {
    repo, kind: 'milestone', issue: p.issue, pr: null, title: p.title, url: p.url, risk: '', blocks: [], holds: 0, since: p.since,
    labeled: `${p.stage} ${p.milestone} ${p.tasks.filter((t) => t.state === 'dropped' || t.state === 'none').map((t) => t.id).join(',')}`,
    question: p.why, run_id: '', work: null, missing: [], next,
  };
}

/** Which open issues each ready issue still waits for. */
function waitingFor(known: readonly Listed[], ready: readonly Listed[], reasons: Map<number, string>): Waiting[] {
  const field = (i: Listed, key: string): string => handoffField(key, block('handoff', i.body ?? ''));
  const byTask = new Map(known.flatMap((i): [string, number][] => { const task = field(i, 'task_id'); return task ? [[task, i.number]] : []; }));
  return ready.flatMap((i) => {
    const deps = field(i, 'depends_on');
    const state = deps ? dependencyState(deps) : null;
    if (state?.state !== 'wait') return [];
    reasons.set(i.number, state.reason);
    return [{ issue: i.number, on: deps.split(/[\s,]+/).flatMap((t) => byTask.get(t) ?? []) }];
  });
}

/** AT: when its label came on. */
function questionOf(n: number, asked: readonly Question[], at: string): Partial<Decision> {
  const q = asked.find((x) => x.issue === n);
  if (q) {
    const missing = readJson<Partial<RunJson>>(inData('runs', q.run_id, 'run.json'))?.missing ?? [];
    return { work: 'here', run_id: q.run_id, question: [q.refused && `It did not continue: ${q.refused}`, q.question].filter(Boolean).join('\n\n'),
      missing: missing.map(({ kind, what }) => ({ kind, what })) };
  }
  const issue = viewIssue(n, ['comments']);
  // Its run is still writing what it asks: the question before is not that.
  if (!issue || (handbackOn(issue) && !saidSince(issue, at))) return { work: 'elsewhere' };
  const on = questionOn(issue);
  if (on) return { work: 'elsewhere', run_id: on.run, question: cleanControls(chomp(on.question)) };
  // Its pull request is as it was: it goes back to the human's review.
  const stopped = stewardStop(handbackOn(issue)?.body ?? '');
  if (stopped !== null) return { work: 'none', question: cleanControls(stopped), next: `${fcmd('release')} ${n} --repo ${repoOfKey(kit.key)}` };
  return { work: 'none', next: `${fcmd('release')} ${n} --to ready --repo ${repoOfKey(kit.key)}` };
}

/** Why a ready issue does not start. */
function whyHeld(n: number, waits?: string): string {
  if (waits) return `waits for what it depends on: ${waits}`;
  if (savedStateOf(n) && !notLocked(n)) return 'a run still holds it';
  return (kit.remote ? '' : sharedElsewhere(n)) || 'another machine has claimed it: its branch is on origin';
}
/** What keeps the whole repository from starting. */
function heldRepo(full: boolean, count: number, toRun: number, batch: { state: string; halted: string | null } | null): RepoState['held'] {
  const held: string[] = [];
  if (full) held.push(`${count} decisions wait for you (MAX_REVIEW=${config.MAX_REVIEW}): no new work starts`);
  if (batch?.halted && batch.state !== 'done') held.push(`the batch starts nothing more: ${batch.halted}`);
  if (!kit.remote && loopsIn(kit.key)) {
    const paused = pausedNow();
    if (paused) held.push(`the loop is paused: ${paused.reason}`);
    const stopped = loopProblem({ key: kit.key, checkout: kit.repo, data: kit.data });
    if (stopped) held.push(`the loop is on, but ${stopped}`);
    const state = lastCheck()?.repos.find((r) => r.key === kit.key)?.state ?? '';
    if (/^(cannot read|could not start|error)/.test(state)) held.push(`the last check of the loop: ${state}`);
  } else if (!kit.remote && toRun && batch?.state !== 'running') held.push(`the loop is off: ${toRun} to run start only when you say so`);
  return held.map((why) => ({ issue: null, why: cleanControls(why) }));
}
function loopHere(): RepoState['loop'] {
  const runner = runnerOf(kit.data);
  const check = lastCheck()?.repos.find((r) => r.key === kit.key);
  return { on: loopsIn(kit.key), runner: runner && { pid: runner.pid, folder: runner.folder }, last_check: check ? { at: check.at ?? null, state: check.state } : null };
}
