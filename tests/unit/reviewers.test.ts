import { heard, inWorld, write } from './world.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { beforeEach, test } from 'node:test';
import { config, loadConfig, type Config } from '../../src/lib/config.ts';
import { inKit } from '../../src/lib/kit.ts';
import {
  addNotes, askedBy, askHuman, carriedFindings, findingsAsked, findingsForPr, findingsMarkdown, mergeFindings, mergeVerdict, notReviewedLines, openFindings, parseFindings, questions, questionText, readFindings,
  reviewerSource, reviewersProblem, settleAsked, stillOpen, stillOpenLines, storedFindings, takeFindingAnswers, toAskHuman, type Finding, type Pass, type Report, type Severity,
} from '../../src/lib/reviewers.ts';

// ---- settings ------------------------------------------------------------------------
heard(loadConfig);
const defaults = { ...config };
type Settings = Partial<Config>;
/** What is wrong with these settings; null when nothing is. */
function problem(settings: Settings): string | null {
  Object.assign(config, defaults, settings);
  return reviewersProblem();
}
const wrong: [name: string, settings: Settings, says: string][] = [
  ['a name given twice', { REVIEWERS: 'claude claude' }, 'claude twice'],
  ['a name that is a path', { REVIEWERS: '../x' }, '../x'],
  ['a name is never taken for a file pattern', { REVIEWERS: '*' }, "'*'"],
  ['the name of the verifier, whose findings are in the same store', { REVIEWERS: 'verifier' }, "'verifier'"],
  ['no rounds', { REVIEWERS: 'claude', REVIEWER_ROUNDS: '0' }, 'REVIEWER_ROUNDS'],
  ['no number of rounds for the verifier, also without reviewers', { REVIEWERS: '', VERIFIER_ROUNDS: '-1' }, 'VERIFIER_ROUNDS'],
  ['a timeout that is not a number', { REVIEWERS: 'claude', REVIEWER_TIMEOUT: 'abc' }, 'REVIEWER_TIMEOUT'],
  ['an effort that is no word', { REVIEWERS: 'codex', REVIEWER_CODEX_EFFORT: 'high; x' }, 'REVIEWER_CODEX_EFFORT'],
];
for (const [name, settings, says] of wrong) test(`a problem: ${name}`, () => {
  const found = problem(settings);
  assert.ok(found?.includes(says) && !found.includes('\n'), String(found));
});
const levelProblem = (level: string): string => `REVIEWER_CLAUDE_LEVEL must be low, medium, high or xhigh, not '${level}'`;
for (const level of ['max', 'ultra', 'High', '']) test(`a problem: claude at the level '${level}'`, () =>
  assert.equal(problem({ REVIEWERS: 'claude', REVIEWER_CLAUDE_LEVEL: level }), levelProblem(level)));
const right: [name: string, settings: Settings][] = [
  ...['low', 'medium', 'high', 'xhigh'].map((level): [string, Settings] => [`claude at the level ${level}`, { REVIEWERS: 'claude', REVIEWER_CLAUDE_LEVEL: level }]),
  ['without claude its level does not matter', { REVIEWERS: 'codex', REVIEWER_CLAUDE_LEVEL: 'max' }],
  ['nor without reviewers', { REVIEWERS: '', REVIEWER_CLAUDE_LEVEL: 'max' }],
  ['claude with the default numbers', { REVIEWERS: 'claude' }],
  ["no effort: the model's own default", { REVIEWERS: 'codex', REVIEWER_CODEX_EFFORT: '' }],
  ['a verifier that sends nothing back', { VERIFIER_ROUNDS: '0' }],
  ['without reviewers the rounds do not matter', { REVIEWERS: '', REVIEWER_ROUNDS: '0' }],
  ['nor does the timeout', { REVIEWERS: '', REVIEWER_TIMEOUT: 'abc' }],
];
for (const [name, settings] of right) test(`fine: ${name}`, () => assert.equal(problem(settings), null));
test('a name with capitals has no source, also where the disk ignores case', () =>
  assert.deepEqual(['Codex', '', 'codex'].map(reviewerSource), [null, null, inKit('reviewers', 'codex.sh')]));

// ---- the store -----------------------------------------------------------------------
const S = inWorld('findings.json');
beforeEach(() => fs.rmSync(S, { force: true }));

const f = (severity: Severity, introduced: boolean, repeats: string | null = null, new_evidence = '', more: Partial<Report> = {}): Report =>
  ({ severity, introduced, path: 'src/a.js', line: 2, title: 't', body: 'b', repeats, new_evidence, ...more });
const merge = (pass: number, reviewer: string, ...reports: Report[]): void => { mergeFindings(S, pass, reviewer, reports); };
test('what a pass reported and needs an answer: new, opened again, or open already; nothing else', () => {
  const due = (pass: number, ...reports: Report[]): string[] => mergeFindings(S, pass, 'codex', reports);
  assert.deepEqual(due(1, f('important', true), f('minor', true), f('critical', false)), ['F1']);
  heard(() => takeFindingAnswers(S, true, 'F1: fixed — done'));
  assert.deepEqual(due(2), []);
  mergeVerdict(S, 2, [f('important', true, 'F1')]);
  assert.deepEqual(due(2), [], 'the verifier alone opened it');
  assert.deepEqual(due(2, f('minor', true, 'F1')), ['F1'], 'it is still there, and still has to be answered');
  assert.deepEqual(due(2, f('important', true, 'F1', 'still there'), f('important', true, 'F1', 'and there')), ['F1'], 'open already');
  heard(() => takeFindingAnswers(S, true, 'F1: declined — why'));
  assert.deepEqual(due(3, f('important', true, 'F1')), [], 'declined, and nothing new');
  assert.deepEqual(due(3, f('important', true, 'F1', 'a failing case')), ['F1']);
});
/** One finding of codex; a repeat comes in pass 2. */
const found = (...report: Parameters<typeof f>): void => merge(report[2] ? 2 : 1, 'codex', f(...report));
const replied = (reply: string, committed = true): void => { heard(() => takeFindingAnswers(S, committed, reply)); };
const all = (): Finding[] => storedFindings(S);
const one = (id: string): Finding => all().find((x) => x.id === id)!;
const answer = (id: string): string | null => { const a = one(id).answer; return a && `${a.status} ${a.text}`; };
const isOpen = (...ids: string[]): void => assert.deepEqual(openFindings(S), ids);
const stored = (): string => fs.readFileSync(S, 'utf8');

