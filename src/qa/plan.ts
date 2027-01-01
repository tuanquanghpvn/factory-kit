// The plan of a QA session: written by the conversation, approved by the human, checked here.
import { oneLine } from '../lib/text.ts';

export type Result = 'pass' | 'fail' | 'could_not_check' | 'not_on_dev';
/** A criterion of an earlier pull request that did not pass, to look at again with the one that fixes it. */
export interface Carried { from: number; criteria: { text: string; result: Result }[] }
/** What the script knows of a pull request before the plan. */
export interface Input {
  number: number; title: string; url: string; author: string; mergedAt: string; sha: string;
  issue: number | null; kind: 'feature' | 'bug' | null;
  approved: string[];       // the criteria that a person approved, word for word
  approvedText: string;     // the file with the approved spec or bug report, or ''
  carried: Carried[];
  files: string[];          // what it changed
  folder: string;           // its inputs, for the conversation
}

/** how: none is left out with the human's approval, for what no user of DEV can see, such as a test file. from: the pull
 *  request of a carried one. */
export interface PlannedCriterion { text: string; source: 'approved' | 'derived' | 'carried'; from?: number; how: 'browser' | 'api' | 'manual' | 'none'; why?: string }
export interface Costly { what: string; max: number }
export interface PlannedPr { number: number; skip?: string; criteria?: PlannedCriterion[]; data?: string; costly?: Costly[] }
export interface Plan { prs: PlannedPr[] }

const MAX_CRITERIA = 30;
const isText = (v: unknown, max = 2000): v is string => typeof v === 'string' && v.trim() !== '' && v.length <= max;
const same = (a: string, b: string): boolean => oneLine(a.trim()) === oneLine(b.trim());

/** What is wrong with it, a line each; empty when it can run. */
export function planProblems(plan: unknown, inputs: readonly Input[]): string[] {
  const prs = (plan as Partial<Plan> | null)?.prs;
  if (!Array.isArray(prs)) return ['plan.json needs a list "prs"'];
  const problems: string[] = [];
  const numbers = prs.map((p: Partial<PlannedPr> | null) => p?.number);
  for (const i of inputs) if (numbers.filter((n) => n === i.number).length !== 1) problems.push(`#${i.number} must be in the plan once`);
  for (const p of prs as (Partial<PlannedPr> | null)[]) {
    const input = inputs.find((i) => i.number === p?.number);
    if (!p || !input) { problems.push(`#${String(p?.number)} is not one of the pull requests of this session`); continue; }
    problems.push(...prProblems(p, input).map((t) => `#${input.number}: ${t}`));
  }
  return problems;
}
function prProblems(p: Partial<PlannedPr>, input: Input): string[] {
  const criteria: unknown = p.criteria ?? [];
  if (!Array.isArray(criteria)) return ['"criteria" must be a list'];
  if (p.skip !== undefined) {
    return [...(isText(p.skip) ? [] : ['"skip" needs a reason']), ...(criteria.length ? ['it is skipped, and has criteria'] : []),
      ...input.carried.map((c) => `it cannot be skipped: it fixes what QA found in #${c.from}`)];
  }
  const problems: string[] = [];
  const list = criteria as (Partial<PlannedCriterion> | null)[];
  for (const [i, c] of list.entries()) {
    const at = `criterion ${i + 1}`;
    // What was approved has the length that it has.
    if (!isText(c?.text, c?.source === 'derived' ? 2000 : Infinity)) { problems.push(`${at} has no text, or more than 2000 characters`); continue; }
    if (c.from !== undefined && c.source !== 'carried') problems.push(`${at}: "from" is only for one that is carried over`);
    if (!['approved', 'derived', 'carried'].includes(c.source ?? '')) problems.push(`${at}: "source" is approved, derived or carried`);
    if (!['browser', 'api', 'manual', 'none'].includes(c.how ?? '')) problems.push(`${at}: "how" is browser, api, manual or none`);
    if ((c.how === 'manual' || c.how === 'none') && !isText(c.why)) problems.push(`${at}: ${c.how} needs "why"`);
    if (c.how === 'none' && c.source === 'carried') problems.push(`${at}: one that is carried over cannot be left out`);
    const known = c.source === 'approved' ? input.approved : c.source === 'carried' ? input.carried.find((x) => x.from === c.from)?.criteria.map((x) => x.text) ?? [] : null;
    if (known && !known.some((k) => same(k, c.text!))) problems.push(`${at} is not ${c.source === 'approved' ? 'in the words that were approved' : 'one that is carried over'}`);
  }
  const has = (source: string, text: string, from: number): boolean => list.some((c) => c?.source === source && c.from === from && typeof c.text === 'string' && same(c.text, text));
  for (const text of input.approved) if (!list.some((c) => c?.source === 'approved' && typeof c.text === 'string' && same(c.text, text))) problems.push(`an approved criterion is missing: ${oneLine(text).slice(0, 100)}`);
  for (const { from, criteria: open } of input.carried) for (const { text } of open) if (!has('carried', text, from)) problems.push(`a criterion of #${from} is missing: ${oneLine(text).slice(0, 100)}`);
  if (!list.some((c) => c && c.source !== 'carried' && c.how !== 'none')) problems.push('it needs a criterion of its own that is tested, or "skip" with a reason');
  if (list.filter((c) => c?.source === 'derived').length > MAX_CRITERIA) problems.push(`at most ${MAX_CRITERIA} criteria of your own`);
  const costly: unknown = p.costly ?? [];
  if (!Array.isArray(costly) || (costly as (Partial<Costly> | null)[]).some((c) => !isText(c?.what, 300) || !Number.isInteger(c.max) || c.max! < 1 || c.max! > 20)) {
    problems.push('"costly" is a list of {"what": "...", "max": 1 to 20}');
  }
  if (p.data !== undefined && typeof p.data !== 'string') problems.push('"data" is a text');
  return problems;
}
