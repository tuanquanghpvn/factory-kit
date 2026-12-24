// The part of the PR description a reviewer reads first, between the region markers: what and why, the
// main changes, what is out of scope, what to check, and how it was checked. Written by the verifier (a
// session that did not write the change); built from the diff when it gave no usable summary.
import path from 'node:path';
import { log } from '../lib/io.ts';
import { flowDiagram } from '../lib/mermaid.ts';
import { findingsAsked } from '../lib/reviewers.ts';
import { trialLine } from '../lib/tester.ts';
import { bullets, linesOf, PR_REGION, summarySection, summaryTitle } from '../lib/text.ts';
import { readIn } from '../lib/worktree-files.ts';
import type { Build } from './build.ts';
import { measureLine } from './journal.ts';
import { inRun, inWorktree, textOf, type Run } from './run.ts';

const REPORT = 'the verifier\'s report below';

/** TITLE is '' without a usable summary. */
export function summaryRegion(r: Run, b: Build, note = ''): { title: string; region: string } {
  const s = written(r) ?? fromDiff(r, b, note);
  const scope = outOfScope(r);
  const section = (name: string, text: string): string => `## ${name}\n\n${text}\n`;
  const region = [PR_REGION[0], [
    section('What & why', s.why),
    section('Changes', s.changes),
    ...(s.flow ? [section('How the flow changes', s.flow)] : []),
    ...(scope ? [section('Out of scope', scope)] : []),
    section('What to check', s.check || 'Nothing flagged.'),
    section('How it was checked', howChecked(r)),
    ...(s.note ?? note ? [`<sub>${s.note ?? note}</sub>\n`] : []),
  ].join('\n') + PR_REGION[1]].join('\n');
  return { title: s.title, region };
}

interface Summary { title: string; why: string; changes: string; check: string; flow?: string; note?: string }
function written(r: Run): Summary | null {
  const block = textOf(inRun(r, `summary-${r.round}.md`));
  const why = summarySection('What & why', block) || summarySection('What and why', block);
  const changes = bullets(summarySection('Changes', block), 5, REPORT);
  if (!why || !changes) return null;
  return { title: summaryTitle(block), why, changes, check: bullets(summarySection('What to check', block), 6, REPORT), flow: flowOf(block) };
}
/** The diagrams of a change that alters a flow; '' for most changes. */
function flowOf(block: string): string {
  const text = summarySection('Flow', block);
  const flow = text ? flowDiagram(text) : { markdown: '' };
  if ('markdown' in flow) return flow.markdown;
  log(`  the verifier's flow is left out: ${flow.problem}`);
  return '';
}
function fromDiff(r: Run, b: Build, note: string): Summary {
  const { task, issue, title } = r;
  const files = linesOf(inWorktree(r, ['diff', '--numstat', `${r.implBase}..HEAD`, '--']) ?? '').map((l) => {
    const [adds = '', dels = '', file = ''] = l.split('\t');
    return { size: (Number(adds) || 0) + (Number(dels) || 0), line: `- \`${file}\`: +${adds}/-${dels}` };
  }).sort((x, y) => y.size - x.size || (x.line < y.line ? -1 : 1));
  const minor = linesOf(b.verdict).filter((l) => /\[minor\]/i.test(l)).join('\n');
  return {
    title: '',
    why: task.kind === 'bug' ? `Fixes #${issue}, *${title}*. The root cause is below.`
      : task.kind === 'goal' ? `Works towards #${issue}, *${title}*. What was reached, and every attempt, is below.`
      : `Implements #${issue}, *${title}*, as the approved spec \`${task.spec}\` and plan \`${task.plan}\` describe.`,
    changes: bullets(files.map((f) => f.line).join('\n'), 5, 'the diff'),
    check: bullets(minor, 6, REPORT),
    note: `${note && note + ' '}The verifier gave no summary; this one is built from the diff and its minor findings.`,
  };
}

function outOfScope({ task, worktree }: Run): string {
  const nonGoals = bullets((task.contract?.content.non_goals ?? []).map((g) => `- ${g}`).join('\n'), 8, 'the task contract below');
  if (nonGoals || task.kind !== 'feature') return nonGoals;
  const spec = readIn(path.join(worktree, task.spec)) ?? '';
  const from = (name: string): string => bullets(summarySection(name, spec), 5, `\`${task.spec}\``);
  return from('Non-goals') || from('Out of scope');
}

function howChecked(r: Run): string {
  const { checks: c, task: { contract, kind, doneWhen, goal } } = r;
  const saw = findingsAsked(r.reviewers.store) ? 'saw nothing of the author\'s reasoning but the answers to the reviewers\' findings' : 'never saw the author\'s reasoning';
  return [
    ...(kind === 'bug' ? [`Reproduced on the unfixed code: \`${r.bug.repro}\``] : []),
    `Gates, run by the runner (not the agent): \`${c.gates}\``,
    ...(c.contract ? [`The task contract's verification commands, run by the runner: \`${c.contract}\``] : []),
    ...(goal ? [
      `Measured by the runner, never by the agent, in a worktree of its own with the approved measuring files: \`${measureLine(r)}\``,
      goal.checks.length ? `What must not get worse, run by the runner for the same commit: ${goal.checks.map((k) => `\`${k}\``).join(', ')}` : 'No command was named for what must not get worse',
      'No new test is asked of a goal; every existing test had to stay as it is',
    ] : [`The new tests fail without the change: \`${c.proof}\``]),
    ...(r.tester.trial ? [`A tester, a fresh session, used ${r.tester.trial.withApp ? 'the running app' : 'it'} as a person would: ${trialLine(r.tester.trial)}`] : []),
    `A separate verifier, which ${saw}, accepted it: fresh session, round ${r.round} of ${r.roundLimit}`,
    ...(contract ? [`Task contract \`${contract.id}\` (risk: ${contract.content.risk}): the verifier checked each of its ${contract.content.acceptance.length} acceptance criteria`] : []),
    `Done when: ${doneWhen}`,
    `Diff: ${c.diff}`,
  ].map((l) => `- ${l}`).join('\n');
}
