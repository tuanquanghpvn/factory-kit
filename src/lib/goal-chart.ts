// The attempts at a goal as a chart, in Mermaid text that GitHub draws by itself. The table below it has every
// number: the chart is left out when it would show nothing, or when Mermaid could not draw it.
import type { Attempt, Goal, Journal } from './goal.ts';
import { showNumber } from './goal.ts';
import { mermaidBlock, mermaidLabel } from './mermaid.ts';
import { plural } from './text.ts';

const FEWEST = 3;   // attempts; fewer are read faster in the table
const MOST = 30;    // points; more labels run into each other

/** Writes numbers as Mermaid reads them, to about a 10,000th of RANGE; '' for one that it does not: it knows no
 *  exponent. */
function plainFor(range: number): (n: number) => string {
  const digits = Math.min(100, Math.max(0, 4 - Math.floor(Math.log10(range))));
  return (n) => { const s = String(Number(n.toFixed(digits))); return s.includes('e') ? '' : s; };
}

/** '' without a chart that helps. */
export function attemptsChart(goal: Pick<Goal, 'better'>, j: Pick<Journal, 'metric' | 'baseline' | 'target' | 'attempts'>): string {
  const measured = j.attempts.filter((a): a is Attempt & { to: number } => a.to !== null);
  if (!j.baseline || measured.length < FEWEST) return '';
  const start = measured[0]!.from;   // what the first one was compared with
  const all = [{ name: '0', value: start, stands: start },
    ...measured.map((a) => ({ name: String(a.number), value: a.to, stands: a.result === 'kept' ? a.to : a.from }))];
  const points = all.length > MOST ? [all[0]!, ...all.slice(1 - MOST)] : all;
  const lines = [...points.map((p) => p.stands), ...(j.target === null ? [] : [j.target])];
  const values = [...points.map((p) => p.value), ...lines];
  const [low, high] = [Math.min(...values), Math.max(...values)];
  // All the same, or one attempt so far off that everything else is one flat line.
  if (high === low || Math.max(...lines) - Math.min(...lines) < (high - low) / 20) return '';
  const pad = (high - low) / 20;
  const fromZero = low >= 0 && low < high / 2;
  const axis = [fromZero ? 0 : low - pad, high <= 0 ? Math.min(0, high + pad) : high + pad];
  const plain = plainFor(high - low);
  const row = (numbers: readonly number[]): string => `[${numbers.map(plain).join(', ')}]`;
  if ([...values, ...axis].some((n) => plain(n) === '') || plain(axis[0]!) === plain(axis[1]!)) return '';
  const missing = j.attempts.length - measured.length;
  const said = [
    `Bars: what each attempt measured, kept or not; 0 is before the first. Line: what stood after it${j.target === null ? '' : `; the flat line is the target (${showNumber(j.target)})`}. ${goal.better === 'lower' ? 'Lower' : 'Higher'} is better.`,
    ...(fromZero ? [] : ['The axis does not start at 0.']),
    ...(missing ? [`${plural(missing, 'attempt')} gave no number and ${missing === 1 ? 'is' : 'are'} not in it.`] : []),
    ...(points.length < all.length ? [`Only the last ${MOST - 1} of ${measured.length} measured attempts are in it.`] : []),
    'The table has every attempt.'];
  return `${mermaidBlock(['xychart-beta', `  x-axis "Attempt" [${points.map((p) => `"${p.name}"`).join(', ')}]`,
    `  y-axis ${mermaidLabel(j.metric, 60)} ${axis.map(plain).join(' --> ')}`,
    `  bar ${row(points.map((p) => p.value))}`, `  line ${row(points.map((p) => p.stands))}`,
    ...(j.target === null ? [] : [`  line ${row(points.map(() => j.target!))}`])])}\n\n<sub>${said.join(' ')}</sub>`;
}
