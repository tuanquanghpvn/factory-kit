// What QA saw, and what follows from it: the result of each pull request and whether a release is ready. The agent
// says what it saw of each criterion; what that means is decided here. Reads and writes nothing.
import { parseJson } from '../lib/files.ts';
import { LABEL } from '../lib/kit.ts';
import { cleanText } from '../lib/reviewers.ts';
import { lastJsonBlock } from '../lib/text.ts';
import type { Carried, PlannedCriterion, Result } from './plan.ts';

export interface Seen {
  text: string; result: Result;
  saw: string;                                                       // pass
  steps: string[]; expected: string; actual: string; often: string;  // fail
  reason: string;                                                    // could_not_check, not_on_dev
  suspects: number[];                                                // a failed main flow: pull requests that may have caused it
}
export interface Reply { seen: Seen[]; valid: boolean; costly: { what: string; times: number }[] }

const nothing = { saw: '', steps: [], expected: '', actual: '', often: '', reason: '', suspects: [] };
export const unchecked = (text: string, reason: string): Seen => ({ ...nothing, text, result: 'could_not_check', reason });
/** Only the texts through CLEAN: what the script itself wrote, such as the result, stays as it is. */
export const cleanSeen = (s: Seen, clean: (text: string) => string): Seen => ({
  ...s, text: clean(s.text), saw: clean(s.saw), steps: s.steps.map(clean), expected: clean(s.expected), actual: clean(s.actual), often: clean(s.often), reason: clean(s.reason),
});
const RESULTS: readonly unknown[] = ['pass', 'fail', 'could_not_check', 'not_on_dev'];

/** The last JSON block of a reply, one entry for each criterion. An entry that is not valid, such as a failure nobody
 *  could repeat, leaves its criterion unchecked. Null without a list of them. */
export function readReply(reply: string, criteria: readonly string[]): Reply | null {
  const block = parseJson<{ criteria?: unknown; costly?: unknown }>(lastJsonBlock(reply));
  if (!Array.isArray(block?.criteria)) return null;
  const text = (v: unknown, max = 1000): string => (typeof v === 'string' ? cleanText(v, max).trim() : '');
  const entries = (block.criteria as (Record<string, unknown> | null)[]).map((g) => {
    const number = Number.isInteger(g?.['number']) ? g!['number'] as number : 0;
    const given = criteria[number - 1];
    if (!g || given === undefined) return { number: 0, seen: null };
    const steps = (Array.isArray(g['steps']) ? g['steps'] : [g['steps']]).slice(0, 20).map((s) => text(s, 500)).filter(Boolean);
    const seen: Seen = {
      text: given, result: g['result'] as Result, saw: text(g['saw']), steps, expected: text(g['expected']), actual: text(g['actual']), often: text(g['often'], 200), reason: text(g['reason']),
      suspects: (Array.isArray(g['suspects']) ? g['suspects'] : []).filter((n): n is number => Number.isInteger(n)).slice(0, 10),
    };
    const ok = RESULTS.includes(seen.result) && (seen.result === 'pass' ? seen.saw !== '' : seen.result === 'fail' ? steps.length > 0 && seen.expected !== '' && seen.actual !== '' : seen.reason !== '');
    return { number, seen: ok ? seen : null };
  });
  const seen = criteria.map((c, i) => {
    const own = entries.filter((e) => e.number === i + 1);
    // Of several results for one criterion the worst counts, and no pass next to one that is not valid.
    const worst = (r: Result): Seen | null | undefined => own.find((e) => e.seen?.result === r)?.seen;
    return worst('fail') ?? (own.some((e) => !e.seen) ? unchecked(c, 'what the agent said about it was not valid')
      : worst('not_on_dev') ?? worst('could_not_check') ?? worst('pass') ?? unchecked(c, 'the agent said nothing about it'));
  });
  const all = criteria.every((_, i) => entries.some((e) => e.number === i + 1));
  const costly = (Array.isArray(block.costly) ? block.costly as (Record<string, unknown> | null)[] : [])
    .flatMap((c) => (text(c?.['what'], 300) && Number.isInteger(c!['times']) ? [{ what: text(c!['what'], 300), times: c!['times'] as number }] : [])).slice(0, 20);
  return { seen, valid: (all && entries.every((e) => e.seen)) || seen.some((s) => s.result === 'fail'), costly };
}

// ---- a pull request ------------------------------------------------------------------------
export type Outcome = 'failed' | 'not_tested' | 'manual' | 'passed' | 'skipped';
export const LABEL_OF: Readonly<Record<Outcome, string | null>> = {
  failed: LABEL.qaFailed, not_tested: null, manual: LABEL.qaManual, passed: LABEL.qaPassed, skipped: LABEL.qaSkipped,
};
export const outcomeWithLabel = (labels: readonly string[]): Outcome | null =>
  (Object.keys(LABEL_OF) as Outcome[]).find((o) => LABEL_OF[o] !== null && labels.includes(LABEL_OF[o])) ?? null;

