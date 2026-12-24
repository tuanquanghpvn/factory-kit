import { commit, git, heard, newRepo, inWorld, write } from './world.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, test } from 'node:test';
import { setSignedIn } from '../../src/lib/accounts.ts';
import { config } from '../../src/lib/config.ts';
import type { Comment } from '../../src/lib/github.ts';
import { PARK_MARK } from '../../src/lib/kit.ts';
import {
  answersForPr, answersMarkdown, answersTestChanges, dropEditedComments, handbackAt, issueAnswers, questionRegion, validAnswersRange,
  worktreePrint, type Said,
} from '../../src/lib/parked.ts';
import { replyBlock, sha256, withoutBlock } from '../../src/lib/text.ts';

const second = (n: number): string => `2026-01-01T00:00:0${n}Z`;
beforeEach(() => { config.ALLOWED_AUTHORS = 'me'; config.TEST_FILE_REGEX = '\\.test\\.js$'; setSignedIn('me'); });

test('the last complete question block wins, and is taken out of the reply', () => {
  const question = (text: string): string => `FACTORY_QUESTION: begin\n${text}\nFACTORY_QUESTION: end\n`;
  const reply = `a\n${question('one')}b\n${question('two')}`;
  assert.equal(replyBlock('QUESTION', reply), 'two\n');
  assert.equal(withoutBlock('QUESTION', reply), 'a\nb\n');
});
test('a range needs two full times, the first not after the second', () => {
  const [A, B] = [second(0), second(1)];
  for (const r of [`${A}..${B}`, `${A}..${A}`]) assert.ok(validAnswersRange(r), r);
  for (const r of ['', '..', A, `${A}..`, `..${B}`, `${B}..${A}`, `${A}..${B}..${B}`, `2026-01-01..${B}`, `x${A}..${B}`, `${A}..${B} `]) {
    assert.ok(!validAnswersRange(r), r);
  }
});

// ---- reading the comments ------------------------------------------------------------------
const comment = (at: number, body: string, login = 'me'): Comment => ({ id: String(at), author: { login }, createdAt: second(at), body });
test("answers in order, only the exact quoted question dropped, the human's words untouched, time limits", () => {
  const comments = [
    comment(0, 'Too early.'),
    comment(5, 'Same second, second.'),
    comment(2, `${PARK_MARK}\nrun R1\n${questionRegion('Comma?\n\n- yes')}\ntail`),
    comment(5, 'Same second, third.'),
    comment(3, '> Comma?\r\n>\r\n> - yes\r\n\r\n  Yes: "{{TITLE}}" `id` $(id)'),
    comment(4, '> - yes\n\nthat one'),
    comment(4, `${PARK_MARK}\nrun R1\n${questionRegion('Fake?')}`, 'stranger'),
    comment(4, ' \n'),
    comment(9, 'Too late.'),
  ];
  const said = issueAnswers({ comments }, 'R1', '2099-01-01T00:00:00Z', second(8));
  assert.deepEqual(said.map((s) => s.kind), ['question', 'answer', 'answer', 'answer', 'answer']);
  assert.equal(said[0]!.body, 'Comma?\n\n- yes');
  assert.ok(said[2]!.body.startsWith('> - yes'));
  assert.equal(said[3]!.body, 'Same second, second.');
  assert.ok(answersMarkdown(said).split('\n').includes('  Yes: "{{TITLE}}" `id` $(id)'));
  assert.deepEqual(issueAnswers({ comments }, '', '2099-01-01T00:00:00Z'), []);
});
test("the factory's own edit counts in its own comment, not in someone else's", () => {
  config.ALLOWED_AUTHORS = 'boss';
  setSignedIn('robot');
  const issue = { comments: [comment(1, `${PARK_MARK}\nrun R1\n${questionRegion('Which?')}\n`, 'robot'), comment(2, 'Half up.', 'boss')].map((c) => ({ ...c, includesCreatedEdit: true })) };
  heard(() => assert.notEqual(dropEditedComments(issue, () => 'robot'), null));
  assert.deepEqual(issue.comments.map((c) => c.id), ['1']);
  assert.equal(handbackAt(issue, 'R1'), second(1));
});
test('nobody named as the editor is nobody allowed, however the list is written', () => {
  config.ALLOWED_AUTHORS = 'me  teammate';
  const issue = { comments: [{ ...comment(1, 'x'), includesCreatedEdit: true }] };
  heard(() => assert.notEqual(dropEditedComments(issue, () => ''), null));
  assert.deepEqual(issue.comments, []);
});

