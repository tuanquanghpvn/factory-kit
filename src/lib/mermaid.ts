// Diagrams as Mermaid text, which GitHub draws by itself: the flow of a change before and after. The runner
// writes the Mermaid; what an agent gives is only names, so it can neither break a diagram nor put in a link.
import { cleanControls, inertLine, linesOf, shorten } from './text.ts';

const SWAPPED: Record<string, string> = { '"': "'", '`': "'", '<': '‹', '>': '›', '{': '(', '}': ')', '[': '(', ']': ')', '|': '/', '\\': '/', ';': ',', '*': '∗', '~': '∼' };
const GAP = '\u200b';   // takes no room, and what it parts is no sign any more
/** Text of others as a quoted label: at most MAX characters, without what means something to Mermaid, to HTML or to
 *  Markdown, as which Mermaid 11 reads a label (tests/docs/check-mermaid.mjs draws them). */
export function mermaidLabel(text: string, max: number): string {
  const plain = cleanControls(text.replace(/\s+/g, ' ')).replace(/\p{Cf}/gu, '').replace(/["`<>{}[\]|\\;*~]/g, (c) => SWAPPED[c]!)
    .replace(/%%+/g, '%').replace(/\$\$+/g, '$').replaceAll('://', ': //').trim();
  const inert = shorten(plain, max).replaceAll('_', `${GAP}_${GAP}`)
    .replace(/[@&](?=\S)|www(?=\.)|:(?=fa-)/gi, `$&${GAP}`)   // an address, an entity, an icon
    .replace(/^(?=[^\p{L}\p{N}\u200b]|\d+[.)])/u, GAP);         // a list, a heading, a rule
  return `"${inert || '?'}"`;
}

export const mermaidBlock = (lines: readonly string[]): string => ['```mermaid', ...lines, '```'].join('\n');

// ---- the flow of a change ----------------------------------------------------------------
interface Step { from: string; to: string; label: string }
const MOST_STEPS = 12;
const LONGEST = 300;
const STEP = /^[-*] (.+?) ?(?:-+>|→) ?(.+?)(?: ?: (.+))?$/;   // of a line with single spaces
const ARROW = /->|→/;

function stepsIn(lines: readonly string[]): Step[] | string {
  const steps: Step[] = [];
  for (const l of lines.filter((x) => x.trim())) {
    const line = l.replaceAll('`', '').replace(/\s+/g, ' ').trim();
    if (line.length > LONGEST) return `a step is longer than ${LONGEST} characters`;
    const [, from = '', to = '', label = ''] = STEP.exec(line) ?? [];
    // Also not the other arrows of Mermaid, nor its labels.
    if (!from || / [-.=]+$|<$/.test(from) || to.startsWith('|') || ARROW.test(to) || ARROW.test(label)) return `not a step: ${shorten(l.trim(), 80)}`;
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
  // Its first sign could open a block of code that takes in all that follows.
  const words = inertLine(shorten(lines.slice(0, b).join(' '), 400), 400).replace(/^(?=[^\p{L}\p{N}])/u, GAP);
  if (words === '') return { problem: 'no sentence says the change in words' };
  const before = stepsIn(lines.slice(b + 1, a));
  if (typeof before === 'string') return { problem: before };
  const after = stepsIn(lines.slice(a + 1));
  if (typeof after === 'string') return { problem: after };
  const known = (s: Step): boolean => before.some((x) => same(x, s));
  if (after.every(known) && before.every((s) => after.some((x) => same(x, s)))) return { problem: 'before and after are the same' };
  const some = after.some(known);   // else every step would be marked
  return { markdown: [words, '**Before**', drawn(before, () => false), '**After**', drawn(after, (s) => some && !known(s))].join('\n\n') };
}