/** The first row that fits counts. */
export function outcomeOf(seen: readonly Pick<Seen, 'result'>[]): Outcome {
  const has = (r: Result): boolean => seen.some((s) => s.result === r);
  return has('fail') ? 'failed' : has('not_on_dev') || !seen.length ? 'not_tested' : has('could_not_check') ? 'manual' : seen.every((s) => s.result === 'pass') ? 'passed' : 'not_tested';
}

/** What a fix showed about a pull request that it fixes. */
export interface Again { from: number; seen: Seen[] }
/** One that was tested. SEEN stands in the order of CRITERIA. A fix also answers for the criteria that failed in the
 *  pull requests it fixes: one that fails again is a failure of the fix. */
export function outcomes(criteria: readonly PlannedCriterion[], seen: readonly Seen[], carried: readonly Carried[]): { outcome: Outcome; seen: Seen[]; again: Again[] } {
  const of = (from?: number): Seen[] => seen.filter((_, i) => criteria[i]?.from === from);
  const again = carried.map(({ from }) => ({ from, seen: of(from) }));
  const failsAgain = carried.flatMap(({ from, criteria: before }) => of(from).filter((s) => s.result === 'fail' && before.some((b) => b.text === s.text && b.result === 'fail')));
  const own = [...of(), ...failsAgain];
  return { outcome: outcomeOf(own), seen: own, again };
}
/** What all fixes of a session together make of the pull requests they fix; one of which nothing new is known is not
 *  in it: it keeps its result. */
export function renewed(all: readonly { number: number; outcome: Outcome; again: readonly Again[] }[]): { number: number; outcome: Outcome; seen: Seen[]; fixes: number[] }[] {
  const tested = all.filter((t) => t.outcome !== 'not_tested');
  const numbers = [...new Set(tested.flatMap((t) => t.again.map((a) => a.from)))];
  return numbers.map((number) => {
    const of = tested.flatMap((t) => t.again.filter((a) => a.from === number).map((a) => ({ fix: t.number, seen: a.seen })));
    const seen = of.flatMap((a) => a.seen);
    return { number, outcome: outcomeOf(seen), seen, fixes: of.map((a) => a.fix) };
  }).filter((r) => r.outcome !== 'not_tested');
}

// ---- the release ---------------------------------------------------------------------------
export interface Standing { number: number; title: string; outcome: Outcome; later: number[] /* merged later, on the same files */ }
export type Conclusion = 'not_ready' | 'ready_without' | 'ready_after_tests' | 'ready';
export interface Release { conclusion: Conclusion; why: string[]; without: number[]; manual: number[] }

const list = (numbers: readonly number[]): string => numbers.map((n) => `#${n}`).join(', ');
/** ALL: the pull requests of this session and those still open from earlier. FLOWS: null when that session gave no valid
 *  reply. The first row that fits is the conclusion, and WHY names the open points of all. */
export function conclude(all: readonly Standing[], flows: readonly Pick<Seen, 'text' | 'result'>[] | null): Release {
  const numbers = (o: Outcome): number[] => all.filter((s) => s.outcome === o).map((s) => s.number);
  const [without, manual, untested] = [numbers('failed'), numbers('manual'), all.filter((s) => !['failed', 'manual', 'passed', 'skipped'].includes(s.outcome)).map((s) => s.number)];
  const needed = all.filter((s) => s.outcome === 'failed').map((s) => ({ number: s.number, later: s.later.filter((n) => !without.includes(n)) })).filter((s) => s.later.length);
  const broken = (flows ?? []).filter((f) => f.result === 'fail');
  const unseen = (flows ?? []).filter((f) => f.result === 'could_not_check' || f.result === 'not_on_dev');
  const stops = [
    ...(flows ? broken.map((f) => `a main flow is broken: ${f.text}`) : ['the main flows were not tested']),
    ...(untested.length ? [`not tested: ${list(untested)}`] : []),
    ...needed.map((s) => `#${s.number} failed and cannot simply be left out: ${list(s.later)} changed the same files later`),
  ];
  const conclusion = stops.length ? 'not_ready' : without.length ? 'ready_without' : manual.length || unseen.length ? 'ready_after_tests' : 'ready';
  return {
    conclusion, without, manual,
    why: [...stops, ...(without.length ? [`failed: ${list(without)}`] : []), ...(manual.length ? [`a person has to test: ${list(manual)}`] : []), ...unseen.map((f) => `a person has to look at a main flow: ${f.text}`)],
  };
}
export const conclusionLine = ({ conclusion, without }: Release): string => ({
  not_ready: 'Not ready for PROD', ready_without: `Ready for PROD without ${list(without)}`, ready_after_tests: 'Ready for PROD after your own tests', ready: 'Ready for PROD',
})[conclusion];
