// The desk for a person to read: factory status --all, and --repo for a repository that is not here.
import { fcmd } from '../lib/kit.ts';
import { linesOf, plural } from '../lib/text.ts';
import { UNFINISHED, unfinishedLine } from '../watch/owed.ts';
import type { HubState } from './all.ts';
import type { Decision, DecisionKind } from './order.ts';
import type { RepoState } from './state.ts';

const KIND: Record<DecisionKind, string> = { question: 'question', root_cause: 'root cause', approval: 'issue to approve', review: 'draft PR', proposal: 'proposal' };
const QUESTION_LINES = 12;
const numbers = (list: readonly number[]): string => list.map((n) => `#${n}`).join(' ');

function decisionLines(d: Decision, i: number): string[] {
  const about = [d.holds ? `holds up ${d.blocks.length ? numbers(d.blocks) : plural(d.holds, 'ready issue')}` : '', d.risk && `risk ${d.risk}`, `since ${d.since.slice(0, 10)}`,
    d.work === 'elsewhere' ? 'its work is on another machine' : ''].filter(Boolean).join(', ');
  const asked = linesOf(d.question);
  return [
    `  ${i + 1}. ${d.repo}  ${KIND[d.kind]}  #${d.issue}${d.pr ? ` (PR #${d.pr})` : ''}  ${d.title.replace(/\s+/g, ' ')}`,
    `     ${about}  ${d.url}`,
    // Text of agents is quoted, so that no line of it can pass for one of ours.
    ...asked.slice(0, QUESTION_LINES).map((l) => `     > ${l}`), ...(asked.length > QUESTION_LINES ? [`     > ... ${asked.length - QUESTION_LINES} more lines`] : []),
    ...(d.kind === 'question' && !asked.length ? ['     what it needs is in the hand-back comment on the issue'] : []),
    `     ${d.next}`,
  ];
}
const byTriage = (r: RepoState, issue: number): string => (r.started_by_triage.includes(issue) ? ', started by triage' : '');
const readyByTriage = (r: RepoState): string => {
  const own = r.ready.filter((n) => r.started_by_triage.includes(n));
  return own.length ? ` (${numbers(own)} started by triage)` : '';
};
const minutes = (s: number): string => (s >= 60 ? `${Math.floor(s / 60)} min` : `${s} s`);

export function hubText({ decisions, repos, errors }: HubState): string {
  const list = (lines: string[]): string[] => (lines.length ? lines : ['  (nothing)']);
  const lines = [
    `What needs you (${decisions.length}), what holds up the most work first`, ...list(decisions.flatMap(decisionLines)),
    '', 'Running', ...list(repos.flatMap((r) => [
      ...r.running.map((x) => `  ${r.repo}  #${x.issue}  ${x.title}  ${x.stage || 'starting'} (${minutes(x.elapsed_s)})${byTriage(r, x.issue)}`),
      ...r.elsewhere.map((x) => `  ${r.repo}  #${x.issue}  ${x.title}  on another machine${byTriage(r, x.issue)}`),
      ...(r.queued.length ? [`  ${r.repo}  queued: ${numbers(r.queued)}`] : []),
    ])),
    ...(repos.some((r) => r.unfinished.length) ? ['', UNFINISHED, ...repos.flatMap((r) => r.unfinished.map((u) => `  ${r.repo}  ${unfinishedLine(u)}`))] : []),
    '', 'Held', ...list(repos.flatMap((r) => r.held.map((h) => `  ${r.repo}  ${h.issue === null ? '' : `#${h.issue}  `}${h.why}`))),
    '', 'Repositories', ...list(repos.map((r) => `  ${r.repo}  ${r.checkout === null ? 'not on this machine' : `loop ${r.loop?.on ? 'on' : 'off'}`}, `
      + `${r.ready.length} ready${readyByTriage(r)}, ${r.ai_reviews.length ? `${r.ai_reviews.length} in AI review, ` : ''}${r.changes.length} with review changes, ${r.repairs.length ? `${r.repairs.length} to repair, ` : ''}${r.waiting} of ${r.max_review} decisions`)),
    ...(errors.length ? ['', 'Could not be read', ...errors.map((e) => `  ${e.repo}  ${e.why}`)] : []),
  ];
  if (!repos.length && !errors.length) lines.push('', `No repository is set up on this machine: ${fcmd('init')} in one, or /factory:init in Claude Code.`);
  return lines.join('\n');
}
