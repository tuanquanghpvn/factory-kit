// The journal of a goal: every attempt so far, kept over all runs next to the approved measurement, and
// what agents and people read of it.
import fs from 'node:fs';
import path from 'node:path';
import { readJson, writeJson } from '../lib/files.ts';
import { attemptsTable, costOf, endText, reaches, showChange, showNumber, targetText, type Goal, type Journal, type Point } from '../lib/goal.ts';
import { bugDir, inContext, record, type Run } from './run.ts';

const journalFile = (r: Run): string => path.join(bugDir(r), 'journal.json');
export const readJournal = (r: Run): Journal | null => readJson<Journal>(journalFile(r));
export const goalOf = (r: Run): Goal => r.task.goal!;
export const journalOf = (r: Run): Journal => r.goal.journal!;

/** On disk and in run.json, with what this run has cost so far. */
export function saveJournal(r: Run): void {
  const j = journalOf(r);
  if (!j.ended) j.costs[r.id] = r.json.claude.cost_usd;   // later calls check and review what stands
  fs.mkdirSync(bugDir(r), { recursive: true });
  writeJson(journalFile(r), j);
  record(r, { goal: j });
}

const kept = (j: Journal): number => j.attempts.filter((a) => a.result === 'kept').length;
/** Where it stands, on one line that the runner writes. */
export function measureLine(r: Run): string {
  const review = r.goal.review;
  const j = r.goal.journal;
  const at = review?.after ?? j?.now;
  if (!at) return 'MEASURE: status=NOT_RUN';
  const before = review?.before ?? j?.baseline;
  const target = j?.target ?? null;
  return `MEASURE: before=${before ? showNumber(before.median) : '?'} now=${showNumber(at.median)} spread=${showNumber(at.spread)} samples=${at.samples.length}`
    + (target === null ? '' : ` target=${showNumber(target)} reached=${reaches(goalOf(r), target, at.median) ? 'yes' : 'no'}`);
}
const samplesOf = (p: Point): string => `${p.samples.length} sample(s), spread ${showNumber(p.spread)}`;

/** Where the number stood, stands and should be. */
function standing(r: Run): string {
  const [goal, j] = [goalOf(r), journalOf(r)];
  return [`- **${goal.metric}** (${goal.better} is better), measured by the runner with \`${goal.command}\``,
    ...(j.baseline ? [`- Before: ${showNumber(j.baseline.median)} (${samplesOf(j.baseline)})`] : []),
    ...(j.now ? [`- Now: ${showNumber(j.now.median)} (${samplesOf(j.now)})`] : []),
    `- Target: ${targetText(goal)}${j.target === null || goal.target === String(j.target) ? '' : `, so ${showNumber(j.target)}`}`].join('\n');
}
/** For the agents, in the context folder. */
export function giveJournal(r: Run): void {
  const [goal, j] = [goalOf(r), journalOf(r)];
  const table = attemptsTable(goal, j.attempts);
  fs.writeFileSync(inContext(r, 'journal.md'), `# The attempts so far\n\n${standing(r)}\n\n${table || 'None yet.'}\n`);
}
/** For the pull request, and for a hand-back when nothing was kept. */
export function goalSection(r: Run): string {
  const [goal, j] = [goalOf(r), journalOf(r)];
  const change = j.baseline && j.now ? `**${showChange(goal, j.baseline.median, j.now.median)}.** ` : '';
  const reached = j.target !== null && j.now && reaches(goal, j.target, j.now.median);
  return [`## The goal: ${reached ? 'reached' : 'not reached'}`,
    `${change}${reached ? 'The target is reached.' : `${j.ended === 'target' ? 'The attempts reached the target, and later corrections cost some of it.' : endText(goal, j)} The target is **not** reached.`}`,
    `${standing(r)}\n- Attempts: ${j.attempts.length}, kept: ${kept(j)}. Cost of the attempts: $${costOf(j)} of at most $${goal.maxCost}`,
    attemptsTable(goal, j.attempts),
    ...(!reached && j.next ? [`**What more would take**, in the words of the agent: ${j.next}`] : [])].filter(Boolean).join('\n\n');
}
