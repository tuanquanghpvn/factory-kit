// A goal: a number that the human wants to move, how it is measured, what may not get worse and the
// limits. Its fields stand in the goal block of the issue, which the hash pins.
import { config } from './config.ts';
import { reachesOutside } from './contracts.ts';
import { linesOf } from './text.ts';

export interface Goal {
  metric: string; command: string;
  files: string[];        // what measures, and what that reads: files or folders, locked for the agent
  checkFiles: string[];   // what the commands below and above run besides: locked too
  toWrite: boolean;       // the repository cannot measure it yet: writing these files is the first phase
  better: 'lower' | 'higher';
  target: string;         // a number, or "10x": ten times better than the baseline
  samples: number;
  noise: string;          // a smaller difference counts as none: a number, or "5%" of what stands
  checks: string[];       // what may not get worse: commands that must exit 0
  maxCost: number;        // USD: no attempt starts once the goal has cost that much
  maxStalled: number;     // attempts one after the other without progress
  maxLines: number;       // changed lines of code, instead of MAX_CHANGED_LINES
}

// ---- the fields in the issue ---------------------------------------------------------
const LISTS = ['measuring_file', 'check_file', 'must_pass'] as const;
const FIELDS = ['metric', 'measure_command', 'measurement', 'better', 'target', 'samples', 'noise',
  'max_cost_usd', 'max_attempts_without_progress', 'max_changed_lines'] as const;
type List = (typeof LISTS)[number];
type Field = (typeof FIELDS)[number];
export type GoalFields = Record<Field, string> & Record<List, readonly string[]>;

export const goalYaml = (f: GoalFields): string => ['```yaml',
  ...FIELDS.flatMap((k) => [`${k}: ${f[k]}`, ...(k === 'measurement' ? [...f.measuring_file.map((v) => `measuring_file: ${v}`), ...f.check_file.map((v) => `check_file: ${v}`)] : [])]),
  ...f.must_pass.map((v) => `must_pass: ${v}`), '```'].join('\n');

const NUMBER = /^-?\d+(?:\.\d+)?$/;
const TIMES = /^(\d+(?:\.\d+)?)x$/;
const PERCENT = /^(\d+(?:\.\d+)?)%$/;
const isCount = (text: string, least: number, most: number): boolean => /^[1-9]\d*$/.test(text) && Number(text) >= least && Number(text) <= most;
/** A path that can be locked: it is also given in a list with commas and as an argument of git. */
export const lockablePath = (p: string): boolean => !p.startsWith(`${config.CONTEXT_DIR}/`) && p !== config.CONTEXT_DIR
  && p.split('/').every((part) => /^[\p{L}\p{N}._+@][\p{L}\p{N}._+@-]*$/u.test(part) && !['.', '..'].includes(part) && part.toLowerCase() !== '.git');

/** The paths without those that lie in a folder of the list. */
export const withoutCovered = (paths: readonly string[]): string[] =>
  [...new Set(paths)].filter((f, _, all) => !all.some((other) => f.startsWith(`${other}/`)));
/** What no agent may change: what measures, and what the commands run. */
export const lockedBy = (goal: Pick<Goal, 'files' | 'checkFiles'>): string[] => withoutCovered([...goal.files, ...goal.checkFiles]);

function commandProblem(name: string, command: string): string {
  if (!command.trim()) return `${name} is empty`;
  if (command.includes('<!--')) return `${name} holds an HTML comment`;
  return reachesOutside(command) ? `${name} runs unattended in a worktree, and this one reaches outside it: ${command}` : '';
}

