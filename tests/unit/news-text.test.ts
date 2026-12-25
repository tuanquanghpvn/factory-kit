// The text of a message to Telegram: what goes on, and what the human does.
import './world.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSilent, stoppedWhat, stoppedYou, telegramText, tooHardWhat, type State } from '../../src/lib/news-text.ts';

test('a message about an issue: state first, then the issue, you, next, repository, link', () => assert.equal(
  telegramText({ about: { issue: 1530, title: "Generate quests", state: 'again', what: 'addressing your review', you: 'nothing to do', next: 'a message when the answers are on the PR, or when it needs you' },
    title: 'Factory: #1530 started', message: 'Generate quests', repo: 'me/demo', link: 'https://x/pull/1' }),
  '🔁 Running again — addressing your review\n#1530 Generate quests\n\n👤 You: nothing to do\n⏭ Next: a message when the answers are on the PR, or when it needs you\n📦 me/demo\n🔗 https://x/pull/1'));
test('each state has its icon and its word', () => {
  const first = (state: State) => telegramText({ about: { issue: 1, title: 't', state, what: 'w' }, title: '', message: '', repo: 'r' }).split('\n')[0];
  assert.deepEqual((['running', 'again', 'turn', 'stopped', 'paused'] as const).map(first),
    ['🟢 Running — w', '🔁 Running again — w', '🟡 Your turn — w', '🔴 Stopped — w', '⏸ Paused — w']);
});
test('only work that goes on is silent', () => assert.deepEqual(
  (['running', 'again', 'turn', 'stopped', 'paused'] as const).map(isSilent), [true, true, false, false, true]));
test('without you, next or link, their lines are left out', () => assert.equal(
  telegramText({ about: { issue: 2, title: 't', state: 'stopped', what: 'w' }, title: '', message: '', repo: 'me/demo' }),
  '🔴 Stopped — w\n#2 t\n\n📦 me/demo'));
test('a title is one line', () => assert.equal(
  telegramText({ about: { issue: 2, title: 'a\nb\u0007c', state: 'turn', what: 'w' }, title: '', message: '', repo: 'r' }).split('\n')[1], '#2 a b c'));
test('news that is about no issue: an icon, no prefix', () => {
  assert.equal(telegramText({ title: 'Factory: the loop has stopped', message: 'why', repo: 'me/demo', attention: true }), '🔴 The loop has stopped\nwhy\n\n📦 me/demo');
  assert.equal(telegramText({ title: 'Factory: connected', message: 'News from this machine comes here.', repo: 'me/demo', link: 'https://x' }).split('\n')[0], 'ℹ️ Connected');
  assert.equal(telegramText({ title: 'no prefix', message: '', repo: 'r' }), 'ℹ️ no prefix\n\n📦 r');
});
test('the prefix goes with or without its colon', () => {
  const first = (title: string) => telegramText({ title, message: '', repo: 'r' }).split('\n')[0];
  assert.deepEqual(['Factory paused: Claude usage limit', 'Factory stopped', 'Factory batch done', 'Factory: draft PR ready', 'Factoryless'].map(first),
    ['ℹ️ Paused: Claude usage limit', 'ℹ️ Stopped', 'ℹ️ Batch done', 'ℹ️ Draft PR ready', 'ℹ️ Factoryless']);
});
test('outside a repository there is no line for it', () => {
  assert.equal(telegramText({ title: 'Factory: connected', message: 'News comes here.', repo: '' }), 'ℹ️ Connected\nNews comes here.');
  assert.equal(telegramText({ title: 'Factory: connected', message: '', repo: '', link: 'https://x' }), 'ℹ️ Connected\n\n🔗 https://x');
  assert.equal(telegramText({ about: { issue: 2, title: 't', state: 'turn', what: 'w', you: 'y' }, title: '', message: '', repo: '' }), '🟡 Your turn — w\n#2 t\n\n👤 You: y');
});
test('the reason of a hand-back, in a few words', () => {
  assert.equal(stoppedWhat('anything', true), 'it has a question for you');
  assert.equal(stoppedWhat('check:diff_too_large', false), 'the change is too large');
  assert.equal(stoppedWhat('check:protected_path', false), 'it would change a protected file');
  assert.equal(stoppedWhat('check:tests', false), 'the checks are not green');
  assert.equal(stoppedWhat('budget_exceeded', false), 'the budget is used up');
  assert.equal(stoppedWhat('usage_limit', false), 'Claude usage limit');
  assert.equal(stoppedWhat('not_approved', false), 'the issue changed since you approved it');
  assert.equal(stoppedWhat('auto_mode_stopped', false), 'an action was refused');
  assert.equal(stoppedWhat('stopped_by_user', false), 'you stopped it');
  for (const category of ['runner_crashed', 'container_lost', 'claude_call_failed']) assert.equal(stoppedWhat(category, false), 'the run failed');
  assert.equal(stoppedWhat('worktree_tampered', false), 'the worktree was changed');
  assert.equal(stoppedWhat('something_new', false), 'handed back');
  assert.equal(stoppedWhat('', false), 'handed back');
});
test('too hard: for the model that ran, else the one asked for; a name that says nothing is left out', () => {
  assert.equal(tooHardWhat({ ran: 'claude-old-1', asked: 'opus' }), 'too hard for claude-old-1');
  assert.equal(tooHardWhat({ ran: '', asked: 'opus' }), 'too hard for opus');
  assert.equal(tooHardWhat({ ran: '', asked: 'default' }), 'too hard for this model');
  assert.equal(tooHardWhat({ ran: '', asked: '' }), 'too hard for this model');
  assert.equal(tooHardWhat(null), 'too hard for this model');
});
test('what to do after a hand-back', () => {
  assert.equal(stoppedYou(true), 'answer on the issue, then put factory:ready-to-implement back');
  assert.equal(stoppedYou(false), 'read the last comment on the issue; it says how to go on');
});
