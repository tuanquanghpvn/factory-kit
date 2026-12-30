import { data, heard, write } from './world.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { Contract } from '../../src/lib/contracts.ts';
import { featureBody, type FeatureParts } from '../../src/lib/feature-body.ts';
import { block, contentHash, finishedBody, finishIssueBody, handoffField, readIssueTemplate } from '../../src/lib/issues.ts';

const contract: Contract = {
  id: 'mul-t01', goal: 'mul', spec_refs: [], depends_on: ['mul-t00'], non_goals: ['Division'],
  acceptance: ['mul(2, 3) is 6', 'mul(2, 0) is 0'], verification: [], risk: 'low',
};
const parts: FeatureParts = {
  title: 'Add mul', overview: 'Callers can multiply.',
  spec: { path: 'docs/specs/mul.md', text: '# Multiply\n\nAdd mul().\n' },
  plan: { path: 'docs/plans/mul.md', text: '# Plan\n\n1. Add mul().\n' },
  contract: { contract, path: 'docs/plans/mul.md' }, doneWhen: '',
  gate: 'full', execution: 'native', requiresTest: false,
  terms: { base: 'main', tests: [] }, handoff: { checked_by: 'triage' },
};
/** The finished body of these parts, which have no problem. */
function finished(change: Partial<FeatureParts> = {}): string {
  const made = featureBody({ ...parts, ...change });
  assert.ok('body' in made, JSON.stringify(made));
  const done = finishedBody(made.body, 'feature');
  assert.ok('body' in done, JSON.stringify(done));
  return done.body;
}
function problemOf(change: Partial<FeatureParts>): string {
  let problem = '';
  const { text, ended } = heard(() => {
    const made = featureBody({ ...parts, ...change });
    if ('problem' in made) problem = made.problem;
  });
  assert.deepEqual({ text, ended }, { text: '', ended: false });
  return problem;
}
const count = (line: string, body: string): number => body.split('\n').filter((l) => l === line).length;

test('a body from texts can be read back', () => {
  const body = finished();
  const field = (key: string): string => handoffField(key, block('handoff', body));
  assert.equal(block('spec', body), '# Multiply\n\nAdd mul().');
  assert.equal(block('plan', body), '# Plan\n\n1. Add mul().');
  assert.equal(field('requires_test'), 'false');
  assert.equal(field('checked_by'), 'triage');
  assert.equal(field('task_id'), 'mul-t01');
  assert.equal(field('done_when'), 'mul(2, 3) is 6; mul(2, 0) is 0');
  assert.equal(field('content_sha256'), contentHash('feature', body));
  assert.ok(body.startsWith('## Overview\n\nCallers can multiply.\n'));
});
test('a text without a newline at its end, or with CR, keeps its block whole', () => {
  const body = finished({ spec: { path: 's.md', text: 'A\r\nB' }, plan: { path: 'p.md', text: 'C' } });
  assert.deepEqual([block('spec', body), block('plan', body)], ['A\nB', 'C']);
});
test('a marker in the plan is a problem, not the end of the command', () =>
  assert.match(problemOf({ plan: { path: 'p.md', text: '<!-- factory-spec:begin -->' } }), /^p\.md contains a factory marker/));
test('a marker in any other text is a problem too', () => {
  const marker = 'x\n<!-- factory-spec:begin -->';
  assert.match(problemOf({ spec: { path: 's.md', text: marker } }), /factory marker/);
  assert.match(problemOf({ spec: { path: 's.md', text: '<!-- \rfactory-spec:end -->' } }), /factory marker/);
  assert.match(problemOf({ overview: marker }), /factory marker/);
  assert.match(problemOf({ contract: { contract: { ...contract, acceptance: [marker] }, path: 'p.md' } }), /factory marker/);
});
test('more fields of the handoff block: one line each, and none that is set already', () => {
  assert.match(problemOf({ handoff: { checked_by: 'triage\nrequires_test: false' } }), /handoff field checked_by/);
  assert.match(problemOf({ handoff: { checked_by: 'a\rb' } }), /handoff field checked_by/);
  assert.match(problemOf({ handoff: { 'x: y\nz': 'a' } }), /handoff field/);
  for (const key of ['kind', 'requires_test', 'task_id', 'content_sha256', 'created_at']) assert.match(problemOf({ handoff: { [key]: 'x' } }), new RegExp(`handoff field ${key}`), key);
});
test('a title is one line', () => {
  const file = path.join(data, 'templates/issue-feature.md');
  try {
    write(file, 'T: {{TITLE}}\n{{HANDOFF}}\n{{SPEC}}\n{{PLAN}}\n');
    assert.ok(finished({ title: 'Add\nmul', overview: '' }).startsWith('T: Add mul\n'));
  } finally { fs.rmSync(file, { force: true }); }
});
test('a body over 65000 bytes is a problem', () => {
  const made = finishedBody('x'.repeat(65_001), 'feature');
  assert.match('problem' in made ? made.problem : '', /65001 bytes/);
  assert.ok('body' in finishedBody('x'.repeat(65_000), 'feature'));
});
test('a template of the repository: not valid is a problem, without places for contract and tests they come at the end', () => {
  const file = path.join(data, 'templates/issue-feature.md');
  try {
    write(file, '{{HANDOFF}}\n{{SPEC}}\n');
    assert.match(problemOf({}), /must contain the line \{\{PLAN\}\} exactly once/);
    write(file, '{{HANDOFF}}\n{{SPEC}}\n{{PLAN}}\n');
    const body = finished({ terms: { base: 'main', tests: [{ path: 'test/a.test.js', reason: 'moves' }] } });
    assert.deepEqual([count('## Task contract', body), count('## Tests that may change', body)], [1, 1]);
    assert.ok(body.indexOf('## Tests that may change') < body.indexOf('## Task contract'));
    assert.equal(block('tests', body), '- `test/a.test.js`: moves');
  } finally { fs.rmSync(file, { force: true }); }
});
test('a template of the repository without the line {{OVERVIEW}}: the overview comes first, once', () => {
  const file = path.join(data, 'templates/issue-feature.md');
  try {
    for (const intro of ['Ours.', 'Ours: {{OVERVIEW}}', '> {{OVERVIEW}}', '  {{OVERVIEW}}']) {
      write(file, `${intro}\n\n{{HANDOFF}}\n{{SPEC}}\n{{PLAN}}\n`);
      const body = finished();
      assert.ok(body.startsWith('## Overview\n\nCallers can multiply.\n\n') && body.split('Callers can multiply.').length === 2, body.slice(0, 200));
      assert.equal(handoffField('content_sha256', block('handoff', body)), contentHash('feature', body));
    }
    write(file, 'Ours.\n\n{{OVERVIEW}}\n\n{{HANDOFF}}\n{{SPEC}}\n{{PLAN}}\n');
    assert.ok(finished().startsWith('Ours.\n\n## Overview\n\nCallers can multiply.\n'));
  } finally { fs.rmSync(file, { force: true }); }
});
test('a missing template is a problem; finishIssueBody ends the command with the message of the problem', () => {
  const template = readIssueTemplate('nope.md', []);
  assert.deepEqual(template, { problem: 'template not found: templates/nope.md' });
  assert.deepEqual(heard(() => finishIssueBody('x'.repeat(65_001), 'feature')),
    { text: '[factory] error: issue body is 65001 bytes; GitHub allows 65536. Split the work into smaller issues.\n', ended: true });
});