/** The goal in the text of a goal block, or the first thing that is wrong with it. */
export function parseGoal(text: string): Goal | { problem: string } {
  const lines = linesOf(text);
  const from = lines.indexOf('```yaml');
  const to = lines.indexOf('```', from + 1);
  if (from < 0 || to < 0) return { problem: 'the goal has no fields' };
  const one = new Map<string, string>();
  const many: Record<List, string[]> = { measuring_file: [], check_file: [], must_pass: [] };
  for (const l of lines.slice(from + 1, to)) {
    const [, key = '', value = ''] = /^([a-z_]+): (.*)$/.exec(l) ?? [];
    const list = LISTS.find((k) => k === key);
    if (list) many[list].push(value);
    else if (!FIELDS.some((k) => k === key)) return { problem: `not a field of a goal: ${l}` };
    else if (one.has(key)) return { problem: `${key} is there twice` };
    else one.set(key, value);
  }
  const f = (key: Field): string => one.get(key) ?? '';
  const problem = fieldsProblem(f, many);
  if (problem) return { problem };
  return {
    metric: f('metric'), command: f('measure_command'), files: many.measuring_file, checkFiles: many.check_file, toWrite: f('measurement') === 'to_write',
    better: f('better') === 'lower' ? 'lower' : 'higher', target: f('target'), samples: Number(f('samples')), noise: f('noise'), checks: many.must_pass,
    maxCost: Number(f('max_cost_usd')), maxStalled: Number(f('max_attempts_without_progress')), maxLines: Number(f('max_changed_lines')),
  };
}
function fieldsProblem(f: (key: Field) => string, many: Record<List, string[]>): string {
  const metric = f('metric');
  if (!metric.trim() || metric.length > 100 || /[`|<>]/.test(metric)) return 'metric must be one short line, without ` | < and >';
  const command = [commandProblem('measure_command', f('measure_command')), ...many.must_pass.map((c) => commandProblem('must_pass', c))].find(Boolean);
  if (command) return command;
  if (!['there', 'to_write'].includes(f('measurement'))) return 'measurement must be there or to_write';
  const bad = [...many.measuring_file, ...many.check_file].find((p) => !lockablePath(p));
  if (bad !== undefined) return `measuring_file and check_file must be a path in the repository of letters, digits and . _ + @ -, not: ${bad}`;
  if (f('measurement') === 'to_write' && !many.measuring_file.length) return 'a measurement that is still to be written needs the name of its file (measuring_file)';
  if (!['lower', 'higher'].includes(f('better'))) return 'better must be lower or higher';
  const times = Number(TIMES.exec(f('target'))?.[1] ?? 0);
  if (!NUMBER.test(f('target')) && !(times > 1)) return 'target must be a number, or a factor above 1 as in 10x';
  if (!isCount(f('samples'), 1, 100)) return 'samples must be a whole number from 1 to 100';
  if (!(NUMBER.test(f('noise')) && Number(f('noise')) >= 0) && !PERCENT.test(f('noise'))) return 'noise must be a number of at least 0, or a percentage as in 5%';
  if (!NUMBER.test(f('max_cost_usd')) || !(Number(f('max_cost_usd')) > 0)) return 'max_cost_usd must be a number above 0';
  if (!isCount(f('max_attempts_without_progress'), 1, 100)) return 'max_attempts_without_progress must be a whole number from 1 to 100';
  return isCount(f('max_changed_lines'), 1, 1_000_000) ? '' : 'max_changed_lines must be a whole number of at least 1';
}

// ---- numbers ---------------------------------------------------------------------------
export interface Measure { median: number; spread: number; samples: number[] }
/** A measure of one commit. */
export interface Point extends Measure { sha: string; at: string }

/** The number on the last line that is not empty; null without one. */
export function numberIn(output: string): number | null {
  const last = linesOf(output).map((l) => l.trim()).findLast(Boolean) ?? '';
  return /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(last) && Number.isFinite(Number(last)) ? Number(last) : null;
}
/** The value below which that part of the sorted numbers lies. */
function quantile(sorted: readonly number[], part: number): number {
  const at = (sorted.length - 1) * part;
  const [low, high] = [sorted[Math.floor(at)]!, sorted[Math.ceil(at)]!];
  return low + (high - low) * (at - Math.floor(at));
}
/** The median, and how far the samples lie apart: the middle half of them, so that one outlier does not
 *  count; all of them when there are fewer than four. */
export function summarize(samples: readonly number[]): Measure {
  const sorted = [...samples].sort((a, b) => a - b);
  const spread = sorted.length < 4 ? sorted.at(-1)! - sorted[0]! : quantile(sorted, 0.75) - quantile(sorted, 0.25);
  return { median: quantile(sorted, 0.5), spread, samples: [...samples] };
}

type Direction = Pick<Goal, 'better'>;
type Rules = Pick<Goal, 'better' | 'noise'>;
/** A difference up to this one is noise: what the human said, or more when the samples lie further apart. */
export function noiseBetween(goal: Rules, from: Measure, to: Measure): number {
  const percent = PERCENT.exec(goal.noise)?.[1];
  const said = percent === undefined ? Number(goal.noise) : Math.abs(from.median) * Number(percent) / 100;
  return Math.max(said, from.spread, to.spread);
}
/** How much better TO is; below 0 when it is worse. */
export const gain = (goal: Direction, from: number, to: number): number => (goal.better === 'lower' ? from - to : to - from);
/** 1: better beyond the noise, -1: worse beyond it, 0: no difference that counts. */
export function compare(goal: Rules, from: Measure, to: Measure): -1 | 0 | 1 {
  const by = gain(goal, from.median, to.median);
  return Math.abs(by) <= noiseBetween(goal, from, to) ? 0 : by > 0 ? 1 : -1;
}
/** The target as a number; null when "10x" says nothing, because the baseline is not above 0. */
export function targetFor(goal: Pick<Goal, 'better' | 'target'>, baseline: number): number | null {
  const times = Number(TIMES.exec(goal.target)?.[1] ?? 0);
  if (!times) return Number(goal.target);
  if (baseline <= 0) return null;
  return goal.better === 'lower' ? baseline / times : baseline * times;
}
export const reaches = (goal: Direction, target: number, value: number): boolean => gain(goal, target, value) >= 0;

export const showNumber = (n: number): string => String(Math.abs(n) >= 1000 ? Math.round(n) : Number(n.toPrecision(4)));
/** "812 → 640, 21.2% better". */
export function showChange(goal: Direction, from: number, to: number): string {
  const by = gain(goal, from, to);
  const percent = from === 0 ? showNumber(Math.abs(by)) : `${Math.round(Math.abs(by / from) * 1000) / 10}%`;
  return `${showNumber(from)} → ${showNumber(to)}, ${by === 0 ? 'no difference' : `${percent} ${by > 0 ? 'better' : 'worse'}`}`;
}
export const targetText = (goal: Goal): string => `${goal.better === 'lower' ? 'at most' : 'at least'} ${NUMBER.test(goal.target) ? goal.target
  : `${goal.target.slice(0, -1)} times ${goal.better === 'lower' ? 'lower' : 'higher'} than before`}`;

// ---- the journal ------------------------------------------------------------------------
export interface Attempt {
  number: number; run: string; at: string;
  what: string;                         // in the words of the agent
  result: 'kept' | 'dropped'; why: string;
  from: number; to: number | null;      // the median of what stood and of this attempt; null: not measured
  spread: number | null; samples: number[];
  commit: string | null;                // of a kept one
  cost_usd: number;
}
/** target, cost, stalled: why no attempt follows. */
export type Ended = '' | 'target' | 'cost' | 'stalled';
/** All that was tried for a goal, over all its runs: <data>/bugs/N/journal.json, and goal in run.json. */
export interface Journal {
  metric: string; better: Goal['better']; target: number | null;
  baseline: Point | null; now: Point | null;   // now: what stands
  kept: string;                                // the commit that stands
  attempts: Attempt[];
  since: number;                               // the attempts before this one do not count as stalled
  costs: Record<string, number>;               // USD of each run
  ended: Ended; next: string;                  // next: what would be needed for more, in the words of the agent
}
export const newJournal = (goal: Goal): Journal => ({ metric: goal.metric, better: goal.better, target: null, baseline: null, now: null, kept: '',
  attempts: [], since: 0, costs: {}, ended: '', next: '' });
export const costOf = (j: Pick<Journal, 'costs'>): number => Math.round(Object.values(j.costs).reduce((a, b) => a + b, 0) * 100) / 100;

/** Why the work on a goal ends here, or ''. */
export function endOf(goal: Goal, j: Journal): Ended {
  if (j.now && j.target !== null && reaches(goal, j.target, j.now.median)) return 'target';
  if (costOf(j) >= goal.maxCost) return 'cost';
  const recent = j.attempts.slice(j.since);
  const stalled = recent.length - 1 - recent.findLastIndex((a) => a.result === 'kept');
  return stalled >= goal.maxStalled ? 'stalled' : '';
}
/** A sentence for people: what ended it. */
export function endText(goal: Goal, j: Journal): string {
  if (j.ended === 'target') return 'The target is reached.';
  if (j.ended === 'cost') return `It ended at its cost limit: $${costOf(j)} spent, $${goal.maxCost} allowed.`;
  return `It ended after ${goal.maxStalled} attempt${goal.maxStalled === 1 ? '' : 's'} one after the other without progress.`;
}
const cell = (text: string): string => text.replaceAll('|', '\\|');
/** The attempts as a Markdown table; '' without any. */
export function attemptsTable(goal: Direction, attempts: readonly Attempt[]): string {
  if (!attempts.length) return '';
  return ['| # | What was tried | Effect | Result |', '|---|---|---|---|', ...attempts.map((a) =>
    `| ${a.number} | ${cell(a.what)} | ${a.to === null ? 'not measured' : showChange(goal, a.from, a.to)} | ${a.result === 'kept' ? `**kept** (\`${a.commit?.slice(0, 12)}\`)` : `dropped: ${cell(a.why)}`} |`)].join('\n');
}

// ---- in the description of the pull request -------------------------------------------------------
const REGION = { begin: '<!-- factory-goal:begin', end: '<!-- factory-goal:end -->' };
/** What a review round has to know of the numbers before it. */
export interface Result { baseline: number; now: number; target: number | null }
/** How the goal stands, in a region that a review round replaces. LINES: more about the numbers; WHY: for a target
 *  that is not reached. */
export function resultRegion(goal: Direction, r: Result, lines: string, why: string): string {
  const reached = r.target !== null && reaches(goal, r.target, r.now);
  return [`${REGION.begin} baseline=${r.baseline} now=${r.now} target=${r.target ?? ''} -->`, `## The goal: ${reached ? 'reached' : 'not reached'}`, '',
    `**${showChange(goal, r.baseline, r.now)}.** ${reached ? 'The target is reached.' : `The target is **not** reached.${why && ` ${why}`}`}`, '', lines, REGION.end].join('\n');
}
/** The numbers in the region of BODY; null without a region. */
export function resultIn(body: string): Result | null {
  const [, baseline = '', now = '', target = ''] = /<!-- factory-goal:begin baseline=(\S+) now=(\S+) target=(\S*) -->/.exec(body) ?? [];
  const number = (text: string): number => (text ? Number(text) : NaN);
  if (![baseline, now].every((n) => Number.isFinite(number(n)))) return null;
  return { baseline: number(baseline), now: number(now), target: Number.isFinite(number(target)) ? number(target) : null };
}
/** BODY with another region; as it is without one. */
export function replaceResult(body: string, region: string): string {
  const [from, to] = [body.indexOf(REGION.begin), body.indexOf(REGION.end)];
  return from < 0 || to < from ? body : body.slice(0, from) + region + body.slice(to + REGION.end.length);
}
