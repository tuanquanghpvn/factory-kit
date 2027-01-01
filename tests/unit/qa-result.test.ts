import './world.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planProblems, type Input, type PlannedCriterion, type PlannedPr, type Result } from '../../src/qa/plan.ts';
import { conclude, outcomeOf, outcomes, readReply, renewed, unchecked, type Outcome, type Seen, type Standing } from '../../src/qa/result.ts';

// ---- the plan ------------------------------------------------------------------------------
const input = (more: Partial<Input> = {}): Input => ({
  number: 1, title: 't', url: '', author: 'me', mergedAt: '', sha: '', issue: null, kind: null, approved: [], approvedText: '', carried: [], files: [], folder: '', ...more,
});
const own: PlannedCriterion = { text: 'it works', source: 'derived', how: 'api' };
const problems = (p: unknown, i = input()): string => planProblems({ prs: [p] }, [i]).join('\n');
test('a plan that can run', () => {
  assert.equal(problems({ number: 1, criteria: [own], data: 'a town', costly: [{ what: 'an image', max: 1 }] }), '');
  assert.equal(problems({ number: 1, skip: 'only docs' }), '');
  assert.equal(problems({ number: 1, criteria: [{ ...own, source: 'approved', text: 'one\n two' }] }, input({ approved: ['one two'] })), '');
});
test('what was approved is never too long or too much', () => {
  const approved = [...Array(40).keys()].map((i) => `${i} ${'x'.repeat(2500)}`);
  assert.equal(problems({ number: 1, criteria: approved.map((text) => ({ text, source: 'approved', how: 'api' })) }, input({ approved })), '');
});
const carried = [{ from: 9, criteria: [{ text: 'old', result: 'fail' as const }] }];
test('a fix with the criteria it brings along', () => {
  assert.equal(problems({ number: 1, criteria: [own, { text: 'old', source: 'carried', from: 9, how: 'api' }] }, input({ carried })), '');
  assert.equal(problems({ number: 1, criteria: [own, { ...own, source: 'approved', text: 'a test file exists', how: 'none', why: 'nobody sees it on DEV' }] }, input({ approved: ['a test file exists'] })), '');
});
for (const [name, p, says, i] of [
  ['not in the plan', { number: 2, criteria: [own] }, '#1 must be in the plan once'], ['nothing to test', { number: 1 }, 'needs a criterion of its own'],
  ['skip without a reason', { number: 1, skip: '' }, 'needs a reason'], ['skip with criteria', { number: 1, skip: 'x', criteria: [own] }, 'has criteria'], ['a fix is skipped', { number: 1, skip: 'x' }, 'cannot be skipped', input({ carried })],
  ['approved words changed', { number: 1, criteria: [{ ...own, source: 'approved', text: 'it mostly works' }] }, 'in the words that were approved', input({ approved: ['it works'] })],
  ['an approved one is missing', { number: 1, criteria: [own] }, 'an approved criterion is missing', input({ approved: ['other'] })],
  ['a carried one is missing', { number: 1, criteria: [own] }, 'a criterion of #9 is missing', input({ carried })],
  ['a carried one of another pull request', { number: 1, criteria: [own, { text: 'old', source: 'carried', from: 8, how: 'api' }] }, 'not one that is carried over', input({ carried })],
  ['a carried one is left out', { number: 1, criteria: [own, { text: 'old', source: 'carried', from: 9, how: 'none', why: 'x' }] }, 'cannot be left out', input({ carried })],
  ['all is left out', { number: 1, criteria: [{ ...own, how: 'none', why: 'x' }] }, 'needs a criterion of its own'], ['left out without why', { number: 1, criteria: [own, { ...own, how: 'none' }] }, 'none needs "why"'],
  ['manual without why', { number: 1, criteria: [{ ...own, how: 'manual' }] }, 'manual needs "why"'], ['no way to test', { number: 1, criteria: [{ ...own, how: 'guess' }] }, '"how" is'], ['empty text', { number: 1, criteria: [{ ...own, text: ' ' }] }, 'has no text'],
  ['"from" where nothing is carried over', { number: 1, criteria: [{ ...own, from: 99 }] }, '"from" is only for'], ['own words that are too long', { number: 1, criteria: [{ ...own, text: 'x'.repeat(2001) }] }, 'more than 2000'],
  ['costly without a number', { number: 1, criteria: [own], costly: [{ what: 'x' }] }, '"costly" is a list'], ['null', null, 'not one of the pull requests'],
] as [string, Partial<PlannedPr> | null, string, Input?][]) test(`refused: ${name}`, () => assert.ok(problems(p, i).includes(says), problems(p, i)));
test('no plan at all', () => { for (const p of [null, {}, { prs: 1 }, 'x']) assert.equal(planProblems(p, [input()]).length, 1); });