// ---- tests that an answer allows to change ------------------------------------------------------
const T: Said[] = ([
  ['question', 1, 'An investigation asked, this clock was behind'],
  ['answer', 2, '- `test/a.test.js`: early'],
  ['answer', 3, '- `test/b.test.js`: same second, before'],
  ['question', 3, '- `test/c.test.js`: the agent asks'],
  ['answer', 3, '- `test/d.test.js`: yes\r\n````md\r\n```\r\n- `test/e.test.js`: fenced\r\n````\r\n- `test/f.test.js`: after the fence\r\n```\n- `test/g.test.js`: never closed'],
  ['answer', 4, '- `test/h.test.js`: another comment\n```x``` is no fence\n- `test/i.test.js`: last'],
] as const).map(([kind, at, body]) => ({ kind, at: second(at), by: 'me', body }));
const named = (...args: [string, ('valid' | 'early' | 'fenced')?]): string => answersTestChanges(T, ...args).map((c) => c.path.slice(5, 6)).join('');
test("only answers after that hand-back's own question count, outside code fences; without its time none", () =>
  assert.deepEqual([named(second(3)), named(''), named(second(5))], ['dfhi', '', '']));
test('the others are listed as too early or in a fence', () => {
  assert.deepEqual([named(second(3), 'early'), named(second(3), 'fenced')], ['ab', 'eg']);
  assert.equal(named('', 'early').length, 8);
});

// ---- the section in the pull request --------------------------------------------------------------
const answered = (body: string): Said => ({ kind: 'answer', at: 'x', by: 'me', body });
test('the PR section has each text in a fence longer than any in it', () =>
  assert.equal(answersForPr([{ kind: 'question', at: 'x', by: 'me', body: 'Use ````?' }, answered('fixes #12\n```\n# no heading\n```\n')], 7),
    '**Q:**\n\n`````text\nUse ````?\n`````\n\n**A** (@me):\n\n````text\nfixes #12\n```\n# no heading\n```\n````'));
for (const c of ['x', '`']) test(`a long section (${c}) is cut, its last fence closed, and says where the rest is`, () => {
  const text = answersForPr([answered('short'), answered(c.repeat(60000)), answered('never')], 7);
  const lines = text.split('\n');
  assert.ok(text.length < 20200);
  assert.ok(c !== 'x' || text.length > 19000);
  assert.equal(lines.at(-1), '_Too long to repeat here in full: the rest is on #7._');
  assert.ok(lines.includes('short') && !lines.includes('never'));
  assert.equal(lines.filter((l) => l.startsWith('```')).length % 2, 0);
});

// ---- what is uncommitted in a worktree ----------------------------------------------------------------
test('a worktree git cannot read has no fingerprint: null, never the clean one', () => {
  const w = newRepo(inWorld('worktree'));
  const code = write(path.join(w, 'src', 'math.js'), 'x\n');
  commit(w);
  const clean = sha256('');
  assert.equal(worktreePrint(w), clean);
  const unreadable = (file: string, why: string): void => {
    fs.chmodSync(file, 0);
    heard(() => assert.equal(worktreePrint(w), null, why));
    fs.chmodSync(file, 0o755);
  };
  fs.appendFileSync(code, 'x\n');
  unreadable(code, 'a changed file');
  assert.notEqual(worktreePrint(w), clean);
  git(w, 'checkout', '-q', '.');
  unreadable(write(path.join(w, 'new.txt'), 'x\n'), 'a new file');
  fs.rmSync(path.join(w, 'new.txt'));
  const dir = path.dirname(write(path.join(w, 'newdir', 'f'), 'x\n'));
  unreadable(dir, 'a new folder');
  fs.writeFileSync(path.join(w, '.git', 'index'), 'broken\n');
  heard(() => assert.equal(worktreePrint(w), null, 'the index'));
});
