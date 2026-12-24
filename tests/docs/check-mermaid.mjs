// Every ```mermaid block in README.md and docs/, and what the factory itself draws, must parse with Mermaid.
// Run from the repository root after `npm install mermaid jsdom` in tests/docs.
import { JSDOM } from 'jsdom';
import fs from 'node:fs';
const dom = new JSDOM('<!doctype html><html><body></body></html>');
globalThis.window = dom.window; globalThis.document = dom.window.document;
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
globalThis.DOMParser = dom.window.DOMParser;
const { default: mermaid } = await import('mermaid');
mermaid.initialize({ startOnLoad: false });
const files = ['README.md', ...fs.readdirSync('docs').filter(f => f.endsWith('.md')).map(f => 'docs/' + f)];
let n = 0, bad = 0;
for (const f of files) {
  const blocks = [...fs.readFileSync(f, 'utf8').matchAll(/```mermaid\n([\s\S]*?)```/g)].map(m => m[1]);
  for (const b of blocks) {
    n++;
    try { await mermaid.parse(b); }
    catch (e) { bad++; console.log(`${f}: ${String(e.message || e).split('\n').slice(0, 3).join(' | ')}`); }
  }
}
// Drawn by the factory, from text and numbers that try to break it.
const { flowDiagram } = await import('../../src/lib/mermaid.ts');
const { attemptsChart } = await import('../../src/lib/goal-chart.ts');
const nasty = ['1. "a" <b>x</b> | `c`', '%%{init: {}}%% #35; #quot; ; style:#1;', '$$x^2$$ [d] {e} \\', 'end', 'click subgraph', '- https://x.test @me', '日本語 ☃'];
const at = (number, from, to) => ({ number, from, to, result: 'kept' });
const chart = (metric, target, ...values) => attemptsChart({ better: 'lower' }, { metric, target, baseline: {}, attempts: values.slice(1).map((v, i) => at(i + 1, values[i], v)) });
const drawn = [...nasty.map((t) => flowDiagram(`Words.\nBefore:\n- ${t} -> B\nAfter:\n- ${t} -> ${t}: ${t}\n- ${t} -> B`).markdown),
  ...nasty.map((t) => chart(t, 10, 100, 60, 30, 5)), chart('below zero', -9, -1, -2.5, 3, -0.001), chart('many', 1, ...Array.from({ length: 60 }, (_, i) => 99 - i))];
for (const text of drawn) {
  const blocks = [...(text ?? '').matchAll(/```mermaid\n([\s\S]*?)```/g)].map(m => m[1]);
  if (!blocks.length) { bad++; console.log('nothing was drawn'); }
  for (const b of blocks) {
    n++;
    try { await mermaid.parse(b); }
    catch (e) { bad++; console.log(`${b}${String(e.message || e).split('\n').slice(0, 3).join(' | ')}`); }
  }
}
console.log(`${n} diagram(s), ${bad} failed`);
process.exit(bad ? 1 : 0);
