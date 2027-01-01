import './world.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LABEL } from '../../src/lib/kit.ts';
import { revertedPrs } from '../../src/lib/reverts.ts';
import { select, type Choice, type Merged } from '../../src/qa/select.ts';

const sha = (n: number): string => String(n).padStart(40, '0');
const pr = (number: number, more: Partial<Merged> & { by?: string; label?: string } = {}): Merged => ({
  number, title: `Change ${number}`, body: '', url: `https://github.com/me/demo/pull/${number}`, author: { login: more.by ?? 'me' }, mergedAt: `2027-01-01T00:00:${String(number).padStart(2, '0')}Z`,
  mergeCommit: { oid: sha(number) }, labels: more.label ? [{ name: more.label }] : [], headRefName: `b${number}`, headRefOid: '', baseRefName: 'main', isCrossRepository: false, ...more,
});
const choose = (all: Merged[], c: Partial<Choice> = {}) => {
  const s = select(all, { mine: ['Me', 'robot'], everyone: false, numbers: [], reverted: new Set(), ...c });
  return { taken: s.taken.map((p) => p.number), open: s.open.map((p) => p.number), others: s.others, reverted: s.reverted };
};

const ALL = [pr(5, { by: 'ann' }), pr(4, { by: 'robot' }), pr(1), pr(2, { label: LABEL.qaPassed }), pr(3, { label: LABEL.qaFailed }), pr(6, { by: 'ann', label: LABEL.qaManual })];
test('mine without a result, oldest first; the factory account counts as me', () => assert.deepEqual(choose(ALL), { taken: [1, 4], open: [3], others: 1, reverted: [] }));
test('everyone', () => assert.deepEqual(choose(ALL, { everyone: true }), { taken: [1, 4, 5], open: [3, 6], others: 0, reverted: [] }));
test('by number: whoever wrote it, also with a result; what is open from earlier still counts', () => assert.deepEqual(choose(ALL, { numbers: [2, 5] }), { taken: [2, 5], open: [3], others: 0, reverted: [] }));
test('a pull request of an account that is gone is nobody\'s', () => assert.deepEqual(choose([pr(1, { author: null })]).taken, []));
test('reverted ones are left out, and named', () => assert.deepEqual(choose(ALL, { reverted: new Set([1, 3]) }), { taken: [4], open: [], others: 1, reverted: [1] }));

const undone = (prs: Merged[], commits: [number, string][] = []): number[] => [...revertedPrs(prs, commits.map(([n, message]) => ({ sha: sha(n), message })))];
test('reverted by a commit', () => assert.deepEqual(undone([pr(1), pr(2)], [[9, `Revert "x"\n\nThis reverts commit ${sha(1)}.`]]), [1]));
test('reverted by a pull request, by its number or its title', () => {
  assert.deepEqual(undone([pr(1), pr(2, { title: 'Revert "Change 1"', body: 'Reverts me/demo#1' })]), [1]);
  assert.deepEqual(undone([pr(1), pr(2, { title: 'Revert "Change 1"' })]), [1]);
});
test('#1 is not #12, and a pull request that only mentions another reverts nothing', () => {
  assert.deepEqual(undone([pr(1), pr(3, { title: 'Revert "y"', body: 'Reverts me/demo#12' })]), []);
  assert.deepEqual(undone([pr(1), pr(3, { body: 'After #1' })]), []);
});
test('words that are no revert', () => {
  assert.deepEqual(undone([pr(1), pr(3, { title: 'Revert to the saved draft', body: 'Follows #1' })]), []);
  assert.deepEqual(undone([pr(1), pr(2), pr(3, { title: 'Revert "Change 2"', body: 'Reverts me/demo#2\n\nIt broke #1' })]), [2]);
  assert.deepEqual(undone([pr(1), pr(12), pr(13, { title: 'Revert "Change 12"', body: 'Reverts https://github.com/me/demo/pull/12' })]), [12]);
});
test('several in one, and one of another repository', () => {
  assert.deepEqual(undone([pr(1), pr(5), pr(6, { title: 'Revert two', body: 'Reverts me/demo#1\nReverts #5' })]), [1, 5]);
  assert.deepEqual(undone([pr(1), pr(3, { title: 'Revert a library', body: 'Reverts other/lib#1' })]), []);
});
test('a revert that was brought back with git\'s own words', () => {
  assert.deepEqual(undone([pr(1), pr(2, { title: 'Revert "Change 1"' }), pr(3, { title: 'Reapply "Change 1"', body: 'Reverts me/demo#2' })]), [2]);
  assert.deepEqual(undone([pr(1), pr(2, { title: 'Revert "Change 1"' }), pr(3, { title: 'Reapply "Change 1"' })]), [2]);
});
test('merge commits: the commit inside a revert that was reverted itself is undone too', () => {
  const prs = [pr(1), pr(2, { title: 'Undo it' }), pr(3, { title: 'Bring it back' })];
  const inside = { sha: sha(20), message: `This reverts commit ${sha(1)}.`, in: sha(2) };
  assert.deepEqual([...revertedPrs(prs, [inside])], [1]);
  assert.deepEqual([...revertedPrs(prs, [inside, { sha: sha(30), message: `This reverts commit ${sha(2)}.`, in: sha(3) }])], [2]);
});
test('a revert that was reverted: the first one is there again', () => {
  const back = [pr(1), pr(2, { title: 'Revert "Change 1"', body: 'Reverts me/demo#1' }), pr(3, { title: 'Revert "Revert "Change 1""', body: 'Reverts me/demo#2' })];
  assert.deepEqual(undone(back), [2]);
});
