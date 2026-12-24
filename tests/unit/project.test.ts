import './world.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isOther, readMark, tooHardMark, writerIn } from '../../src/history/too-hard.ts';
import { setSignedIn } from '../../src/lib/accounts.ts';
import { config } from '../../src/lib/config.ts';
import { contractYaml } from '../../src/lib/contracts.ts';
import type { TaskIssue } from '../../src/lib/queue.ts';
import { readProject } from '../../src/project/document.ts';
import { carries, childrenOf } from '../../src/project/state.ts';

const task = (id: string, on: string[] = []): string =>
  `- id: ${id}\n  goal: "${id} works"\n  spec_refs: []\n  depends_on: [${on.join(', ')}]\n  non_goals: []\n  acceptance: ["it works"]\n  verification: []\n  risk: low`;
const milestone = (n: number, ...tasks: string[]): string => `## Milestone ${n}: Part ${n}\n\nText.\n\n\`\`\`yaml\n${tasks.join('\n')}\n\`\`\`\n`;
const TOP = '# Shop\n\n## Product\n\nFor shops.\n\n## Architecture\n\nOne service.\n\n';
const doc = (...parts: string[]): string => TOP + parts.join('\n');
const problems = (text: string): string => readProject(text).errors.join('\n');

test('a document: its name, its milestones and their tasks', () => {
  const { project, errors } = readProject(doc(milestone(0, task('shop-t01')), milestone(1, task('shop-t02', ['shop-t01']), task('shop-t03', ['shop-t02']))));
  assert.deepEqual(errors, []);
  assert.equal(project?.name, 'shop');
  assert.deepEqual(project?.milestones.map((m) => [m.n, m.title, m.tasks.map((t) => t.id)]), [[0, 'Part 0', ['shop-t01']], [1, 'Part 1', ['shop-t02', 'shop-t03']]]);
});
test('what is not valid is said', () => {
  const first = milestone(0, task('shop-t01'));
  const cases: [string, string][] = [
    [TOP, 'has no "## Milestone 0'],
    [doc(first).replace('One service.', ''), '"## Architecture"'],
    [doc(milestone(1, task('shop-t01'))), 'where 0 belongs'],
    [doc(first, milestone(1)), 'milestone 1 has no task contract'],
    [doc(first, milestone(1, task('other-t02'))), 'every task id begins with'],
    [doc(milestone(0, task('shop-t01', ['shop-t02'])), milestone(1, task('shop-t02'))), 'depends on a later milestone: shop-t02'],
    [doc(milestone(0, task('shop-t01'), task('shop-t02'))), 'shop-t02 closes milestone 0'],
    [doc(first, milestone(1, task('shop-t01'))), 'duplicate task id'],
    [doc(first, `## Later\n\n\`\`\`yaml\n${task('shop-t09')}\n\`\`\`\n`), 'outside its milestones'],
    [doc(milestone(0, task('shop-t01').replace('it works', 'TODO'))), 'placeholder'],
  ];
  for (const [text, says] of cases) assert.ok(problems(text).includes(says), `${says}: ${problems(text)}`);
  assert.equal(readProject(TOP).project, null);
});
test('a heading in a code block is no milestone', () => {
  const { project } = readProject(doc('~~~\n## Milestone 0: no\n~~~\n', milestone(0, task('shop-t01'))));
  assert.equal(project?.milestones.length, 1);
});
test('the last task may wait for the others through each other', () => {
  assert.equal(problems(doc(milestone(0, task('a-t01'), task('a-t02', ['a-t01']), task('a-t03', ['a-t02'])))), '');
});

test('the issues of a project: by its number, and only from who decides or the factory', () => {
  Object.assign(config, { ALLOWED_AUTHORS: 'me', FACTORY_ACCOUNT: 'robot' });
  setSignedIn('me');
  const issue = (number: number, login: string, project: string): TaskIssue => ({
    number, author: { login }, state: 'OPEN', url: '', labels: [], body: `<!-- factory-handoff:v1 -->\nproject: ${project}\n<!-- /factory-handoff -->\n` });
  const all = [issue(1, 'me', '5'), issue(2, 'robot', '5'), issue(3, 'mallory', '5'), issue(4, 'me', '55'), { ...issue(6, 'me', '7'), body: 'project: 5' }];
  assert.deepEqual(childrenOf(5, all).map((i) => i.number), [1, 2]);
});
test('an issue carries the contract that the document has, or another one', () => {
  const [t] = readProject(doc(milestone(0, task('shop-t01')))).project!.milestones[0]!.tasks;
  const body = `<!-- factory-contract:begin -->\n\`\`\`yaml\n${contractYaml(t!)}\`\`\`\n<!-- factory-contract:end -->\n`;
  assert.ok(carries({ body }, t!));
  assert.ok(carries({ body: body.replaceAll('\n', '\r\n') }, t!));
  assert.ok(!carries({ body }, { ...t!, acceptance: ['something else'] }));
});

test('the mark of what was too hard keeps the reason and the model', () => {
  const model = { asked: 'opus', ran: 'claude-x-1' };
  assert.deepEqual(readMark(`text\n${tooHardMark('goal_no_gain', model)}\n`), { reason: 'goal_no_gain', model });
  assert.deepEqual(readMark(tooHardMark('rounds_exhausted', null))?.model, { asked: '', ran: '' });
  assert.equal(readMark(tooHardMark('rounds_exhausted', { asked: 'a --> <b', ran: '' }))?.model.asked, 'a--b');
  assert.equal(readMark('nothing'), null);
});
test('another model: by what ran, else by what was asked for', () => {
  assert.ok(isOther({ asked: 'default', ran: 'x' }, { asked: 'default', ran: 'y' }), 'the default moved on');
  assert.ok(!isOther({ asked: 'default', ran: 'x' }, { asked: 'opus', ran: 'x' }), 'the same under another name');
  assert.ok(isOther({ asked: 'default', ran: 'x' }, { asked: 'opus', ran: '' }));
  assert.ok(!isOther({ asked: 'default', ran: 'x' }, { asked: 'x', ran: '' }), 'named now, and not run yet');
  assert.ok(!isOther({ asked: 'x[1m]', ran: '' }, { asked: 'default', ran: 'x' }));
});
test('the model that wrote: not a judge', () => {
  const call = (role: string, model_id: string): never => ({ role, model: 'default', model_id }) as never;
  assert.deepEqual(writerIn([call('implementer', 'x'), call('verifier', 'y')]), { asked: 'default', ran: 'x' });
  assert.equal(writerIn([call('verifier', 'y')]), null);
});
