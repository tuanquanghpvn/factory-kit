import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attemptsTable, compare, endOf, goalYaml, lockedBy, newJournal, numberIn, parseGoal, reaches, replaceResult, resultIn, resultRegion, showChange, summarize, targetFor, type Attempt, type Goal, type GoalFields } from '../../src/lib/goal.ts';
import { contentHash, finishIssueBody, handoffField } from '../../src/lib/issues.ts';

const fields: GoalFields = { metric: 'loading time, ms', measure_command: 'node bench/load.mjs', measurement: 'there', measuring_file: ['bench/load.mjs', 'bench/data'], check_file: ['bench/size.mjs'],
  better: 'lower', target: '10x', samples: '5', noise: '5%', must_pass: ['node bench/size.mjs --max 20', 'npm run e2e'],
  max_cost_usd: '20', max_attempts_without_progress: '5', max_changed_lines: '400' };
const parsed = (f: Partial<GoalFields> = {}): Goal => { const g = parseGoal(goalYaml({ ...fields, ...f })); assert.ok(!('problem' in g), JSON.stringify(g)); return g; };
const goal = parsed();

test('a goal is read as it was written, with the text after it', () => {
  assert.deepEqual(parseGoal(`${goalYaml(fields)}\n\nWhy: \`\`\`yaml\nmetric: another\n`), { metric: 'loading time, ms', command: 'node bench/load.mjs',
    files: ['bench/load.mjs', 'bench/data'], checkFiles: ['bench/size.mjs'], toWrite: false, better: 'lower', target: '10x', samples: 5, noise: '5%', checks: ['node bench/size.mjs --max 20', 'npm run e2e'],
    maxCost: 20, maxStalled: 5, maxLines: 400 });
});
const wrong: [name: string, change: Partial<GoalFields>, says: RegExp][] = [
  ['no metric', { metric: ' ' }, /metric/], ['a metric that breaks a table', { metric: 'a | b' }, /metric/],
  ['a command that pushes', { measure_command: 'git push && echo 1' }, /reaches outside/], ['a check that calls curl', { must_pass: ['curl x'] }, /reaches outside/],
  ['no command', { measure_command: '' }, /measure_command is empty/], ['a path outside', { measuring_file: ['../x'] }, /measuring_file/],
  ['a path with a comma', { measuring_file: ['a,b'] }, /measuring_file/], ['the folder of git', { measuring_file: ['.GIT/hooks'] }, /measuring_file/],
  ['the folder of the runner', { measuring_file: ['.factory-context/x'] }, /measuring_file/], ['an option', { measuring_file: ['-f'] }, /measuring_file/],
  ['to be written, without a file', { measurement: 'to_write', measuring_file: [] }, /needs the name/], ['another direction', { better: 'less' }, /better/],
  ['a factor of 1', { target: '1x' }, /target/], ['a target in words', { target: 'fast' }, /target/], ['no samples', { samples: '0' }, /samples/],
  ['noise below 0', { noise: '-1' }, /noise/], ['no cost limit', { max_cost_usd: '0' }, /max_cost_usd/],
  ['an endless goal', { max_attempts_without_progress: '0' }, /max_attempts/], ['no size', { max_changed_lines: '' }, /max_changed_lines/],
];
for (const [name, change, says] of wrong) test(`refused: ${name}`, () => { const g = parseGoal(goalYaml({ ...fields, ...change })); assert.ok('problem' in g); assert.match(g.problem, says); });
test('refused: a field twice, one that is not known, none at all', () => {
  for (const [from, to] of [['better: lower', 'better: lower\nbetter: higher'], ['better: lower', 'better: lower\nskip_checks: true'], ['```yaml', '']] as const) {
    assert.ok('problem' in parseGoal(goalYaml(fields).replace(from, to)), to);
  }
});

test('the hash covers the goal, and that of the other kinds is what it was', () => {
  const issue = (y: string): string => `<!-- factory-handoff:v1 -->\nkind: goal\ncontent_sha256: PENDING\n<!-- /factory-handoff -->\n<!-- factory-goal:begin -->\n${y}\n<!-- factory-goal:end -->\n`;
  const body = finishIssueBody(issue(goalYaml(fields)), 'goal');
  assert.equal(handoffField('content_sha256', body), contentHash('goal', body));
  assert.notEqual(contentHash('goal', body.replace('max_cost_usd: 20', 'max_cost_usd: 200')), contentHash('goal', body));
  const bug = '<!-- factory-bug:begin -->\nx\n<!-- factory-bug:end -->\n';
  assert.equal(contentHash('bug', bug), '73cb3858a687a8494ca3323053016282f3dad39d42cf62ca4e79dda2aac7d9ac');
});

const numbers: [output: string, number: number | null][] = [['12\n', 12], ['load: 3\n 4.5 \n\n', 4.5], ['-1e-3', -0.001], ['.5', 0.5], ['12 ms', null], ['', null], ['12\ndone', null], ['NaN', null], ['1e999', null], ['0x10', null]];
for (const [output, number] of numbers) test(`the number of ${JSON.stringify(output)}`, () => assert.equal(numberIn(output), number));

