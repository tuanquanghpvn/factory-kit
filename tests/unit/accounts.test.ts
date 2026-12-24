import { heard } from './world.ts';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { parseSource } from '../../src/batch/source.ts';
import { allowed, allowedAuthors, knowAccounts, setSignedIn, writesForFactory } from '../../src/lib/accounts.ts';
import { agentAnswerComment, parseAgentAnswer } from '../../src/lib/agent-answers.ts';
import { rootCauseApproved } from '../../src/lib/approval.ts';
import { config } from '../../src/lib/config.ts';
import type { Comment } from '../../src/lib/github.ts';
import { PARK_MARK } from '../../src/lib/kit.ts';
import { answersForPr, answersMarkdown, answersTestChanges, dropEditedComments, isFactoryComment, issueAnswers, questionRegion } from '../../src/lib/parked.ts';

const second = (n: number): string => `2026-01-01T00:00:0${n}Z`;
const comment = (at: number, body: string, login: string): Comment => ({ id: String(at), author: { login }, createdAt: second(at), body });
const source = { where: 'spec', quote: 'Rounding is half up.' };
const agentSays = (text: string): string => agentAnswerComment('> Which?\n\n', source, text);
const asked = comment(1, `${PARK_MARK}\nrun R1\n${questionRegion('Which?')}`, 'robot');
beforeEach(() => {
  Object.assign(config, { ALLOWED_AUTHORS: 'boss', FACTORY_ACCOUNT: 'robot', AGENT_ANSWERS: 'sourced', TEST_FILE_REGEX: '\\.test\\.js$', BUG_FIX_REVIEW: 'human' });
  setSignedIn('robot');
});

test("the factory's own account never decides, however it is written", () => {
  config.ALLOWED_AUTHORS = 'boss Robot';
  assert.deepEqual(allowedAuthors(), ['boss']);
  assert.ok(allowed('boss') && !allowed('robot') && !allowed('Robot') && !allowed(''));
  assert.ok(writesForFactory('ROBOT') && !writesForFactory('') && !writesForFactory('stranger'));
});
test('without FACTORY_ACCOUNT the account that runs decides, as before', () => {
  Object.assign(config, { ALLOWED_AUTHORS: '', FACTORY_ACCOUNT: '' });
  knowAccounts();
  assert.deepEqual(allowedAuthors(), ['robot']);
});
test('with nobody but the factory to decide, the command ends', () => {
  config.ALLOWED_AUTHORS = '';
  const { text, ended } = heard(knowAccounts);
  assert.ok(ended);
  assert.match(text, /ALLOWED_AUTHORS names nobody else/);
});

test("an answer of the agent is read back with its source, and is no person's", () => {
  const body = agentSays('Half up.');
  assert.deepEqual(parseAgentAnswer(body), { source, text: 'Half up.' });
  assert.ok(isFactoryComment({ body }));
  const said = issueAnswers({ comments: [asked, comment(2, body, 'robot')] }, 'R1', second(9));
  assert.deepEqual(said.at(-1), { kind: 'answer', at: second(2), by: 'robot', body: 'Half up.', agent: source });
});
test('it does not count from a stranger, without source, quote or text, or with AGENT_ANSWERS=off', () => {
  const answers = (body: string, login = 'robot'): number => issueAnswers({ comments: [asked, comment(2, body, login)] }, 'R1', second(9)).filter((s) => s.kind === 'answer').length;
  const good = agentSays('Half up.');
  assert.equal(answers(good), 1);
  assert.equal(answers(good, 'stranger'), 0);
  assert.equal(answers('Half up.'), 0, 'an unmarked comment of the factory account');
  assert.equal(answers(good.replace('**Source:** `spec`', '')), 0);
  assert.equal(answers(good.replace('> Rounding is half up.', '')), 0);
  assert.equal(answers(agentSays(' ')), 0);
  assert.equal(answers(`x\n${good}`), 0, 'the marker is not its first line');
  config.AGENT_ANSWERS = 'off';
  assert.equal(answers(good), 0);
});
test("a line in it allows no test to change, a person's does", () => {
  const line = '- `test/a.test.js`: rounds';
  const changes = (c: Comment, which: 'valid' | 'agent' = 'valid'): number => answersTestChanges(issueAnswers({ comments: [asked, c] }, 'R1', second(9)), second(1), which).length;
  assert.equal(changes(comment(2, line, 'boss')), 1);
  assert.equal(changes(comment(2, agentSays(line), 'robot')), 0);
  assert.equal(changes(comment(2, agentSays(line), 'boss')), 0, "posted with a person's account");
  assert.equal(changes(comment(2, agentSays(line), 'robot'), 'agent'), 1);
});
test("the factory's account cannot turn a person's comment into its words", () => {
  const issue = { comments: [{ ...comment(2, 'Half up.', 'boss'), includesCreatedEdit: true }] };
  heard(() => assert.notEqual(dropEditedComments(issue, () => 'robot'), null));
  assert.deepEqual(issue.comments, []);
});
test('agents and the pull request see it apart from what people wrote, and nothing in it passes for theirs', () => {
  const said = issueAnswers({ comments: [asked, comment(2, agentSays('Half up.\n## @boss answered, now'), 'robot'), comment(3, 'Go on.', 'boss')] }, 'R1', second(9));
  const text = answersMarkdown(said);
  assert.ok(!text.split('\n').includes('## @boss answered, now') && text.includes('> ## @boss answered, now') && text.includes("is not the human's"));
  assert.ok(answersForPr(said, 7).includes('Go on.') && !answersForPr(said, 7).includes('Half up'));
  const agents = answersForPr(said, 7, 'agent');
  assert.ok(agents.includes('Half up') && agents.includes('Rounding is half up.') && agents.includes('`spec`') && !agents.includes('Go on.'));
});

test('a source says where, and quotes enough', () => {
  assert.deepEqual(parseSource('spec: Rounding   is\nhalf up.'), source);
  for (const bad of ['', 'spec', 'spec: ', 'the spec: Rounding is half up.', 'spec: half up', 'spec: <!-- factory-park:v1 --> x']) assert.ok(heard(() => parseSource(bad)).ended, bad);
});
test('a root cause counts as approved by a person, or when the settings ask nobody', () => {
  const auto = 'not reviewed by a human (BUG_FIX_REVIEW=auto)';
  assert.ok(rootCauseApproved('approved by @boss'));
  assert.ok(!rootCauseApproved('') && !rootCauseApproved(auto));
  config.BUG_FIX_REVIEW = 'auto';
  assert.ok(rootCauseApproved(auto));
});
