// The prompts that share the review guide and the meaning of the severities, with their parts put in.
import './world.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kitFile } from '../../src/lib/kit.ts';
import { mustBeAnswered, parseFindings } from '../../src/lib/reviewers.ts';
import { withPartials } from '../../src/lib/text.ts';

const reviews = ['review-change', 'review-change-claude', 'code-review', 'code-review-codex'];
const rendered = (name: string): string => withPartials(kitFile(`prompts/${name}.md`));

test('every review is told the same way what to look for, and to check what it found', () => {
  for (const name of reviews) {
    const text = rendered(name);
    assert.ok(text.includes('Read the code around each changed line'), name);
    assert.ok(text.includes('Check each finding in the code before you report it'), name);
  }
});
test('reviews and verifiers share one meaning of the severities, and no part is left to put in', () => {
  for (const name of [...reviews, 'verify-feature', 'verify-bug']) {
    const text = rendered(name);
    assert.equal(text.split('A correct action of a user that can fail, or lose their data, is at least `important`').length, 2, name);
    assert.ok(!text.includes('{{>'), name);
  }
});
test('a verifier gives its findings for the runner too, and the summary with every verdict', () => {
  const example = parseFindings(rendered('partials/verifier-findings'));
  assert.equal(example?.length, 1);
  assert.ok(mustBeAnswered(example![0]!));
  for (const name of ['verify-feature', 'verify-bug']) {
    assert.deepEqual(parseFindings(rendered(name)), example, name);
    assert.ok(rendered(name).includes('**Whether you accept or reject**, also write the summary'), name);
  }
});
test('the session of a code review reads both files as they are: nothing in them is left to fill in', () => {
  for (const name of ['review-guide', 'severities']) assert.ok(!rendered(`partials/${name}`).includes('{{'), name);
});
