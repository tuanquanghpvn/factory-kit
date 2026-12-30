// The part of the PR description a reviewer reads first, between the region markers: what and why, the
// main changes, what is out of scope, what to check, and how it was checked. Written by the verifier (a
// session that did not write the change); built from the diff when it gave no usable summary.
import path from 'node:path';
import { config } from '../lib/config.ts';
import { log } from '../lib/io.ts';
import { LABEL } from '../lib/kit.ts';
import { flowDiagram } from '../lib/mermaid.ts';
import { FINDINGS_ROOM, fitting, notReviewedLines, questions, questionText, readPasses, reviewerNames, stillOpen, stillOpenLines } from '../lib/reviewers.ts';
import { trialLine } from '../lib/tester.ts';
import { bullets, inertLine, linesOf, PR_REGION, quote, STILL_OPEN, summarySection, summaryTitle } from '../lib/text.ts';
import { readIn } from '../lib/worktree-files.ts';
import type { Build } from './build.ts';
import { askedOf, onlyReport, passesFile, passesOnHead } from './findings.ts';
import { approved, taskName } from './rules.ts';
import { inRun, inWorktree, sha12, textOf, type Run } from './run.ts';
import { sideAllowed } from './side.ts';

const REPORT = 'the verifier\'s report below';

// ---- what is still open ------------------------------------------------------------------------
/** How many critical and important findings nobody has settled, questions for the human too; null when the verifier did
 *  not accept it and what it found cannot be counted. */
export const openCount = (r: Run): number | null => (onlyReport(r) ? null : stillOpen(r.reviewers.store).length);
/** The latest verdict, as the pull request quotes it. */
export const verdictLine = (r: Run): string => `FACTORY_VERIFY: verdict=${r.verdict?.result ?? 'none'} (fresh session, round ${r.round})`;
/** What the factory did not settle, and which reviewer did not read the commit; '' when there is neither. The texts are
 *  those of models. */
export function stillOpenSection(r: Run): string {
  const asked = questionText(questions(r.reviewers.store, 'asked'), FINDINGS_ROOM / 2);
  const found = stillOpenLines(r.reviewers.store, FINDINGS_ROOM - asked.length);
  const report = onlyReport(r) ? quote(fitting(FINDINGS_ROOM - asked.length - found.length, Infinity)(linesOf(r.verdict!.report).map((l) => inertLine(l, 1000))).text) : '';
  const parts = [
    ...(asked ? [`**Waits for your answer:** the ${taskName(r)} itself causes this, or does not decide it. Answer in a comment on this pull request, then put \`${LABEL.changes}\` on #${r.issue}. Your answer wins over the task.\n\n${asked}`] : []),
    ...(found ? [`Look at these before you merge: the factory did not settle them.\n\n${found}`] : []),
    ...(report ? [`The verifier ${r.verdict!.result === 'rejected' ? 'rejected this change' : `has a question about the ${taskName(r)}`}, and its findings could not be listed one by one. Its report:\n\n${report}`] : []),
    notReviewedLines(reviewerNames(), passesOnHead(r)).map((l) => `- ${l}`).join('\n'),
  ].filter(Boolean);
  return parts.length ? `${STILL_OPEN}\n\n${parts.join('\n\n')}\n` : '';
}

// ---- the summary ---------------------------------------------------------------------------------
/** TITLE is '' without a usable summary. */
export function summaryRegion(r: Run, b: Build, note = ''): { title: string; region: string } {
  const s = written(r) ?? fromDiff(r, b, note);
  const scope = outOfScope(r);
  const section = (name: string, text: string): string => `## ${name}\n\n${text}\n`;
  const open = stillOpenSection(r);
  const region = [PR_REGION[0], [
    ...(open ? [open] : []),
    section('What & why', s.why),
    section('Changes', s.changes),
    ...(s.flow ? [section('How the flow changes', s.flow)] : []),
    ...(scope ? [section('Out of scope', scope)] : []),
    section('What to check', [s.check, ...runnerNotes(r).map((n) => `- ${n}`)].filter(Boolean).join('\n') || (open ? 'What is still open, above.' : 'Nothing flagged.')),
    section('How it was checked', howChecked(r)),
    ...(s.note ?? note ? [`<sub>${s.note ?? note}</sub>\n`] : []),
  ].join('\n') + PR_REGION[1]].join('\n');
  return { title: s.title, region };
}

/** What the runner itself has to say under "What to check", after the verifier's points. */
const runnerNotes = (r: Run): string[] => [...r.baseCheck.notes, ...containerNote(r)];
/** What a container run leaves out, since it has no side worktree. */
function containerNote(r: Run): string[] {
  if (sideAllowed(r)) return [];
  // One that failed has its own line; one without a pass had nothing to read.
  const claudeRead = readPasses(passesFile(r)).some((p) => p.name === 'claude' && p.status === 'reviewed');
  const missing = [
    ...(config.BASE_CHECK ? ['the change was not tried on the current base'] : []),
    ...(claudeRead ? ['`claude` reviewed without running code'] : []),
  ];
  return missing.length ? [`This run worked in a container: ${missing.join(', and ')}.`] : [];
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
      : `Implements #${issue}, *${title}*, as the ${approved(r, 'spec')} \`${task.spec}\` and plan \`${task.plan}\` describe.`,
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
  const { checks: c, task: { contract, kind, doneWhen } } = r;
  const saw = askedOf(r) ? `saw nothing of the author's reasoning but the answers to ${askedOf(r)}` : 'never saw the author\'s reasoning';
  return [
    ...(kind === 'bug' ? [`Reproduced on the unfixed code: \`${r.bug.repro}\``] : []),
    `Gates, run by the runner (not the agent): \`${c.gates}\``,
    ...(r.baseCheck.checked ? [`Gates also green when merged with \`${r.base}\`@\`${sha12(r.baseCheck.checked)}\``] : []),
    ...(c.contract ? [`The task contract's verification commands, run by the runner: \`${c.contract}\``] : []),
    `The new tests fail without the change: \`${c.proof}\``,
    ...(r.tester.trial ? [`A tester, a fresh session, used ${r.tester.trial.withApp ? 'the running app' : 'it'} as a person would: ${trialLine(r.tester.trial)}`] : []),
    `A separate verifier, which ${saw}, ${{ accepted: 'accepted it', rejected: 'rejected it', spec_question: `has a question about the ${taskName(r)} (above)` }[r.verdict?.result ?? 'rejected']}: fresh session, round ${r.round}`,
    ...(contract ? [`Task contract \`${contract.id}\` (risk: ${contract.content.risk}): the verifier checked each of its ${contract.content.acceptance.length} acceptance criteria`] : []),
    `Done when: ${doneWhen}`,
    `Diff: ${c.diff}`,
  ].map((l) => `- ${l}`).join('\n');
}
