// Every ```mermaid block in README.md and docs/ must parse with Mermaid. What the factory itself draws is rendered,
// with the newest Mermaid and with 11, which reads labels as Markdown: each label must show as it is written.
// Run from the repository root after `npm install mermaid mermaid11@npm:mermaid@11.4.1 jsdom` in tests/docs.
import { JSDOM, VirtualConsole } from 'jsdom';
import fs from 'node:fs';
const { window } = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
for (const k of ['document', 'navigator', 'DOMParser', 'XMLSerializer', 'Element', 'HTMLElement', 'SVGElement', 'Node', 'getComputedStyle']) {
  Object.defineProperty(globalThis, k, { value: window[k], configurable: true });
}
globalThis.window = window;
globalThis.requestAnimationFrame = (f) => setTimeout(f, 0);
// jsdom has no layout: every text is as large as the others.
const box = () => ({ x: 0, y: 0, width: 80, height: 20, top: 0, left: 0, right: 80, bottom: 20 });
Object.assign(window.SVGElement.prototype, { getBBox: box, getComputedTextLength: () => 80 });
window.Element.prototype.getBoundingClientRect = box;
const { default: mermaid } = await import('mermaid');
const { default: mermaid11 } = await import('mermaid11');
for (const m of [mermaid, mermaid11]) m.initialize({ startOnLoad: false });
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
/** What is wrong with BLOCK as M draws it, or ''. */
const shown = (text) => text.replace(/[\s\u200b]/g, '');
async function wrong(m, block) {
  try {
    const { svg } = await m.render(`d${++n}`, block);
    const page = new window.DOMParser().parseFromString(svg, 'text/html');
    page.querySelectorAll('style').forEach((s) => s.remove());
    const markup = page.querySelector('a, em, strong, i, b, del, s, code');
    if (markup) return `it has a <${markup.localName}>`;
    const text = shown(page.body.textContent);
    const lost = [...block.matchAll(/"([^"]*)"/g)].map((x) => x[1]).find((label) => !text.includes(shown(label)));
    return lost === undefined ? '' : `it does not show ${JSON.stringify(lost)}`;
  } catch (e) { return String(e.message || e).split('\n').slice(0, 3).join(' | '); }
}
// Drawn by the factory, from text and numbers that try to break it.
const { flowDiagram } = await import('../../src/lib/mermaid.ts');
const { attemptsChart } = await import('../../src/lib/goal-chart.ts');
const nasty = ['1. "a" <b>x</b> | `c`', '%%{init: {}}%% #35; #quot; ; style:#1;', '$$x^2$$ [d] {e} \\', 'end', 'click subgraph', '- https://x.test @me', '日本語 ☃',
  '_a_ __b__ user_id', '~a~ ~~b~~', 'www.x.test', 'fa:fa-ban fab:fa-x', 'me@x.test', '&lt;b&gt; R&D', '1.', '#', '# x', '---', '+', '===', '1) x', '> x'];
const at = (number, from, to) => ({ number, from, to, result: 'kept' });
const chart = (metric, target, ...values) => attemptsChart({ better: 'lower' }, { metric, target, baseline: {}, attempts: values.slice(1).map((v, i) => at(i + 1, values[i], v)) });
const drawn = [...nasty.map((t) => flowDiagram(`Words.\nBefore:\n- ${t} -> B\nAfter:\n- ${t} -> C: ${t}\n- ${t} -> B`).markdown),
  ...nasty.map((t) => chart(t, 10, 100, 60, 30, 5)), chart('below zero', -9, -1, -2.5, 3, -0.001), chart('many', 1, ...Array.from({ length: 60 }, (_, i) => 99 - i))];
for (const text of drawn) {
  const blocks = [...(text ?? '').matchAll(/```mermaid\n([\s\S]*?)```/g)].map(m => m[1]);
  if (!blocks.length) { bad++; console.log('nothing was drawn'); }
  for (const b of blocks) {
    for (const [name, m] of [['newest', mermaid], ['11', mermaid11]]) {
      const why = await wrong(m, b);
      if (why) { bad++; console.log(`${b}Mermaid ${name}: ${why}`); }
    }
  }
}
console.log(`${n} diagram(s), ${bad} failed`);
process.exit(bad ? 1 : 0);