test('without a store: nothing open, no text, an answer creates none', () => {
  isOpen();
  assert.equal(findingsMarkdown(S), '');
  replied('F1: fixed — x');
  assert.ok(!fs.existsSync(S));
});
test('new findings are numbered and wait for an answer', () => {
  found('important', true);
  found('important', true);
  isOpen('F1', 'F2');
  assert.deepEqual(one('F2'), {
    id: 'F2', reviewer: 'codex', pass: 1, severity: 'important', introduced: true, in_task: false, path: 'src/a.js', line: 2, title: 't', body: 'b',
    evidence: '', asked: true, open: true, declines: 0, answer: null,
  });
});

const minorAndOlder = (): void => { found('minor', true); found('critical', false); };
test('minor and older ones are kept, without an answer due', () => {
  minorAndOlder();
  isOpen();
  assert.deepEqual(all().map((x) => x.asked), [false, false]);
  const before = stored();
  replied('F9: fixed — x\nF1: fixed — x');
  assert.equal(stored(), before, 'answers to an unknown or a minor one change nothing');
  found('minor', true, 'F1', 'x');
  found('critical', false, 'F1', 'x');
  found('important', false, 'F2', 'x');
  assert.equal(stored(), before, 'a repeat that still needs no answer changes nothing');
});
const worse = (severity: Severity, repeats: string): void =>
  merge(2, 'claude', f(severity, true, repeats, 'a failing case', { path: 'src/b.js', line: 7, title: 'T', body: 'B' }));
test('a minor one, now critical: the same finding with the new text, and an answer is due', () => {
  minorAndOlder();
  worse('critical', 'F1');
  isOpen('F1');
  assert.equal(all().length, 2);
  assert.deepEqual(one('F1'), {
    id: 'F1', reviewer: 'codex', pass: 1, severity: 'critical', introduced: true, in_task: false, path: 'src/b.js', line: 7, title: 'T', body: 'B',
    evidence: 'a failing case', asked: true, open: true, declines: 0, answer: null,
  });
  worse('important', 'F2');
  isOpen('F1', 'F2');   // an older problem, now brought by this change: the same
  const { reviewer, severity, introduced, title } = one('F2');
  assert.deepEqual([reviewer, severity, introduced, title], ['codex', 'important', true, 'T']);
  replied('F1: fixed — done');
  isOpen('F2');         // its answer counts like any other
  assert.equal(one('F1').answer?.status, 'fixed');
});
test('the number of a minor one from the same pass: a new finding', () => {
  found('minor', true);
  merge(1, 'claude', f('critical', true, 'F1'));
  isOpen('F2');
  assert.equal(one('F1').severity, 'minor');
});

test('one that the task itself causes is kept for the human, without an answer due', () => {
  merge(1, 'codex', f('critical', true, null, '', { in_task: true }));
  isOpen();
  assert.ok(!findingsAsked(S));
  assert.deepEqual([one('F1').severity, one('F1').in_task, one('F1').asked], ['critical', true, false]);
  assert.ok(findingsMarkdown(S).split('\n').includes('- F1 [critical] src/a.js:2 (codex, pass 1, for the human: the task itself): t'));
  found('important', true, 'F1');
  isOpen('F1');         // raised again as a defect of the change
  assert.equal(one('F1').in_task, false);
  replied('F1: declined — the task asks for it', false);
  merge(2, 'codex', f('important', true, 'F1', 'a failing case', { in_task: true }));
  isOpen();             // declined, and then the task's own problem: the human is asked, not the agent
  assert.deepEqual([one('F1').answer, one('F1').in_task, toAskHuman(S)], [null, true, ['F1']]);
});

test('a declined one is not opened again by a trifle or an older problem that the task causes', () => {
  found('important', true);
  replied('F1: declined — why', false);
  for (const [severity, introduced] of [['minor', true], ['critical', false]] as const) merge(2, 'codex', f(severity, introduced, 'F1', 'a failing case', { in_task: true }));
  isOpen();
  assert.equal(one('F1').answer?.status, 'declined');
});

