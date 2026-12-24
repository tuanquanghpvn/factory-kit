import './world.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { config } from '../../src/lib/config.ts';
import { allUntried, readTried, testerProblem, testerRules, trialFeedback, trialForPr, trialLine, trialMarkdown, trialResult, type Trial } from '../../src/lib/tester.ts';

// ---- settings ----------------------------------------------------------------------------
const rules: [text: string, rules: string[]][] = [
  ['', []], ['  mcp__playwright  ', ['mcp__playwright']],
  ['Bash(curl:*) Bash(npx playwright:*)\tmcp__x__*', ['Bash(curl:*)', 'Bash(npx playwright:*)', 'mcp__x__*']],
];
for (const [text, expected] of rules) test(`TESTER_TOOLS '${text}'`, () => assert.deepEqual(testerRules(text), expected));
for (const [text, says] of [
  ['Edit', 'never gets Edit'], ['Write(src/**)', 'never gets Write'], ['WebFetch', 'never gets WebFetch'], ['Bash', 'names the command'], ['Bash(*)', 'names the command'],
  ['Bash(:*)', 'names the command'], ['Bash()', 'names the command'], ['Bash( rm:*)', 'names the command'], ['Bash(curl:*', "at 'Bash(curl:*'"], ['curl -s', "at '-s'"], ['Bash(curl:*)Edit', "at 'Bash(curl:*)Edit'"],
] as const) test(`TESTER_TOOLS refuses '${text}'`, () => {
  const read = testerRules(text);
  assert.ok(!Array.isArray(read) && read.problem.includes(says), JSON.stringify(read));
});
test('TESTER is auto or off; when it is off the tools do not matter', () => {
  Object.assign(config, { TESTER: 'on', TESTER_TOOLS: '' });
  assert.match(testerProblem() ?? '', /not 'on'/);
  Object.assign(config, { TESTER: 'auto', TESTER_TOOLS: 'Edit' });
  assert.match(testerProblem() ?? '', /never gets Edit/);
  Object.assign(config, { TESTER: 'off' });
  assert.equal(testerProblem(), null);
  Object.assign(config, { TESTER: 'auto', TESTER_TOOLS: '' });
  assert.equal(testerProblem(), null);
});

// ---- the reply ---------------------------------------------------------------------------
const CRITERIA = ['a note can be deleted', 'a missing note gives 404'];
const reply = (...criteria: unknown[]): string => `I tried it.\n\n\`\`\`json\n${JSON.stringify({ criteria })}\n\`\`\``;
const pass = (number: number) => ({ number, result: 'pass', saw: 'it was gone' });
const fail = (number: number) => ({ number, result: 'fail', steps: ['DELETE /notes/9'], expected: '404', actual: '500' });
const results = (text: string) => readTried(text, CRITERIA)?.map((t) => t.result) ?? null;
test('a result for each criterion', () => assert.deepEqual(results(reply(pass(1), fail(2))), ['pass', 'fail']));
test('one it does not mention could not be checked', () => {
  const tried = readTried(reply(pass(1)), CRITERIA)!;
  assert.deepEqual([tried[1]!.result, tried[1]!.criterion, tried[1]!.reason], ['could_not_check', CRITERIA[1], 'the tester said nothing about it']);
});
test('a number that no criterion has is left out', () => assert.deepEqual(results(reply(pass(1), pass(2), fail(3))), ['pass', 'pass']));
test('of two results for one the failure counts', () => assert.deepEqual(results(reply(fail(1), pass(1), pass(2))), ['fail', 'pass']));
for (const [name, text] of [
  ['no block', 'All good.'], ['no JSON', '```json\n{"criteria": [\n```'], ['no list', '```json\n{"criteria": "all pass"}\n```'], ['an unknown result', reply({ number: 1, result: 'passed' })],
  ['no number', reply({ result: 'pass' })], ['an entry that is null', reply(null)], ['a failure without steps', reply({ ...fail(1), steps: [] })],
  ['a failure without what was expected', reply({ ...fail(1), expected: '' })], ['a failure without what happened', reply({ ...fail(1), actual: 3 })],
] as const) test(`not valid: ${name}`, () => assert.equal(readTried(text, CRITERIA), null));

// ---- how it is shown ---------------------------------------------------------------------
const trial = (tried: Trial['tried'], more: Partial<Trial> = {}): Trial => ({ sha: 'a'.repeat(40), withApp: true, problem: '', tried, screenshots: 0, ...more });
const read = (...c: unknown[]): Trial['tried'] => readTried(reply(...c), CRITERIA)!;
test('the result of the whole try', () => {
  assert.equal(trialResult(trial(read(pass(1), pass(2)))), 'pass');
  assert.equal(trialResult(trial(read(pass(1), fail(2)))), 'fail');
  assert.equal(trialResult(trial(read(fail(2)))), 'fail');
  assert.equal(trialResult(trial(read(pass(1)))), 'partly');
  assert.equal(trialResult(trial(allUntried(CRITERIA, 'x'))), 'could_not_check');
  assert.equal(trialResult(trial(allUntried(CRITERIA, 'x'), { problem: 'it does not start' })), 'fail');
});
test('in one line', () => {
  assert.equal(trialLine(trial(read(pass(1), fail(2)))), '1 of 2 acceptance criteria passed, 1 failed');
  assert.equal(trialLine(trial(allUntried(CRITERIA, 'x'))), '0 of 2 acceptance criteria passed, 2 could not be checked');
});
test('the agent gets the steps, what was expected and what happened, and not what passed', () => {
  const text = trialFeedback(trial(read(pass(1), fail(2))), 'ctx/tester.md');
  for (const part of ['> a missing note gives 404', '> 1. DELETE /notes/9', '> 404', '> 500', '`ctx/tester.md`']) assert.ok(text.includes(part), part);
  assert.ok(!text.includes('a note can be deleted'));
});
test('the report has every criterion', () => {
  const text = trialMarkdown(trial(read(pass(1))));
  assert.ok(text.includes('Result: pass\n\n> it was gone') && text.includes('Result: could_not_check\n\n> the tester said nothing'));
});
test('in the pull request nothing a tester wrote has an effect', () => {
  const text = trialForPr(trial(read({ ...pass(1), saw: 'see <img src=x> @someone\n## Heading\nfixes #12 ![x](https://x.test)' }, pass(2)), { screenshots: 2 }));
  assert.ok(text.startsWith('## Tried in the running app\n\n') && text.includes('`aaaaaaaaaaaa`') && text.includes('2 screenshots in the run'));
  assert.ok(!/<img|@someone|#12|!\[|\]\(|:\/\/x|\n## Heading/.test(text), text);
});
test('at most 30 criteria there', () => {
  const many = Array.from({ length: 40 }, (_, i) => `c${i}`);
  assert.match(trialForPr(trial(allUntried(many, 'x'.repeat(900)))), /\.\.\. and 10 more/);
  assert.ok(trialForPr(trial(allUntried(many, 'x'.repeat(900)))).length < 20_000);
});
