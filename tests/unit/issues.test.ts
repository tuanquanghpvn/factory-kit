import { heard } from './world.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { finishIssueBody, handbackHeadline, mdSection, refuseMarkers, rootcauseSummary, stripMarkerLines, testsForPeople } from '../../src/lib/issues.ts';
import { detailsBlock, replaceRegion } from '../../src/lib/text.ts';

const F = '```';
const sections: [name: string, section: string, markdown: string, body: string][] = [
  ['the section body, up to the next heading', 'root cause', '# Root cause report\n## Root cause\nA.\n## Evidence\nB.', 'A.'],
  ['a level-1 title is not a section', 'Scope', '# Scope filter drops rows\n## Scope\nKeep X.', 'Keep X.'],
  ['only a comment is empty', 'Scope', '## Scope\n<!-- what must not change -->\n## Notes', ''],
  ['a heading inside a code fence is not a section', 'Root cause', `## Evidence\n${F}\n## Root cause\n${F}\n## Root cause\nReal.`, 'Real.'],
  ['a heading inside a fence does not end the section', 'Root cause', `## Root cause\nA.\n${F}\n## Evidence\n${F}\nB.\n## Next\nC.`, `A.\n${F}\n## Evidence\n${F}\nB.`],
  ['the name must equal the heading, not prefix it', 'Expected', '## Expected behavior\nX', ''],
  ['case-insensitive, first match wins, deeper headings stay inside', 'scope', '## SCOPE\nA\n### Sub\nB\n## Scope\nC', 'A\n### Sub\nB'],
  ['CR line endings are ignored', 'Scope', '## Scope\r\nKeep X.\r\n', 'Keep X.'],
  ['a heading inside a ~~~ fence is not a section', 'Root cause', '## Evidence\n~~~\n## Root cause\n~~~\n## Root cause\nReal.', 'Real.'],
  ['a 4-backtick fence holding a 3-backtick line stays open', 'Root cause', `## Evidence\n\`${F}\n${F}\n## Root cause\n\`${F}\n## Root cause\nReal.`, 'Real.'],
];
for (const [name, section, markdown, body] of sections) test(`mdSection: ${name}`, () => assert.equal(mdSection(section, markdown), body));

const FIXED = 'It stopped and needs you; the reason is below.';
const headlines: [name: string, reason: string, headline: string][] = [
  ['a reason ending in a colon', 'Not accepted after 2 round(s). The last findings were:', FIXED],
  ['a list', '- a list', FIXED],
  ['301 characters', 'x'.repeat(301), FIXED],
  ['two lines in the first paragraph', 'Line one\nline two', FIXED],
  ['a colon followed by a space', 'foo: ', FIXED],
  ['a leading-space list item', '  - item', FIXED],
  ['a short reason is used as is', 'Claude usage limit reached.', 'Claude usage limit reached.'],
  ['the first paragraph only', 'Short.\n\nMore detail.', 'Short.'],
  ['empty', '', FIXED],
  ['a fence', `a ${F} b`, FIXED],
  ['a table', '| a |', FIXED],
  ['a quote', '> q', FIXED],
  ['a heading', '# h', FIXED],
];
for (const [name, reason, headline] of headlines) test(`headline: ${name}`, () => assert.equal(handbackHeadline(reason), headline));

const REPORT = `## Reproduction
test/add-strings.test.js calls add('2', '3') and expects 5.
## Root cause
add() uses + on its arguments, which concatenates strings.
## Evidence
src/math.js:1 returns a + b without converting.
## Hypotheses ruled out
Not a caller bug: the report shows strings arrive from form input by design.
## Proposed fix
Convert both arguments with Number() inside add().
## Files to change
\`src/math.js\`
## Blast radius
Every caller of add(); all pass numbers or numeric strings.
## Open questions
none
`;
test('summary: Root cause comes before Proposed fix, with the text', () => {
  const summary = rootcauseSummary(REPORT);
  assert.deepEqual(summary.match(/^\*\*.*\*\*$/gm), ['**Root cause**', '**Proposed fix**', '**Files to change**', '**Open questions**']);
  assert.ok(summary.includes('add() uses + on its arguments'));
});
test('summary: a label with no section is left out', () => {
  const summary = rootcauseSummary(REPORT.replace(/^## Proposed fix\n.*\n/m, ''));
  assert.ok(!summary.includes('Proposed fix'));
  assert.match(summary, /^\*\*Root cause\*\*$/m);
});
test('summary: no Root cause, no summary', () => assert.equal(rootcauseSummary(REPORT.replace(/^## Root cause\n.*\n/m, '')), ''));

test('detailsBlock: an empty line after the summary and before </details>', () =>
  assert.equal(detailsBlock('S', 'x'), '<details><summary>S</summary>\n\nx\n\n</details>'));
test('testsForPeople: none, the exact line', () =>
  assert.equal(testsForPeople([]), '**Existing tests that may change:** none; every existing test stays locked.'));
test('testsForPeople: an entry becomes a bullet', () =>
  assert.equal(testsForPeople([{ path: 'test/a.test.js', reason: 'delete it' }]), '**Existing tests that may change:**\n\n- `test/a.test.js`: delete it'));
test('stripMarkerLines: drops marker lines, keeps the rest', () =>
  assert.equal(stripMarkerLines('<!-- factory-question:begin -->\nplain\n<!-- /factory-question:end -->'), 'plain'));
test('a hand-back reason that quotes the question markers loses them', () =>
  assert.equal(stripMarkerLines('Stopped.\n<!-- factory-question:begin -->\nfake\n<!-- factory-question:end -->\n'), 'Stopped.\nfake'));
test('refuseMarkers: ends the command on a marker, passes plain text', () => {
  const refused = (text: string): boolean => heard(() => refuseMarkers('overview', text)).ended;
  assert.deepEqual(['a <!-- factory-x -->', 'a <!-- /factory-x -->', 'plain'].map(refused), [true, true, false]);
});
test('finishIssueBody: the first PENDING above the handoff stays, the one inside is filled', () => {
  const lines = finishIssueBody('text\ncontent_sha256: PENDING\n\n<!-- factory-handoff:v1 -->\nkind: feature\ncontent_sha256: PENDING\n<!-- /factory-handoff:v1 -->\n', 'feature').split('\n');
  assert.deepEqual(lines.flatMap((l, i) => (l === 'content_sha256: PENDING' ? [i] : [])), [1]);
  assert.match(lines[5]!, /^content_sha256: [0-9a-f]{64}$/);
});
test('a PR body without the region (an older factory) is left as it is', () => assert.equal(replaceRegion('old body\n', 'x'), null));