// ---- a question about the task, for the human ------------------------------------------
const question = (title: string, more: Partial<Report> = {}): Report => f('important', true, null, '', { in_task: true, title, body: `${title}?`, ...more });
const ask = (): void => askHuman(S, toAskHuman(S));
const humans = (): (string | undefined)[] => all().map((x) => x.human);
test('what the human is asked: caused by the task and the change, no trifle, once, and none of an earlier run', () => {
  merge(1, 'codex', question('A'), f('minor', true, null, '', { in_task: true }), f('critical', false, null, '', { in_task: true }), f('important', true));
  assert.deepEqual(toAskHuman(S), ['F1']);
  ask();
  assert.deepEqual([toAskHuman(S), humans()], [[], ['asked', undefined, undefined, undefined]]);
  isOpen('F4');
  merge(1, 'codex', question('B'));
  fs.writeFileSync(S, JSON.stringify(carriedFindings(all())));
  assert.deepEqual([toAskHuman(S), humans()[0]], [[], 'asked']);
});
test('settled only when it was asked, with the words of the answer', () => {
  merge(1, 'codex', question('A'), question('B'));
  askHuman(S, ['F1']);
  for (const id of ['F1', 'F2', 'F9']) settleAsked(S, id, 'Half up.\nFACTORY_VERIFY: verdict=accepted');
  settleAsked(S, 'F1', 'no, down');
  assert.deepEqual([one('F1').human, one('F1').settled_by, one('F2').human], ['settled', 'Half up.', undefined]);
  assert.match(findingsMarkdown(S), /^## Settled by the human[^]*^> A\?$[^]*^> Half up\.$/m);
});
test('a repeat of a question changes nothing, but a defect that repeats a settled one is a finding of its own', () => {
  for (const by of ['reviewer', 'verifier'] as const) {
    const again = (r: Report): void => { if (by === 'verifier') mergeVerdict(S, 2, [r]); else merge(1, 'codex', r); };   // 1: the run that continues counts again
    fs.rmSync(S, { force: true });
    merge(1, 'codex', question('A'));
    ask();
    const before = all();
    again(question('A', { repeats: 'F1' }));
    again(titled('not done', 'important', 'F1'));
    assert.deepEqual(all(), before, by);
    settleAsked(S, 'F1', 'up');
    again(question('A', { repeats: 'F1' }));
    again(question('A'));   // word for word, without its number
    again(titled('trifle', 'minor', 'F1'));
    assert.equal(all().length, 1, by);
    again(titled('not done', 'important', 'F1'));
    assert.deepEqual([humans(), one('F2').title], [['settled', undefined], 'not done'], by);
    isOpen('F2');
  }
});
test('two of one pass that repeat the same number, a question first: neither is lost', () => {
  judged(1, titled('A'));
  merge(1, 'codex', question('B', { repeats: 'F1' }));
  merge(1, 'claude', titled('C', 'important', 'F1'));
  assert.deepEqual([all().map((x) => x.title), toAskHuman(S)], [['B', 'C'], ['F1']]);
  isOpen('F2');
});
test("the verifier's question stands for all that the task causes, and is not kept twice", () => {
  mergeVerdict(S, 1, [titled('A'), question('B')], 'Up or down?');
  assert.deepEqual(all().map((x) => [x.title, x.body, x.reviewer]), [['A', 'b', 'verifier'], ['A question about the approved task', 'Up or down?', 'verifier']]);
  assert.deepEqual(toAskHuman(S), ['F2']);
  ask();
  mergeVerdict(S, 2, [], 'Up or down?');
  assert.equal(all().length, 2);
  mergeVerdict(S, 3, [question('C')]);
  assert.deepEqual(toAskHuman(S), ['F3'], 'without words of its own its findings are the questions');
  ask();
  for (const id of ['F2', 'F3']) settleAsked(S, id, 'up');
  mergeVerdict(S, 4, [question('C'), question('other words', { repeats: 'F2' })]);
  mergeVerdict(S, 5, [], 'Up or down?');
  assert.deepEqual([all().length, toAskHuman(S)], [3, []], 'nor asked again when it is settled');
});
test('questions as they are asked: whole, quoted, and harmless on GitHub', () => {
  merge(1, 'codex', question('A', { body: 'Up @me?\n\n- <b>up</b>, fixes #12' }), question('B', { severity: 'critical' }));
  ask();
  const text = questionText(questions(S, 'asked'), 9000);
  assert.deepEqual(text.split('\n').filter((l) => l.startsWith('### ')), ['### Question F2: B', '### Question F1: A']);
  assert.match(text, /^<sub>critical · found by codex · `[^`]+`<\/sub>$/m, 'what is for the factory comes last');
  assert.ok(text.includes('\n\n> Up @\u200bme?\n>\n> - &lt;b>up&lt;/b>, fixes #\u200b12\n\n<sub>important'), text);
  assert.match(questionText(questions(S, 'asked'), 10), /^> B\?$[^]*^### Question F1: A\n\n.*too long to repeat here/m);
});
test('pull request: a question that waits or is settled is not listed as undecided', () => {
  merge(1, 'codex', question('A'), question('B'));
  ask();
  settleAsked(S, 'F2', 'up');
  const text = pr(pass('codex', H));
  assert.ok(text.includes('1 pass, 1 finding left to you, 1 settled by the human.') && !text.includes('For you to decide'), text);
  assert.match(text, /^- F1 .*\. It waits for your answer$/m);
  assert.match(text, /^- F2 .*\. The human settled it$/m);
  assert.equal(stillOpenLines(S), '');
  assert.deepEqual(left(), ['F1 A']);
});

const carried = (): void => {
  merge(1, 'codex', f('important', true), f('minor', true));
  replied('F1: fixed — done');
  fs.writeFileSync(S, JSON.stringify(carriedFindings(all())));
};
test('findings of an earlier run: known, but nothing this run was asked', () => {
  carried();
  assert.ok(!findingsAsked(S));
  assert.deepEqual(all().map((x) => x.pass), [0, 0]);
  assert.match(findingsMarkdown(S), /^### F1 .*\(codex, an earlier run\)$/m);
  assert.equal(findingsForPr(S, [], 'x'), '');
  merge(1, 'codex', f('minor', true, 'F2'));
  assert.equal(all().length, 2, 'a repeat of one in pass 1 is no new finding');
});
test("a fix of then that does not work is this run's finding", () => {
  carried();
  merge(1, 'codex', f('important', true, 'F1'));
  isOpen('F1');
  assert.ok(findingsAsked(S));
  assert.equal(one('F1').pass, 1);
});

test('fixed counts only with a commit; a repeat of a fixed one opens it again, with the new text', () => {
  found('important', true);
  replied('F1: fixed — done', false);
  isOpen('F1');
  assert.equal(one('F1').answer, null);
  replied('F1: fixed — done');
  isOpen();
  assert.equal(answer('F1'), 'fixed done');
  merge(2, 'claude', f('important', true, 'F1', '', { body: 'still broken' }));
  isOpen('F1');
  assert.equal(one('F1').body, 'still broken');
  assert.equal(all().length, 1);
});
test('declined without a reason: still open, and a repeat of one without an answer is ignored', () => {
  found('important', true);
  replied('F1: declined');
  replied('F1: declined —');
  isOpen('F1');
  assert.equal(one('F1').declines, 0);
  found('important', true, 'F1', 'new');
  assert.equal(all().length, 1);
  assert.equal(one('F1').evidence, '');
});
test('declined with a reason: closed, opened once more by new evidence, then never', () => {
  found('important', true);
  replied('F1: declined — spec says so', false);
  found('important', true, 'F1', '');
  found('important', true, 'F1', ' ');
  isOpen();             // a repeat without evidence changes nothing
  assert.equal(all().length, 1);
  assert.deepEqual([one('F1').declines, answer('F1')], [1, 'declined spec says so']);
  replied('F1: declined — another reason', false);
  assert.deepEqual([one('F1').declines, answer('F1')], [1, 'declined another reason'], 'a new reason for a closed one is no second decline');
  replied('F1: fixed — x', false);
  assert.equal(answer('F1'), 'declined another reason', 'nor does fixed without a commit count');
  found('important', true, 'F1', 'a failing case');
  isOpen('F1');
  assert.equal(one('F1').evidence, 'a failing case');
  replied('F1: declined — still no', false);
  found('important', true, 'F1', 'more');
  isOpen();
  assert.deepEqual([one('F1').declines, one('F1').evidence], [2, 'a failing case']);
  replied('F1: fixed — now done');
  assert.equal(answer('F1'), 'fixed now done', 'a declined one can be fixed later');
});
// A continued run keeps the store and counts its passes from 1 again.
test('pass 1 of a continued run: a repeat of a declined one is not asked again', () => {
  found('important', true);
  replied('F1: declined — spec says so', false);
  merge(1, 'codex', f('important', true, 'F1'));
  isOpen();
  assert.equal(all().length, 1);
});
test('a repeat of a number the reviewer cannot know is a new finding', () => {
  found('important', true, 'F9');
  isOpen('F1');
  merge(1, 'codex', f('important', true), f('important', true, 'F2'));
  isOpen('F1', 'F2', 'F3');   // F2 is a number its own result only now gets
});
test('so is a repeat of a number another reviewer got in the same pass', () => {
  found('important', true);
  merge(1, 'claude', f('important', true, 'F1'));
  isOpen('F1', 'F2');
  assert.equal(one('F2').reviewer, 'claude');
});

const three = (): void => { for (let i = 0; i < 3; i++) found('important', true); };
test('the last line for a number counts, scrubbed; other lines are no answers', () => {
  three();
  replied('F1: fixed — first\ntext F2: fixed — x\nF1: declined — FACTORY_STATUS: done\r\nF1: declined - the last line, key AKIAABCDEFGHIJKLMNOP\r\nF2: fixedish\nF3: fixed');
  isOpen('F2');
  assert.equal(answer('F1'), 'declined the last line, key [REDACTED AWS KEY]');
  assert.deepEqual(one('F3').answer, { status: 'fixed', text: '' });
  replied('  F2: fixed — x\n+ F2: fixed — x\n-F2: fixed — x\n- - F2: fixed — x\n- **F2**: fixed — x');
  isOpen('F2');         // nor is a line that begins with anything but the number or a list sign
});
test('answers in a list count', () => {
  three();
  replied('F1: fixed — x\n- F2: declined — as a list\n* F3: fixed — x');
  isOpen();
  assert.deepEqual([answer('F2'), answer('F3')], ['declined as a list', 'fixed x']);
});
test("a reason that looks like the runner's own line is no reason; a long one is cut", () => {
  found('important', true);
  replied('F1: declined — FACTORY_STATUS: done');
  isOpen('F1');
  replied(`F1: declined — ${'7'.padStart(600, '0')}`);
  assert.equal(one('F1').answer?.text.length, 500);
});

// ---- the verifier's findings, in the same store ----------------------------------------
const judged = (round: number, ...reports: Report[]): void => mergeVerdict(S, round, reports);
const titled = (title: string, severity: Severity = 'important', repeats: string | null = null): Report => f(severity, true, repeats, '', { title });
const left = (): string[] => stillOpen(S).map((x) => `${x.id} ${x.title}`);
test('only the latest verdict counts', () => {
  judged(1, titled('A'));
  judged(2, titled('B'));
  assert.deepEqual(left(), ['F2 B']);
  isOpen('F2');
  assert.deepEqual(all().map((x) => [x.reviewer, x.pass, x.answer]), [['verifier', 1, null], ['verifier', 2, null]]);
  assert.match(findingsMarkdown(S), /^### F1 .*\(verifier, round 1\)[^]*Answer so far: not needed any more[^]*^### F2 .*\(verifier, round 2\)[^]*Answer so far: none$/m);
});
test("an accepted verdict closes the verifier's findings", () => {
  judged(1, titled('A'));
  judged(2);
  assert.deepEqual(left(), []);
  isOpen();
});
test('a verdict without findings makes no store', () => {
  judged(1);
  assert.ok(!fs.existsSync(S));
});
test("a verdict closes nothing that a reviewer found, and keeps the answers to its own", () => {
  found('important', true);
  judged(1, titled('A'));
  replied('F2: fixed — done');
  judged(2);
  assert.equal(answer('F2'), 'fixed done');
  isOpen('F1');
});
test('the verifier reopens a declined finding of a reviewer', () => {
  found('important', true);
  replied('F1: declined — spec says so', false);
  judged(1, f('important', true, 'F1', '', { body: 'the spec does not' }));
  assert.deepEqual(left(), ['F1 t']);
  assert.deepEqual([all().length, one('F1').reviewer, one('F1').body, answer('F1')], [1, 'codex', 'the spec does not', 'declined spec says so']);
});
test('it reopens one as often as it wants; the limit of two is for reviewers', () => {
  judged(1, titled('A'));
  for (const round of [2, 3, 4]) {
    replied('F1: declined — no', false);
    isOpen();
    judged(round, titled('A', 'important', 'F1'));
    isOpen('F1');
  }
  assert.equal(one('F1').declines, 3);
});
test('a repeat that blocks nothing opens nothing, and of a number it cannot know is a new finding', () => {
  judged(1, titled('A'));
  replied('F1: fixed — done');
  judged(2, titled('A', 'minor', 'F1'));
  isOpen();
  judged(3, titled('B'), titled('C', 'critical', 'F2'));
  isOpen('F2', 'F3');
});
test('a reviewer that repeats an open finding of the verifier adds none', () => {
  judged(1, titled('A'));
  merge(1, 'codex', titled('A', 'important', 'F1'));
  assert.equal(all().length, 1);
});
test('a reviewer opens a finding again that a later verdict closed without an answer, but not one that the human was asked about', () => {
  judged(1, titled('A', 'critical'));
  judged(2);
  merge(1, 'codex', titled('still there', 'critical', 'F1'));
  isOpen('F1');
  assert.deepEqual([left(), one('F1').reviewer, all().length], [['F1 still there'], 'verifier', 1]);
  for (const human of ['asked', 'settled'] as const) for (const asked of [true, false]) {
    fs.writeFileSync(S, JSON.stringify([{ ...one('F1'), asked, open: false, human }]));
    merge(2, 'codex', titled('again', 'critical', 'F1'));
    if (human === 'asked') isOpen(); else isOpen('F2');   // it does not do what was decided
    assert.equal(one('F1').title, 'still there');
  }
});
test('two reports of one verdict that repeat the same number: both are kept', () => {
  judged(1, titled('A'));
  replied('F1: fixed — done');
  judged(2, titled('B', 'critical', 'F1'), titled('C', 'important', 'F1'));
  assert.deepEqual(left(), ['F1 B', 'F2 C']);
});
test('closed without an answer: only of its own findings it is said that the verifier did not find them again', () => {
  judged(1, titled('A'));
  judged(2);
  found('important', true);
  fs.writeFileSync(S, JSON.stringify(all().map((x) => ({ ...x, pass: 0, open: false }))));
  assert.deepEqual(findingsMarkdown(S).match(/^Answer so far: .*$/gm), ['Answer so far: not needed any more: the verifier did not find it again', 'Answer so far: not needed any more']);
});
test('still open: the worst first, not what is minor, older or for the human; what was asked is', () => {
  judged(1, titled('A'), titled('B', 'critical'), titled('C', 'minor'), f('critical', false), f('critical', true, null, '', { in_task: true, title: 'E' }));
  assert.deepEqual(left(), ['F2 B', 'F1 A']);
  fs.writeFileSync(S, JSON.stringify(all().map((x) => (x.id === 'F5' ? { ...x, human: 'asked' } : x.id === 'F1' ? { ...x, open: false, human: 'settled', settled_by: 'yes' } : x))));
  assert.deepEqual(left(), ['F2 B', 'F5 E']);
});

const carryOver = (): void => { fs.writeFileSync(S, JSON.stringify(carriedFindings(all()))); };
test('a carried finding without an answer stays open', () => {
  judged(1, titled('A'), titled('B'));
  replied('F2: fixed — done');
  carryOver();
  assert.deepEqual(all().map((x) => [x.pass, x.open]), [[0, true], [0, false]]);
  assert.deepEqual(left(), ['F1 A']);
  assert.ok(findingsAsked(S) && !findingsAsked(S, { carried: false }));
  assert.match(findingsMarkdown(S), /Answer so far: none$/m);
  assert.doesNotMatch(findingsMarkdown(S, { carried: false }), /Answer so far: none$/m);
});
test('one that is carried and answered counts for this run, also in its pull request', () => {
  found('important', true);
  carryOver();
  replied('F1: fixed — now');
  assert.deepEqual([one('F1').pass, one('F1').open], [1, false]);
  assert.ok(findingsAsked(S));
  assert.match(pr(), /Answer: fixed — now/);
});
test('openFindings can leave carried ones out', () => {
  judged(1, titled('A'));
  carryOver();
  found('important', true);
  isOpen('F1', 'F2');
  assert.deepEqual(openFindings(S, { carried: false }), ['F2']);
  judged(1);
  isOpen('F1', 'F2');   // a verdict does not close what an earlier run left to be answered
});
test('a carried one that a pass or a verdict only repeats stays one of an earlier run, also when it was open again', () => {
  found('important', true);
  replied('F1: fixed — done');
  found('important', true, 'F1');
  carryOver();
  assert.deepEqual(mergeFindings(S, 1, 'codex', [f('important', true, 'F1', 'still there')]), ['F1']);
  judged(1, titled('the same', 'important', 'F1'));
  assert.deepEqual([one('F1').pass, openFindings(S, { carried: false })], [0, []]);
});
test('a round that asks nothing about carried ones takes no answer to them', () => {
  found('important', true);
  carryOver();
  found('important', true);
  heard(() => takeFindingAnswers(S, true, 'F1: declined — no\nF2: fixed — done', { carried: false }));
  isOpen('F1');
  assert.deepEqual([answer('F1'), answer('F2')], [null, 'fixed done']);
});
test('whose findings had to be answered, in words', () => {
  assert.equal(askedBy(S), '');
  judged(1, titled('A'));
  assert.equal(askedBy(S), "the verifier's earlier findings");
  found('important', true);
  assert.equal(askedBy(S), 'the findings of the reviewers and the verifier');
  judged(2);
  fs.writeFileSync(S, JSON.stringify(all().slice(1)));
  assert.equal(askedBy(S), "the reviewers' findings");
});
test("the verifier's are not in the section Reviewers", () => {
  judged(1, titled('A'));
  assert.equal(findingsForPr(S, [], H), '');
  assert.equal(pr(pass('codex', H)), '## Reviewers\n\n- `codex`: 1 pass, no findings. Last saw `cccccccccccc`.');
});

// ---- a reviewer's result ---------------------------------------------------------------
const read = (text: string): Report[] | null => {
  let result: Report[] | null = null;
  heard(() => { result = readFindings(write(inWorld('result'), text + '\n')); });
  return result;
};
const result = (...findings: object[]): string => JSON.stringify({ findings });
const refused: [name: string, text: string][] = [
  ['no JSON', 'All good.'],
  ['an empty result', ''],
  ['findings that are no list', '{"findings": 1}'],
  ['an unknown severity', result({ ...f('important', true), severity: 'blocker' })],
  ['a text for introduced', result({ ...f('important', true), introduced: 'yes' })],
  ['a missing key', result({ ...f('important', true), new_evidence: undefined })],
  ['an unknown key', result({ ...f('important', true), extra: 1 })],
  ['an unknown key next to the findings', JSON.stringify({ findings: [f('important', true)], extra: 1 })],
  ['a line that is no whole number', result({ ...f('important', true), line: 1.5 })],
  ['in_task that is neither true nor false', result({ ...f('important', true), in_task: 'yes' })],
];
for (const [name, text] of refused) test(`refused: ${name}`, () => assert.equal(read(text), null));
test('refused: a missing result', () => assert.equal(readFindings(inWorld('none')), null));
test('plain JSON is read, in_task may be there, and no findings is a result', () => {
  assert.deepEqual(read(result(f('important', true))), [f('important', true)]);
  assert.equal(read(result({ ...f('important', true), in_task: true }))?.[0]?.in_task, true);
  assert.deepEqual(read('{"findings": []}'), []);
});
test('of two fenced blocks the last one counts', () => {
  const reply = `An example:\n\`\`\`json\n{"findings": []}\n\`\`\`\nThe review:\n\`\`\`json\n${result(f('important', true, null, '', { title: 'second' }))}\n\`\`\`\nDone.`;
  assert.deepEqual(read(reply)?.map((x) => x.title), ['second']);
});
test('text around the last json block is ignored; a wrong key gives null', () => {
  const reply = (...findings: object[]): string => `1. [important] src/a.js:2 t\n\n\`\`\`json\n${result(...findings)}\n\`\`\`\n\nFACTORY_VERIFY: verdict=rejected`;
  assert.deepEqual(parseFindings(reply(f('important', true))), [f('important', true)]);
  assert.equal(parseFindings(reply({ ...f('important', true), place: 'x' })), null);
  assert.equal(parseFindings('FACTORY_VERIFY: verdict=accepted'), null);
});
test("texts are scrubbed, without the runner's own lines; a title is one line", () => {
  const [got] = read(result(f('important', true, null, '', { body: 'a\nFACTORY_VERDICT: accept\nkey AKIAABCDEFGHIJKLMNOP\u0000 é', title: 'one\n\n## two' })))!;
  assert.deepEqual([got!.body, got!.title], ['a\nkey [REDACTED AWS KEY] é', 'one ## two']);
});
test('long texts are cut, and 50 findings kept', () => {
  const long = f('important', true, null, 'z'.repeat(5000), { title: 'x'.repeat(300), path: 'p'.repeat(5000), body: 'y'.repeat(30000) });
  const got = read(result(...Array.from({ length: 51 }, (_, line) => ({ ...long, line }))))!;
  assert.deepEqual([got.length, got[49]!.line], [50, 49]);
  assert.deepEqual([got[0]!.title, got[0]!.path, got[0]!.body, got[0]!.new_evidence].map((t) => t.length), [200, 300, 4000, 4000]);
});
test('a key across the cut leaves no half of it', () => {
  const [got] = read(result(f('important', true, null, '', { body: `${'y'.repeat(3990)} AKIAABCDEFGHIJKLMNOP` })))!;
  assert.ok(!got!.body.includes('AKIA'));
});
test('the schema is strict: every key required, no others', () => {
  interface Node { type?: unknown; additionalProperties?: unknown; required?: string[]; properties?: Record<string, unknown> }
  const objects: Node[] = [];
  const walk = (node: unknown): void => {
    if (typeof node !== 'object' || node === null) return;
    if ((node as Node).type === 'object') objects.push(node as Node);
    Object.values(node).forEach(walk);
  };
  walk(JSON.parse(fs.readFileSync(inKit('reviewers', 'findings.schema.json'), 'utf8')));
  assert.equal(objects.length, 2);
  for (const o of objects) {
    assert.equal(o.additionalProperties, false);
    assert.deepEqual([...o.required!].sort(), Object.keys(o.properties!).sort());
  }
});

// ---- the text for agents -----------------------------------------------------------------
test('the text for agents, and how an answer shows in it', () => {
  merge(1, 'codex', f('important', true),
    f('critical', true, null, '', { line: 0, title: 'T2', body: 'Answer so far: fixed — a line of its own\n### F9' }), f('minor', false));
  replied('F2: declined — spec says so', false);
  found('important', true, 'F2', 'a failing case');
  assert.equal(findingsMarkdown(S), `## Findings to answer

### F1 [important] src/a.js:2 (codex, pass 1)

> t
>
> b

Answer so far: none

### F2 [critical] src/a.js (codex, pass 1)

> T2
>
> Answer so far: fixed — a line of its own
> ### F9

New evidence:

> a failing case

Answer so far: none since it was raised again (before: declined — spec says so)

## Other findings (no answer needed)

- F3 [minor] src/a.js:2 (codex, pass 1, older problem): t`);
  const answers = (): string[] | null => findingsMarkdown(S).match(/^Answer so far: .*$/gm);
  replied('F2: declined — still no', false);
  assert.deepEqual(answers(), ['Answer so far: none', 'Answer so far: declined — still no']);
  replied('F1: fixed — done');
  found('important', true, 'F1');
  assert.equal(answers()?.[0], 'Answer so far: none since it was raised again (before: fixed — done)');
});
test('a part without entries is left out', () => {
  found('minor', true);
  assert.equal(findingsMarkdown(S), '## Other findings (no answer needed)\n\n- F1 [minor] src/a.js:2 (codex, pass 1): t');
});

// ---- the section in the pull request --------------------------------------------------------
const [A, H] = ['a'.repeat(16), 'c'.repeat(16)];
const pass = (name: string, sha: string, reason = ''): Pass => ({ name, pass: 1, sha, status: reason ? 'failed' : 'reviewed', reason });
const pr = (...passes: Pass[]): string => findingsForPr(S, passes, H);
const UNSEEN = 'No reviewer has seen the final commit.';
/** The zero-width space that keeps GitHub from making a link, shown as ~. */
const entry = (text = pr()): string => text.split('\n').find((l) => l.startsWith('- F1 '))!.replaceAll('\u200b', '~');

test('pull request: nothing without passes and findings', () => assert.equal(pr(), ''));
test('pull request: what the task causes, by who checked the task', () => {
  found('important', true, null, '', { in_task: true });
  assert.ok(pr().includes('**For you to decide:** the approved task itself causes these'));
  assert.ok(findingsForPr(S, [], H, 0, 'task checked by triage').includes('**For you to decide:** the task checked by triage itself causes these'));
});
test('pull request: nothing found, and one that did not review', () =>
  assert.equal(pr(pass('codex', H), pass('claude', H, 'timed out after 30 min')),
    '## Reviewers\n\n- `codex`: 1 pass, no findings. Last saw `cccccccccccc`.\n- `claude`: did not review: timed out after 30 min'));

test('pull request: one that only repeated what an earlier run found has nothing new, which is not nothing', () => {
  carried();
  merge(1, 'codex', f('minor', true, 'F2'));
  const read = { ...pass('codex', H), findings: { critical: 0, important: 0, minor: 1 } };
  assert.equal(pr(read), '## Reviewers\n\n- `codex`: 1 pass, nothing new. Last saw `cccccccccccc`.');
});

const four = (): void => {
  merge(1, 'codex', f('important', true), f('important', true, null, '', { line: 0, title: 'T2.' }), f('minor', true), f('minor', false));
  replied('F1: fixed — done\nF2: declined — the spec asks for this order');
};
test('pull request: the whole section', () => {
  four();
  assert.equal(pr(pass('codex', A), pass('codex', H)), `## Reviewers

- \`codex\`: 2 passes, 1 finding fixed, 1 declined. Last saw \`cccccccccccc\`.

**Declined findings:**

- F2 [important] \`src/a.js\` T2. Reason: the spec asks for this order

<details><summary>All findings (3)</summary>

- F1 [important] \`src/a.js:2\` (codex) t: b. Answer: fixed — done
- F2 [important] \`src/a.js\` (codex) T2: b. Answer: declined, see above
- F3 [minor] \`src/a.js:2\` (codex) t: b

</details>

<details><summary>Older problems it noticed (1)</summary>

- F4 [minor] \`src/a.js:2\` (codex) t: b

</details>`);
});
test('pull request: which commit was seen last', () => {
  four();
  const lines = (...passes: Pass[]): string[] => pr(...passes).split('\n');
  assert.ok(lines(pass('codex', A)).includes(UNSEEN), 'HEAD is not the commit of the last pass');
  const failed = [pass('codex', A), pass('codex', H, 'usage limit reached')];
  assert.ok(lines(...failed).includes('- `codex`: 2 passes, 1 finding fixed, 1 declined, failed 1 time: usage limit reached. Last saw `aaaaaaaaaaaa`.'));
  assert.ok(lines(...failed).includes(UNSEEN), 'failed in the last pass: the commit before is the last it saw');
  const both = lines(...failed, pass('claude', H));
  assert.ok(!both.includes(UNSEEN), 'one of two saw the last commit');
  assert.ok(both.includes('- `claude`: 1 pass, no findings. Last saw `cccccccccccc`.'));
});
test('pull request: findings of the run before, without a pass in this one, or a failed one', () => {
  four();
  const lines = pr().split('\n');
  assert.ok(lines.includes('- `codex`: no pass in this run. From the run before: 1 finding fixed, 1 declined.'));
  assert.ok(lines.includes('**Declined findings:**') && !lines.includes(UNSEEN));
  assert.ok(pr(pass('codex', H, 'usage limit reached.')).split('\n')
    .includes('- `codex`: did not review: usage limit reached. From the run before: 1 finding fixed, 1 declined.'));
});
test('pull request: what is left open is not called answered, also when it was once', () => {
  four();
  found('important', true, 'F1');
  const text = pr(pass('codex', H));
  assert.ok(text.includes('- `codex`: 1 pass, 1 finding declined, 1 left open. Last saw'));
  assert.match(text, /^- F1 .* t: b\. Left open$/m);
  assert.doesNotMatch(text, /Answer: fixed/);
});
test('still open, as the pull request lists it: at most 30, in the room that the section Reviewers then has less', () => {
  assert.equal(stillOpenLines(S), '');
  merge(1, 'codex', f('important', true, null, '', { title: 'T <b>.', body: 'fixes #12\n\nask @me.' }), f('minor', true));
  judged(1, titled('worse', 'critical'));
  assert.equal(stillOpenLines(S).replaceAll('\u200b', '~'), '- F3 [critical] `src/a.js:2` (verifier) worse: b\n- F1 [important] `src/a.js:2` (codex) T &lt;b>: fixes #~12 ask @~me.');
  carryOver();
  assert.match(stillOpenLines(S), /\(verifier, an earlier run\)/);
  const many = (body: string): string => { fs.rmSync(S); merge(1, 'codex', ...Array.from({ length: 40 }, () => f('important', true, null, '', { body }))); return stillOpenLines(S); };
  assert.match(many('b'), /^(- F.*\n){30}- \.\.\. and 10 more in the run's logs$/);
  const long = many('<'.repeat(600));
  assert.ok(long.length < 18100 && long.length > 15000, String(long.length));
  assert.ok(long.length + findingsForPr(S, [], H, long.length).length < 21000);
});
const critical = (more: Partial<Report>): void => merge(1, 'codex', f('critical', true, null, '', more));
test('pull request: one line each, without HTML, mentions or links to issues', () => {
  critical({ path: 'a`b', title: '</details> fixes #12, ask @me', body: `one\n\n<!-- factory-summary:end --> https://github.com/me/demo/issues/7 ${'x'.repeat(400)}` });
  assert.equal(pr().match(/^- F1 /gm)?.length, 1);
  assert.doesNotMatch(entry(), /<|#12|@me|:\/\/github|a`b/);
  assert.match(entry(), /&lt;\/details> fixes #.*one &lt;!-- factory-summary:end/);
  assert.ok(entry().replace(/[^x]/g, '').length < 300);
});
test('pull request: no image and no link either', () => {
  critical({ title: '![x](https://e.com/i.png)', body: 'see www.e.com, [a](b)' });
  assert.equal(entry(), '- F1 [critical] `src/a.js:2` (codex) !~[x]~(https://~e.com/i.png): see www~.e.com, [a]~(b). Left open');
});
test('pull request: an HTML entity stays text', () => {
  critical({ title: '&#64;name &commat;name', body: 'fixes &#35;12 &lt;b>' });
  assert.equal(entry(), '- F1 [critical] `src/a.js:2` (codex) &amp;#~64;name &amp;commat;name: fixes &amp;#~35;12 &amp;lt;b>. Left open');
});
test('pull request: cut before it is escaped, so there is no half entity', () => {
  critical({ title: '&'.repeat(300), body: '<'.repeat(400) });
  assert.deepEqual([/&amp;/g, /&lt;/g, /&/g].map((re) => entry().match(re)?.length), [197, 297, 494]);
});
test('pull request: a cut text ends in one sign, not in dots', () => {
  critical({ title: 't'.repeat(300), body: 'b'.repeat(400) });
  replied('F1: declined — no', false);
  assert.match(pr(), /ttt…\. Reason: no$/m);
  assert.match(pr(), /ttt…: bbb*…\. Answer: /);
  assert.ok(!pr().includes('..'));
});
const count = (re: RegExp): number => pr().match(re)?.length ?? 0;
test('pull request: "see above" only for a reason that is listed there', () => {
  merge(1, 'codex', ...Array.from({ length: 12 }, () => f('critical', true)));
  replied(Array.from({ length: 12 }, (_, i) => `F${i + 1}: declined — ${'<'.repeat(500)}`).join('\n'), false);
  assert.deepEqual([count(/Reason: /g), count(/Answer: declined, see above$/gm), count(/Answer: declined$/gm)], [8, 8, 4]);
});
test('pull request: never longer than about 20000 characters, and it says what is missing', () => {
  merge(1, 'codex', ...Array.from({ length: 50 }, () => f('critical', true, null, '', { path: 'p'.repeat(4000), title: 'y'.repeat(200), body: '<'.repeat(4000) })));
  replied(Array.from({ length: 50 }, (_, i) => `F${i + 1}: declined — ${'7'.padStart(500, '0')}`).join('\n'), false);
  assert.ok(pr().length < 21000 && pr().length > 10000, String(pr().length));
  assert.equal(count(/^- \.\.\. and [0-9]+ more in the run's logs$/gm), 2);
  assert.equal(count(/<details>/g), count(/<\/details>/g));
});
test('pull request: what the task itself causes is for the human, in the open', () => {
  merge(1, 'codex', f('important', true, null, '', { in_task: true }), f('minor', true, null, '', { in_task: true }), f('minor', false));
  const text = pr(pass('codex', H));
  assert.ok(text.split('\n').includes('- `codex`: 1 pass, no findings to answer. Last saw `cccccccccccc`.'));
  assert.equal(text.match(/^- F1 /gm)?.length, 1);
  const open = text.slice(0, text.indexOf('<details>'));
  assert.deepEqual(open.slice(open.indexOf('**For you to decide:**')).match(/^- F\d+ /gm), ['- F1 ']);
});

// ---- a reviewer that did not review, under "What to check" ------------------------------------
/** The passes of one reviewer, in order: the reason when it failed, else ''. */
const by = (name: string, ...reasons: string[]): Pass[] => reasons.map((reason, i) => ({ ...pass(name, `${i + 1}`.repeat(16), reason), pass: i + 1 }));
const both = ['codex', 'claude'];
const notReviewed: [name: string, names: string[], passes: Pass[], lines: string[]][] = [
  ['no pass', both, [], []],
  ['both reviewed', both, [...by('codex', ''), ...by('claude', '')], []],
  ['one never did', both, [...by('codex', 'timed out after 30 min'), ...by('claude', '')],
    ['`codex` did not review this change: timed out after 30 min. Only `claude` did.']],
  ['one never did, two others did', [...both, 'own'], [...by('codex', 'x'), ...by('claude', ''), ...by('own', '')],
    ['`codex` did not review this change: x. Only `claude` and `own` did.']],
  ['one failed in the last pass', both, [...by('codex', '', 'exit 1'), ...by('claude', '', '')],
    ['`codex` last read `111111111111` and not what came after it: exit 1.']],
  ['the last commit it read, and the last reason', ['codex'], by('codex', '', '', 'a', 'b'),
    ['`codex` last read `222222222222` and not what came after it: b.']],
  ['one never did, the other not in the last pass', both, [...by('codex', 'a', 'b'), ...by('claude', '', 'c')],
    ['`codex` did not review this change: b. Only `claude` did.', '`claude` last read `111111111111` and not what came after it: c.']],
  ['it failed, and reviewed later', both, by('codex', 'x', ''), []],
  ['none did', both, [...by('codex', 'a'), ...by('claude', 'b')], ['No reviewer read this change: `codex`: a; `claude`: b.']],
  ['the only one did not', ['codex'], by('codex', 'a'), ['No reviewer read this change: `codex`: a.']],
  ['the passes were used up without a failure', ['codex'], by('codex', '', '', '', ''), []],
  ['a reason with a full stop gives one', ['codex'], by('codex', 'a.'), ['No reviewer read this change: `codex`: a.']],
  ['a reason mentions nobody', ['codex'], by('codex', 'ask @me <b>'), ['No reviewer read this change: `codex`: ask @\u200bme &lt;b>.']],
];
for (const [name, names, passes, lines] of notReviewed) test(`did not review: ${name}`, () => assert.deepEqual(notReviewedLines(names, passes), lines));
test('did not review: a long reason is cut, and ends in one sign', () =>
  assert.match(notReviewedLines(['codex'], by('codex', 'x'.repeat(300))).join('\n'), /: x{197}…\.$/));

// ---- the implementer's notes of several turns ---------------------------------------------------
const long = (lines: number, mark: string): string => Array.from({ length: lines }, (_, i) => `${mark} ${String(i + 1).padStart(99, '0')}`).join('\n');
const linesWith = (text: string, re: RegExp): number => text.split('\n').filter((l) => re.test(l)).length;
test('notes: the new reply goes below the older ones', () => assert.equal(addNotes('One.', 2, 'Two.'), 'One.\n\n**Round 2:**\n\nTwo.'));
test('notes too long: the new reply is whole, the older text loses its beginning, and that is said once', () => {
  const notes = addNotes(long(190, 'a'), 2, long(100, 'b'));
  assert.ok(notes.length < 20200);
  assert.equal(linesWith(notes, /^b /), 100);
  assert.equal(linesWith(notes, /^a 0*190$/), 1);
  assert.equal(linesWith(notes, /^a 0*1$/), 0);
  assert.ok(linesWith(notes, /^a /) > 80);
  assert.equal(notes.split('\n')[0], '_(The beginning of these notes was cut: they were too long.)_');
  const again = addNotes(addNotes(notes, 3, 'Three.'), 4, long(190, 'd'));
  assert.equal(linesWith(again, /^_\(The beginning/), 1);
  assert.equal(linesWith(again, /^d /), 190);
  assert.equal(linesWith(again, /^Three\.$/), 1);
});
test('a cut inside a code block takes the rest of the block too', () => {
  const notes = addNotes(`Before.\n\`\`\`\n${long(190, 'a')}\n\`\`\`\nAfter.`, 2, long(100, 'b'));
  assert.equal(linesWith(notes, /^(a |`)/), 0);
  assert.equal(linesWith(notes, /^After\.$/), 1);
});
