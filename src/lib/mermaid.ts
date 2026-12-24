// Diagrams as Mermaid text, which GitHub draws by itself: the flow of a change before and after. The runner
// writes the Mermaid; what an agent gives is only names, so it can neither break a diagram nor put in a link.
import { cleanControls, linesOf, shorten } from './text.ts';

const SWAPPED: Record<string, string> = { '"': "'", '`': "'", '<': '‹', '>': '›', '{': '(', '}': ')', '[': '(', ']': ')', '|': '/', '\\': '/', ';': ',', '*': '∗' };
/** Text of others as a quoted label: at most MAX characters, without what means something to Mermaid, to its
 *  Markdown or to HTML. */
export function mermaidLabel(text: string, max: number): string {
  const plain = cleanControls(text.replace(/\s+/g, ' ')).replace(/\p{Cf}/gu, '').replace(/["`<>{}[\]|\\;*]/g, (c) => SWAPPED[c]!)
    .replace(/%%+/g, '%').replace(/\$\$+/g, '$').replaceAll('://', ': //').trim()
    .replace(/^(\d+)[.)]\s+/, '$1: ').replace(/^(?:[-+#]+\s+)+/, '');   // else Mermaid takes it for a list
  return `"${shorten(plain, max) || '?'}"`;
}

export const mermaidBlock = (lines: readonly string[]): string => ['```mermaid', ...lines, '```'].join('\n');

// ---- the flow of a change ----------------------------------------------------------------
interface Step { from: string; to: string; label: string }
const MOST_STEPS = 12;
const STEP = /^[ \t]*[-*][ \t]+(.+?)[ \t]*(?:->|→)[ \t]*(.+?)(?:[ \t]*:[ \t]+(.+?))?[ \t]*$/;
const ARROW = /->|→/;

function stepsIn(lines: readonly string[]): Step[] | string {
  const steps: Step[] = [];
  for (const l of lines.filter((x) => x.trim())) {
    const [, from = '', to = '', label = ''] = STEP.exec(l.replaceAll('`', '')) ?? [];
    if (!from || ARROW.test(to) || ARROW.test(label)) return `not a step: ${shorten(l.trim(), 80)}`;
    steps.push({ from, to, label });
  }
  if (!steps.length) return 'a side of it has no steps';
  return steps.length > MOST_STEPS ? `more than ${MOST_STEPS} steps are no picture` : steps;
}
const same = (a: Step, b: Step): boolean => a.from === b.from && a.to === b.to && a.label === b.label;

/** A step that IS_NEW gets a thick arrow, and the word: not every version of Mermaid shows the difference. */
function drawn(steps: readonly Step[], isNew: (s: Step) => boolean): string {
  const names = [...new Set(steps.flatMap((s) => [s.from, s.to]))];
  const id = (name: string): string => `n${names.indexOf(name) + 1}`;
  return mermaidBlock(['flowchart LR', ...names.map((n) => `  ${id(n)}[${mermaidLabel(n, 40)}]`),
    ...steps.map((s) => {
      const label = [...(isNew(s) ? ['new'] : []), ...(s.label ? [s.label] : [])].join(': ');
      return `  ${id(s.from)} ${isNew(s) ? '==>' : '-->'}${label && `|${mermaidLabel(label, 40)}|`} ${id(s.to)}`;
    })]);
}

/** The section "Flow" of a verifier's summary (prompts/partials/flow-diagram.md) as Markdown, or what is wrong
 *  with it: a sentence that says the change in words, then "Before:" and "After:", each a list of "A -> B: what". */
export function flowDiagram(section: string): { markdown: string } | { problem: string } {
  const lines = linesOf(section);
  const at = (name: string): number => lines.findIndex((l) => l.trim().toLowerCase() === `${name}:`);
  const [b, a] = [at('before'), at('after')];
  if (b < 0 || a < b) return { problem: 'it needs "Before:" and then "After:"' };
  const words = shorten(lines.slice(0, b).join(' '), 400);
  if (!words) return { problem: 'no sentence says the change in words' };
  const before = stepsIn(lines.slice(b + 1, a));
  if (typeof before === 'string') return { problem: before };
  const after = stepsIn(lines.slice(a + 1));
  if (typeof after === 'string') return { problem: after };
  const known = (s: Step): boolean => before.some((x) => same(x, s));
  if (after.every(known) && before.every((s) => after.some((x) => same(x, s)))) return { problem: 'before and after are the same' };
  const some = after.some(known);   // else every step would be marked
  return { markdown: [words, '**Before**', drawn(before, () => false), '**After**', drawn(after, (s) => some && !known(s))].join('\n\n') };
}
