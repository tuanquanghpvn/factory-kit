// The journal of a goal: every attempt so far, kept over all runs next to the approved measurement, and
// what agents and people read of it.
import fs from 'node:fs';
import path from 'node:path';
import { readJson, writeJson } from '../lib/files.ts';
import { attemptsTable, compare, costOf, endText, reaches, resultRegion, showChange, showNumber, targetText, type Goal, type Journal, type Point } from '../lib/goal.ts';
import { writeIn } from '../lib/worktree-files.ts';
import { attemptsChart } from '../lib/goal-chart.ts';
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
  const { review, journal: j } = r.goal;
  const at = review?.after ?? j?.now;
  if (!at) return 'MEASURE: status=NOT_RUN';
  const before = review?.baseline ?? j?.baseline?.median;
  const target = review ? review.target : j?.target ?? null;
  return `MEASURE: before=${before === undefined ? '?' : showNumber(before)} now=${showNumber(at.median)} spread=${showNumber(at.spread)} samples=${at.samples.length}`
    + (target === null ? '' : ` target=${showNumber(target)} reached=${reaches(goalOf(r), target, at.median) ? 'yes' : 'no'}`);
}
const samplesOf = (p: Point): string => `${p.samples.length} sample(s), spread ${showNumber(p.spread)}`;

/** Where the number stood, stands and should be. */
function standing(goal: Goal, before: string | null, now: Point | null, target: number | null): string {
  return [`- **${goal.metric}** (${goal.better} is better), measured by the runner with \`${goal.command}\``,
    ...(before === null ? [] : [`- Before: ${before}`]),
    ...(now ? [`- Now: ${showNumber(now.median)} (${samplesOf(now)})`] : []),
    `- Target: ${targetText(goal)}${target === null || goal.target === String(target) ? '' : `, so ${showNumber(target)}`}`].join('\n');
}
const baselineOf = (j: Journal): string | null => (j.baseline ? `${showNumber(j.baseline.median)} (${samplesOf(j.baseline)})` : null);
/** For the agents, in the context folder. */
export function giveJournal(r: Run): void {
  const [goal, j] = [goalOf(r), journalOf(r)];
  const table = attemptsTable(goal, j.attempts);
  writeIn(inContext(r, 'journal.md'), `# The attempts so far\n\n${standing(goal, baselineOf(j), j.now, j.target)}\n\n${table || 'None yet.'}\n`);
}
/** For the pull request: the numbers, from one pair of measurements, and every attempt. */
export function goalSection(r: Run): string {
  const [goal, j] = [goalOf(r), journalOf(r)];
  const now = { baseline: j.baseline!.median, now: j.now!.median, target: j.target };
  const reached = j.target !== null && reaches(goal, j.target, now.now);
  const why = j.ended === 'target' ? 'The attempts reached the target, and later corrections cost some of it.' : endText(goal, j);
  return [resultRegion(goal, now, standing(goal, baselineOf(j), j.now, j.target), why),
    `Attempts: ${j.attempts.length}, kept: ${kept(j)}. Cost of the attempts: $${costOf(j)} of at most $${goal.maxCost}`,
    attemptsChart(goal, j),
    attemptsTable(goal, j.attempts),
    ...(!reached && j.next ? [`**What more would take**, in the words of the agent: ${j.next}`] : [])].filter(Boolean).join('\n\n');
}
/** The commit whose number the pull request gives; '' when none was measured. */
export const measuredHead = (r: Run): string => (r.human ? r.goal.review?.after.sha : r.goal.journal?.now?.sha) ?? '';
/** For the answer to a review: what the round did to the number. */
export function roundLine(r: Run): string {
  const { review } = r.goal;
  if (!review) return '';
  const goal = goalOf(r);
  const { target, before, after } = review;
  const change = before ? `measured before and after this round: ${showChange(goal, before.median, after.median)}` : `measured after this round: ${showNumber(after.median)} (before it, it could not be measured)`;
  const worse = before && compare(goal, before, after) === -1 ? `. **That is worse beyond the noise**: decide whether ${r.steward ? 'the repair' : 'what you asked for'} is worth it` : '';
  const missed = target === null || reaches(goal, target, after.median) ? ''
    : `. **The target (${showNumber(target)}) is ${before && reaches(goal, target, before.median) ? 'missed now' : 'not reached'}**`;
  const merged = r.merge ? `. This round merged \`${r.base}\`, which can have changed the number too` : '';
  return `- ${goal.metric}, ${change}${worse}${missed}${merged}\n`;
}
/** The same region after a review round; '' when the round did not measure. */
export function reviewedResult(r: Run): string {
  const { review } = r.goal;
  if (!review) return '';
  const goal = goalOf(r);
  const { baseline, target, before, after } = review;
  const lost = target !== null && before && reaches(goal, target, before.median) ? `It was, before ${r.steward ? 'the steward repaired this pull request' : 'the changes that a review asked for'}.` : '';
  return resultRegion(goal, { baseline, now: after.median, target }, `${standing(goal, showNumber(baseline), after, target)}\n- Measured again after ${r.steward ? 'a round of the steward' : 'a review'} (run \`${r.id}\`); the attempts below were measured before it`, lost);
}
