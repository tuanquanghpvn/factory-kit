// Which ready issues can run now: dependencies between tasks, and stacked pull requests.
//
// A feature issue built from a task contract names the tasks it depends on (handoff `depends_on`,
// task ids). Each one is found by its issue (`task_id`) and that issue's pull request (branch
// FEATURE_BRANCH_PREFIX<n>):
//   merged into the trunk              satisfied
//   open (a draft PR waiting for you)  the issue builds on top of it: a stacked PR
//                                      (STACKING=true; with false, it waits for the merge)
//   anything else                      it waits: not built yet, handed back, closed
// At most one dependency may still be open; with more, the issue waits.
import { config } from './config.ts';
import { isFile } from './files.ts';
import { ghJson, hasLabel, issueNumbers, viewIssue, type Issue } from './github.ts';
import { block, handoffField } from './issues.ts';
import { branchOf, KINDS } from './kinds.ts';
import { inData, LABEL } from './kit.ts';
import { notLocked, savedStateOf } from './parked.ts';
import { git } from './proc.ts';
import { goneElsewhere, sharedWork } from './saved.ts';
import { mergedInto, taskPr } from './task-pr.ts';

export type Dependency =
  | { state: 'none' | 'merged' }
  | { state: 'stack'; branch: string; pr: string; issue: number }
  | { state: 'wait'; reason: string };

export type TaskIssue = Pick<Issue, 'number' | 'body' | 'state' | 'url' | 'author' | 'labels'>;
/** Every feature issue, open or not; null when GitHub could not be asked. */
export const featureIssues = (limit = 500): TaskIssue[] | null =>
  ghJson(['issue', 'list', '--state', 'all', '--label', LABEL.feature, '--limit', String(limit), '--json', 'number,body,state,url,author,labels']);

export function dependencyState(dependsOn: string): Dependency {
  const tasks = dependsOn.split(/[\s,]+/).filter(Boolean);
  if (!tasks.length) return { state: 'none' };
  const issues = featureIssues();
  if (!issues) return { state: 'wait', reason: 'could not read the issues on GitHub' };
  const waits: string[] = [];
  const open: { branch: string; pr: string; issue: number }[] = [];
  for (const t of tasks) {
    const found = issues.filter((i) => (i.body ?? '').split(/\r?\n/).includes(`task_id: ${t}`)).sort((a, b) => a.number - b.number).at(-1);
    if (!found) { waits.push(`\`${t}\` has no factory issue yet`); continue; }
    const pr = taskPr(found);
    const issue = found.number;
    if (pr.state === 'none') waits.push(`#${issue} (\`${t}\`) has no pull request yet`);
    else if (pr.state === 'open') open.push({ branch: pr.branch, pr: pr.url, issue });
    else if (pr.state === 'closed') waits.push(`#${issue} (\`${t}\`): its pull request was closed without merging`);
    else if (pr.state === 'elsewhere') waits.push(`#${issue} (\`${t}\`) ${mergedInto(pr)}`);
    else if (pr.state === 'unread') waits.push(`could not read the pull request of #${issue} (\`${t}\`) on GitHub`);
  }
  if (waits.length) return { state: 'wait', reason: waits.join('; ') };
  const [only] = open;
  if (!only) return { state: 'merged' };
  if (open.length > 1) return { state: 'wait', reason: `${open.length} of its dependencies are still open pull requests; a PR stacks on one at most` };
  return config.STACKING ? { state: 'stack', ...only } : { state: 'wait', reason: `#${only.issue} is not merged yet (STACKING=false)` };
}

/** The issues labeled ready that can run here now. First those whose saved work continues, then the
 *  others whose dependencies allow it, each oldest first. Left out, since a run would only exit 4, at
 *  every check: saved work that is locked, and an issue with its branch on origin and nothing saved
 *  here, which another machine has claimed. With SAVED_WORK=remote, free saved work on origin counts as
 *  this machine's, and work that went on elsewhere does not. */
export function runnableReadyIssues(): number[] {
  const ready = issueNumbers(LABEL.ready);
  if (!ready.length) return [];
  const heads = new Set((git(['ls-remote', '--heads', 'origin']) ?? '').split('\n').map((l) => l.split('\t')[1]));   // not readable: nothing is left out
  const claimed = (n: number): boolean => !isFile(inData('bugs', String(n), 'state.env'))   // else the branch is this machine's
    && KINDS.some((k) => heads.has(`refs/heads/${branchOf(k, n)}`));
  const shared = sharedWork(ready);
  const saved = ready.filter((n) => savedStateOf(n) || (shared.get(n) ?? 'root-cause') !== 'root-cause');
  return [...saved.filter((n) => notLocked(n) && !goneElsewhere(n)), ...ready.filter((n) => {
    if (saved.includes(n) || goneElsewhere(n)) return false;
    if (shared.has(n)) return true;
    if (claimed(n)) return false;
    const deps = handoffField('depends_on', block('handoff', viewIssue(n, ['body'])?.body ?? ''));
    return !deps || dependencyState(deps).state !== 'wait';
  })];
}

/** The issues whose open pull request gets another round: people asked for changes, or the steward found a
 *  conflict or a failed check. */
export const reviewRounds = (): number[] => [...new Set([...issueNumbers(LABEL.changes), ...(config.STEWARD ? issueNumbers(LABEL.steward) : [])])];
export const wantsRound = (issue: Pick<Issue, 'labels'>): boolean => hasLabel(issue, LABEL.changes) || (config.STEWARD && hasLabel(issue, LABEL.steward));

/** A value of the factory-pr:v1 marker of a PR body; '' without it. */
export const prMarkerField = (body: string, key: string): string => prMarkerValue(body, key) ?? '';
/** The same; undefined when the marker does not have that field. */
export function prMarkerValue(body: string, key: string): string | undefined {
  const marker = body.match(/<!-- factory-pr:v1 [^>\n]*-->/g)?.at(-1) ?? '';
  return marker.split(' ').find((w) => w.startsWith(`${key}=`))?.slice(key.length + 1);
}