test('median and spread: one outlier does not count', () => {
  assert.deepEqual(summarize([10, 11, 100, 12, 13]), { median: 12, spread: 2, samples: [10, 11, 100, 12, 13] });
  assert.deepEqual([summarize([1, 4]).median, summarize([1, 4]).spread, summarize([7]).spread], [2.5, 3, 0]);
});
test('better only beyond the noise: what the human said, and what the samples show', () => {
  const at = (median: number, spread = 0) => ({ median, spread, samples: [] });
  assert.deepEqual([compare(goal, at(100), at(96)), compare(goal, at(100), at(95)), compare(goal, at(100), at(94)), compare(goal, at(100), at(106))], [0, 0, 1, -1]);
  assert.deepEqual([compare(goal, at(100, 30), at(80)), compare(goal, at(100), at(80, 30)), compare(goal, at(100, 10), at(80, 10))], [0, 0, 1]);
  const up = parsed({ better: 'higher', target: '80', noise: '2' });
  assert.deepEqual([compare(up, at(60), at(62)), compare(up, at(60), at(63)), compare(up, at(60), at(50))], [0, 1, -1]);
  assert.equal(compare(parsed({ noise: '0' }), at(100), at(100)), 0);
});
test('the target as a number', () => {
  assert.deepEqual([targetFor(goal, 800), targetFor(parsed({ better: 'higher', target: '1.5x' }), 60), targetFor(parsed({ target: '-3.5' }), 0), targetFor(goal, 0)], [80, 90, -3.5, null]);
  assert.deepEqual([reaches(goal, 80, 80), reaches(goal, 80, 81), reaches(parsed({ better: 'higher', target: '9' }), 9, 9.5)], [true, false, true]);
});
test('a change in words', () => {
  assert.deepEqual([showChange(goal, 812.34567, 640), showChange(goal, 100, 150), showChange(goal, 0, 3), showChange(goal, 5, 5)],
    ['812.3 → 640, 21.2% better', '100 → 150, 50% worse', '0 → 3, 3 worse', '5 → 5, no difference']);
});

const attempt = (result: Attempt['result'], number = 1): Attempt => ({ number, run: 'r', at: '', what: 'a | b', result, why: 'no | gain', from: 100, to: 90, spread: 0, samples: [], commit: 'abcdef0123456789', cost_usd: 1 });
const journal = (...results: Attempt['result'][]) => ({ ...newJournal(goal), target: 10, now: { median: 90, spread: 0, samples: [], sha: '', at: '' }, attempts: results.map((r, i) => attempt(r, i + 1)) });
test('it ends at the target, at the cost, or without progress', () => {
  const five = Array<'dropped'>(5).fill('dropped');
  assert.equal(endOf(goal, journal(...five.slice(1))), '');
  assert.equal(endOf(goal, journal(...five)), 'stalled');
  assert.equal(endOf(goal, journal(...five.slice(1), 'kept', 'dropped')), '');
  assert.equal(endOf(goal, { ...journal(...five), since: 5 }), '');
  assert.equal(endOf(goal, { ...journal(), costs: { a: 12, b: 8 } }), 'cost');
  assert.equal(endOf(goal, { ...journal(...five), costs: { a: 99 }, target: 90 }), 'target');
});
test('the table of the attempts keeps its columns', () => {
  const rows = attemptsTable(goal, [attempt('kept'), attempt('dropped', 2), { ...attempt('dropped', 3), to: null }]).split('\n');
  assert.equal(rows[2], '| 1 | a \\| b | 100 → 90, 10% better | **kept** (`abcdef012345`) |');
  assert.equal(rows[3], '| 2 | a \\| b | 100 → 90, 10% better | dropped: no \\| gain |');
  assert.match(rows[4]!, /not measured/);
  assert.equal(attemptsTable(goal, []), '');
});

test('an older goal without check_file is read, and what is locked names nothing twice', () => {
  const old = parsed({ check_file: [] });
  assert.ok(!goalYaml({ ...fields, check_file: [] }).includes('check_file'));
  assert.deepEqual(old.checkFiles, []);
  assert.deepEqual(lockedBy({ files: ['bench'], checkFiles: ['bench/size.mjs', 'e2e/run.sh'] }), ['bench', 'e2e/run.sh']);
});
test('the result in a pull request is read back and replaced, and the rest stays', () => {
  const body = `before\n\n${resultRegion(goal, { baseline: 100, now: 8, target: 10 }, '- lines', '')}\n\n| 1 | idea |`;
  assert.match(body, /## The goal: reached/);
  assert.deepEqual(resultIn(body), { baseline: 100, now: 8, target: 10 });
  const after = replaceResult(body, resultRegion(goal, { baseline: 100, now: 25, target: 10 }, '- $& lines', 'It was.'));
  assert.match(after, /^before\n[^]*## The goal: not reached[^]*It was\.[^]*\$& lines[^]*\| 1 \| idea \|$/);
  assert.ok(!after.includes('now=8'));
  assert.equal(replaceResult('no region', 'x'), 'no region');
  assert.equal(resultIn('no region'), null);
});
