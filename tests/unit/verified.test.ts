// The commit that the marker of a pull request keeps for the label factory:verified.
import './world.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prMarkerField, prMarkerValue } from '../../src/lib/queue.ts';
import { withVerified } from '../../src/lib/verified.ts';

const marker = (more = ''): string => `Text.\n\n<!-- factory-pr:v1 impl_base=a${more} base_sha=b trunk=main stacked_on= locked_tests=x.js -->\n`;
test('it is put in, replaced and emptied, and the other fields stay', () => {
  assert.equal(withVerified(marker(), 'c1'), marker(' verified=c1'));
  assert.equal(withVerified(marker(' verified=c1'), 'c2'), marker(' verified=c2'));
  assert.equal(withVerified(marker(' verified=c1'), ''), marker(' verified='));
  assert.equal(prMarkerField(withVerified(marker(), 'c1'), 'locked_tests'), 'x.js');
});
test('a marker without fields gets it too, and a description without a marker stays as it is', () => {
  assert.equal(withVerified('<!-- factory-pr:v1 -->', 'c1'), '<!-- factory-pr:v1 verified=c1 -->');
  assert.equal(withVerified('Text.\n', 'c1'), 'Text.\n');
});
test('only the last marker counts', () => {
  assert.equal(withVerified(marker() + marker(), 'c1'), marker() + marker(' verified=c1'));
});
test('an empty field is not one that is missing', () => {
  assert.equal(prMarkerValue(marker(' verified='), 'verified'), '');
  assert.equal(prMarkerValue(marker(), 'verified'), undefined);
  assert.equal(prMarkerField(marker(), 'verified'), '');
});
