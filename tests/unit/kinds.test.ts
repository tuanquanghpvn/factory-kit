import assert from 'node:assert/strict';
import { test } from 'node:test';
import { branchOf, folderOf, isKind, kindOfBranch, kindOfPhase, KINDS } from '../../src/lib/kinds.ts';

test('each kind has its branch and its folder, and is known by the branch', () => {
  assert.deepEqual(KINDS.map((k) => `${branchOf(k, 7)} ${folderOf(k, 7)}`), ['factory/feat-7 feat-7', 'factory/fix-7 fix-7', 'factory/goal-7 goal-7']);
  for (const kind of KINDS) assert.equal(kindOfBranch(branchOf(kind, 7)), kind);
  assert.equal(kindOfBranch('main'), undefined);
});
test('a kind is one of three words', () => {
  assert.ok(KINDS.every(isKind));
  assert.ok(!isKind('toString') && !isKind(''));
});
test('the kind of a phase', () => {
  assert.deepEqual(['feature', 'investigate', 'fix', 'measure', 'goal'].map(kindOfPhase), ['feature', 'bug', 'bug', 'goal', 'goal']);
});