// ---- the reply -----------------------------------------------------------------------------
const reply = (criteria: unknown, more = {}): string => `Done.\n\n\`\`\`json\n${JSON.stringify({ criteria, ...more })}\n\`\`\``;
const read = (criteria: unknown): string => { const r = readReply(reply(criteria), ['a', 'b']); return r ? `${r.seen.map((s) => s.result).join(' ')} ${r.valid}` : 'none'; };
const [pass, fail] = [{ result: 'pass', saw: 'x' }, { result: 'fail', steps: ['1'], expected: 'e', actual: 'a' }];
test('a result for each criterion; what is not valid is no pass', () => {
  assert.equal(read([{ number: 1, ...pass }, { number: 2, ...fail }]), 'pass fail true');
  assert.equal(read([{ number: 1, ...pass }]), 'pass could_not_check false');
  assert.equal(read([{ number: 1, ...pass }, { number: 2, result: 'pass' }]), 'pass could_not_check false', 'a pass that names nothing it saw');
  assert.equal(read([{ number: 1, ...pass }, { number: 2, result: 'fail' }]), 'pass could_not_check false', 'a failure nobody can repeat');
  assert.equal(read([{ number: 1, ...pass }, { number: 1, ...fail }, { number: 2, ...pass }]), 'fail pass true');
  assert.equal(read([{ number: 1, ...pass }, { number: 2, result: 'not_on_dev', reason: 'no button' }, { number: 7, ...pass }]), 'pass not_on_dev false');
  assert.equal(read([{ number: 1, result: 'not_on_dev', reason: 'x' }, { number: 1, ...pass }, { number: 2, ...pass }]), 'not_on_dev pass true');
  assert.equal(read([{ number: 1, ...pass }, { number: 1, result: 'could_not_check', reason: 'x' }, { number: 2, ...pass }]), 'could_not_check pass true');
  assert.equal(read([null, 3]), 'could_not_check could_not_check false');
  assert.equal(read('x'), 'none');
  assert.equal(readReply('no json', ['a']), null);
});
test('what it did that costs', () => assert.deepEqual(readReply(reply([], { costly: [{ what: 'an image', times: 2 }, { what: 'x' }, null] }), [])!.costly, [{ what: 'an image', times: 2 }]));

// ---- the result of a pull request ------------------------------------------------------------
const of = (...r: Result[]): Outcome => outcomeOf(r.map((result) => ({ result })));
test('the first row that fits', () => {
  assert.deepEqual([of('pass', 'not_on_dev', 'could_not_check', 'fail'), of('pass', 'could_not_check', 'not_on_dev'), of('pass', 'could_not_check'), of('pass', 'pass'), of()], ['failed', 'not_tested', 'manual', 'passed', 'not_tested']);
});
const seen = (text: string, result: Result): Seen => ({ ...unchecked(text, ''), result });
const fix = (own1: Result, old: Result, other: Result) => {
  const of9 = { ...own, source: 'carried' as const, from: 9 };
  const r = outcomes([own, { ...of9, text: 'old' }, { ...of9, text: 'other' }], [seen('it works', own1), seen('old', old), seen('other', other)],
    [{ from: 9, criteria: [{ text: 'old', result: 'fail' }, { text: 'other', result: 'could_not_check' }] }]);
  return [r.outcome, renewed([{ number: 1, outcome: r.outcome, again: r.again }])[0]?.outcome ?? null];
};
test('a fix, and what it makes of the one it fixes', () => {
  assert.deepEqual(fix('pass', 'pass', 'pass'), ['passed', 'passed']);
  assert.deepEqual(fix('pass', 'fail', 'pass'), ['failed', 'failed'], 'not fixed');
  assert.deepEqual(fix('pass', 'pass', 'could_not_check'), ['passed', 'manual'], 'never a pass for what nobody saw');
  assert.deepEqual(fix('pass', 'pass', 'fail'), ['passed', 'failed'], 'the other one is no failure of the fix');
  assert.deepEqual(fix('pass', 'not_on_dev', 'pass'), ['passed', null], 'nothing new: it keeps its label');
});

test('two fixes of one: a failure in either counts', () => {
  const again = (result: Result) => [{ from: 9, seen: [seen('old', result)] }];
  assert.deepEqual(renewed([{ number: 1, outcome: 'not_tested', again: again('pass') }]), [], 'a fix that was not tested shows nothing');
  assert.deepEqual(renewed([{ number: 1, outcome: 'passed', again: again('pass') }, { number: 2, outcome: 'failed', again: again('fail') }]).map((r) => [r.number, r.outcome, r.fixes]), [[9, 'failed', [1, 2]]]);
});

// ---- the release -----------------------------------------------------------------------------
const at = (number: number, outcome: Outcome, ...later: number[]): Standing => ({ number, title: '', outcome, later });
const flows = [{ text: 'sign in', result: 'pass' as Result }];
const says = (all: Standing[], f: typeof flows | null = flows): string => conclude(all, f).conclusion;
test('whether a release is ready', () => {
  assert.equal(says([at(1, 'passed'), at(2, 'skipped')]), 'ready');
  assert.equal(says([]), 'ready');
  assert.equal(says([at(1, 'passed'), at(2, 'manual')]), 'ready_after_tests');
  assert.equal(says([at(1, 'passed')], [{ text: 'pay', result: 'could_not_check' }]), 'ready_after_tests');
  assert.equal(says([at(1, 'failed'), at(2, 'manual')]), 'ready_without');
  assert.equal(says([at(1, 'failed', 2), at(2, 'passed')]), 'not_ready', 'another one stands on it');
  assert.equal(says([at(1, 'failed', 2), at(2, 'failed')]), 'ready_without', 'both stay out');
  assert.equal(says([at(1, 'failed', 77)]), 'not_ready', 'also one that is not in this session');
  assert.equal(says([at(1, 'not_tested')]), 'not_ready');
  assert.equal(says([at(1, 'passed')], null), 'not_ready', 'the flows were not tested');
  assert.equal(says([at(1, 'passed')], [{ text: 'pay', result: 'fail' }]), 'not_ready');
});
test('a result that nobody knows is no pass', () => assert.equal(says([at(1, 'not_[QA_USER]ed' as Outcome)]), 'not_ready'));
test('every open point is named', () => {
  const r = conclude([at(1, 'failed', 3), at(2, 'manual'), at(4, 'not_tested')], [{ text: 'pay', result: 'fail' }]);
  assert.deepEqual([r.without, r.manual, r.why.length], [[1], [2], 5]);
});
