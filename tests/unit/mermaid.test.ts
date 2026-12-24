import './world.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attemptsChart } from '../../src/lib/goal-chart.ts';
import type { Attempt } from '../../src/lib/goal.ts';
import { flowDiagram, mermaidLabel } from '../../src/lib/mermaid.ts';

const labels: [text: string, label: string][] = [
  ['API', '"API"'], ['say "hi"; <b>x</b>', "\"say 'hi', ‹b›x‹/b›\""], ['a|b\\c [d] {e} `f`', "\"a/b/c (d) (e) 'f'\""],
  ['%%{init: {}}%% $$x$$', '"\u200b%(init: ())% $x$"'], ['1. first', '"\u200b1. first"'], ['- item', '"\u200b- item"'], ['---', '"\u200b---"'], ['#', '"\u200b#"'], ['1.', '"\u200b1."'],
  ['a _b_ user_id', '"a \u200b_\u200bb\u200b_\u200b user\u200b_\u200bid"'], ['~~x~~', '"\u200b∼∼x∼∼"'], ['www.x.test', '"www\u200b.x.test"'], ['fa:fa-ban', '"fa:\u200bfa-ban"'], ['me@x.test', '"me@\u200bx.test"'], ['R&D', '"R&\u200bD"'], ['*b*\nc', '"\u200b∗b∗ c"'],
  ['see https://x.test', '"see https: //x.test"'], [' \u202e\u200b ', '"?"'], ['x'.repeat(50), `"${'x'.repeat(19)}…"`],
];
for (const [text, label] of labels) test(`a label of ${JSON.stringify(text.slice(0, 20))}`, () => {
  const made = mermaidLabel(text, 20);
  assert.ok(made === label || text.length > 20, made);
  assert.ok(!/["`<>{}[\]|;*]|%%/.test(made.slice(1, -1)) && [...made.replaceAll('\u200b', '')].length <= 22, made);
});

const flow = (before: string, after: string, words = 'It waits no longer.'): string => `${words}\nBefore:\n${before}\nAfter:\n${after}`;
const drawn = (text: string): string => { const f = flowDiagram(text); return 'markdown' in f ? f.markdown : `problem: ${f.problem}`; };
test('a flow before and after: the words first, and what is new is marked in words too', () => {
  const text = drawn(flow('- Browser -> API: posts\n- API -> Database', '- Browser → API: posts\n* `API` -> Queue: hands over\n\n- Queue -> Worker'));
  assert.ok(text.startsWith('It waits no longer.\n\n**Before**\n\n```mermaid\nflowchart LR\n'), text);
  assert.equal(text.match(/```mermaid/g)?.length, 2);
  const after = text.slice(text.indexOf('**After**'));
  assert.match(after, /n1 -->\|"posts"\| n2\n {2}n2 ==>\|"new: hands over"\| n3\n {2}n3 ==>\|"new"\| n4/);
  assert.ok(!text.slice(0, text.indexOf('**After**')).includes('new'));
});
test('when every step is new none is marked', () => assert.ok(!drawn(flow('- A -> B', '- A -> C')).includes('==>')));
test('an arrow of any length is an arrow, and no part of a name', () => {
  assert.equal(drawn(flow('- A --> B\n- B ---> C: x', '- A -> C')), drawn(flow('- A -> B\n- B -> C: x', '- A -> C')));
});
test('a long run of spaces, or an endless one, costs no time', () => {
  const at = Date.now();
  assert.match(drawn(flow(`- A -> ${' '.repeat(1000)}x\r`, '- A -> B')), /flowchart/);
  assert.ok(Date.now() - at < 500, `${Date.now() - at} ms`);
  assert.match(drawn(flow(`- A -> ${'b '.repeat(400)}`, '- A -> B')), /longer than 300/);
});
test('the sentence can do nothing in the pull request', () => {
  const said = drawn(flow('- A -> B', '- A -> C', '``` <b>x</b> [a](https://x.test) ![b](c) fixes #12 @someone')).split('\n')[0]!;
  assert.ok(!/^`|<b>|\]\(|:\/\/x|#12|@someone/.test(said), said);
  assert.ok(!/^~/.test(drawn(flow('- A -> B', '- A -> C', '~~~ x'))));
});
const steps = (n: number): string => Array.from({ length: n }, (_, i) => `- a${i} -> b${i}`).join('\n');
const bad: [name: string, text: string, why: RegExp][] = [
  ['no sides', 'Only words.', /needs "Before:"/], ['no words', flow('- A -> B', '- A -> C', ''), /no sentence/], ['the wrong order', 'w\nAfter:\n- A -> B\nBefore:\n- A -> C', /needs/],
  ['a side without steps', flow('', '- A -> B'), /no steps/], ['a chain', flow('- A -> B -> C', '- A -> B'), /not a step/], ['a dotted arrow', flow('- A -.-> B', '- A -> B'), /not a step/], ['a label of Mermaid', flow('- A -->|x| B', '- A -> B'), /not a step/], ['Mermaid of its own', flow('- A -> B', 'click n1 "https://x.test"'), /not a step/],
  ['too many steps', flow(steps(13), '- A -> B'), /more than 12/], ['the same twice', flow('- A -> B\n- B -> C', '- B -> C\n- A -> B'), /the same/],
];
for (const [name, text, why] of bad) test(`no diagram: ${name}`, () => assert.match(drawn(text), why));
test('12 steps are drawn', () => assert.ok(drawn(flow(steps(12), '- A -> B')).includes('flowchart')));

// ---- the attempts at a goal ----------------------------------------------------------------
const at = (number: number, from: number, to: number | null, result: Attempt['result'] = 'kept'): Attempt =>
  ({ number, run: 'r', at: '', what: 'w', result, why: '', from, to, spread: 0, samples: [], commit: null, cost_usd: 0 });
const chart = (attempts: Attempt[], target: number | null = 10, metric = 'cost, ms'): string =>
  attemptsChart({ better: 'lower' }, { metric, target, attempts, baseline: { median: 100, spread: 0, samples: [], sha: '', at: '' } });
const some = [at(1, 100, 60), at(2, 60, 70, 'dropped'), at(3, 60, null, 'dropped'), at(4, 60, 15)];
test('every measured attempt, what stood after it, and the target', () => {
  const text = chart(some);
  assert.match(text, /x-axis "Attempt" \["0", "1", "2", "4"\]\n {2}y-axis "cost, ms" 0 --> 104\.5\n {2}bar \[100, 60, 70, 15\]\n {2}line \[100, 60, 60, 15\]\n {2}line \[10, 10, 10, 10\]/);
  assert.match(text, /the target \(10\)\. Lower is better\. 1 attempt gave no number and is not in it\. The table has every attempt/);
  assert.ok(!text.includes('does not start at 0'));
});
test('negative numbers, and an axis that does not start at 0', () => {
  assert.match(chart([at(1, -1, -2), at(2, -2, -4), at(3, -4, -5)], -9), /y-axis "cost, ms" -9\.4 --> -0\.6\n {2}bar \[-1, -2, -4, -5\][^]*The axis does not start at 0/);
});
test('without a target there is no line for one', () => assert.equal(chart(some, null).match(/^ {2}line/gm)?.length, 1));
test('no chart where it helps nobody, or Mermaid cannot read the numbers', () => {
  assert.equal(chart(some.slice(0, 3)), '', 'two measured');
  assert.equal(chart([at(1, 100, 100), at(2, 100, 100), at(3, 100, 100)], 100), '', 'a flat line');
  assert.equal(chart([at(1, 100, 99), at(2, 99, 1e6, 'dropped'), at(3, 99, 98)], 90), '', 'one far off');
  assert.equal(chart([at(1, 3e-9, 2e-9), at(2, 2e-9, 1e-9), at(3, 1e-9, 5e-10)], 1e-10), '', 'exponents');
});
test('large numbers that are close together keep their difference', () => {
  assert.match(chart([at(1, 10000040, 10000030), at(2, 10000030, 10000020), at(3, 10000020, 10000010.5)], null), /y-axis "cost, ms" 10000009\.025 --> 10000041\.475\n {2}bar \[10000040, 10000030, 10000020, 10000010\.5\]/);
});
test('many attempts: the first number and the last ones, and it says so', () => {
  const text = chart(Array.from({ length: 50 }, (_, i) => at(i + 1, 100 - i, 99 - i)));
  assert.match(text, /\["0", "22", "23",.* "50"\]/);
  assert.match(text, /Only the last 29 of 50 measured attempts/);
});
