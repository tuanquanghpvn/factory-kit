// The arithmetic of the reports.
import type { Run } from './records.ts';

export const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);
/** With so many decimals. */
export const rounded = (value: number, decimals: number): number => Math.round(value * 10 ** decimals) / 10 ** decimals;
export const mean = (values: readonly number[], decimals = 1): number | null => (values.length ? rounded(sum(values) / values.length, decimals) : null);
/** A as a whole percentage of B; null without any. */
export const percent = (a: number, b: number): number | null => (b > 0 ? Math.round((a / b) * 100) : null);
export const present = <T>(values: readonly (T | null | undefined)[]): T[] => values.filter((v) => v !== null && v !== undefined);
export const unique = <T extends string>(values: readonly T[]): T[] => [...new Set(values)].sort();

type Key = string | null;
/** In groups with the same key, sorted by it. */
export function grouped<T>(items: readonly T[], keyOf: (item: T) => Key | undefined): [key: Key, items: T[]][] {
  const groups = new Map<Key, T[]>();
  for (const item of items) {
    const key = keyOf(item) ?? null;
    const group = groups.get(key);
    if (group) group.push(item); else groups.set(key, [item]);
  }
  return [...groups].sort(([a], [b]) => (a === b ? 0 : a === null || (b !== null && a < b) ? -1 : 1));
}
export interface Count { key: Key; count: number }
/** How often each value is there, the most frequent first. */
export const counts = (values: readonly (Key | undefined)[]): Count[] =>
  grouped(values, (v) => v).map(([key, all]) => ({ key, count: all.length })).sort((a, b) => b.count - a.count);

export const costOf = (run: Run): number => run.claude?.cost_usd ?? 0;
export const roundsOf = (runs: readonly Run[]): NonNullable<Run['rounds']> => runs.flatMap((r) => r.rounds ?? []);
export const deniedIn = (runs: readonly Run[]): string[] => runs.flatMap((r) => (r.claude?.calls ?? []).flatMap((c) => c.denied ?? []));
export const checksFailedIn = (runs: readonly Run[]): string[] => roundsOf(runs).flatMap((r) => r.categories ?? []);
const JUDGES = ['verifier', 'reviewer', 'tester'];
/** The permission mode the agents that write code ran in: what Claude Code said, else the setting. Older
 *  versions recorded none and knew only dontAsk. */
const modeOf = (run: Run): string => (run.claude?.calls ?? []).findLast((c) => !JUDGES.includes(c.role))?.permission_mode
  ?? String(run.config?.['IMPLEMENT_PERMISSION_MODE'] ?? 'dontAsk');
/** The hand-back rate and the cost of each mode, over runs that did work. */
export const byPermissionMode = (worked: readonly Run[]): { mode: string; runs: number; handed_back_pct: number | null; cost_per_run: number }[] =>
  grouped(worked, modeOf).map(([mode, own]) => ({ mode: String(mode), runs: own.length,
    handed_back_pct: percent(withOutcome(own, 'parked').length, own.length), cost_per_run: rounded(sum(own.map(costOf)) / own.length, 2) }));
export const withOutcome = (runs: readonly Run[], ...outcomes: string[]): Run[] => runs.filter((r) => outcomes.includes(r.outcome ?? ''));
