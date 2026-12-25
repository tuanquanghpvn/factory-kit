import './world.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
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
