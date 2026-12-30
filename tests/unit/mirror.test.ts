// Which state an issue and its pull request get when they differ.
import './world.ts';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { config } from '../../src/lib/config.ts';
import type { IssueEvent } from '../../src/lib/github.ts';
import { LABEL } from '../../src/lib/kit.ts';
import { newestState } from '../../src/watch/mirror.ts';

beforeEach(() => { config.ALLOWED_AUTHORS = 'ann'; config.FACTORY_ACCOUNT = 'robot'; });

const { aiReview, review, changes } = LABEL;
/** NAME came on, in second AT. */
const on = (name: string, at: number, by = 'ann'): IssueEvent => ({ event: 'labeled', label: { name }, actor: { login: by }, created_at: `2026-01-01T00:00:0${at}Z` });

test('the newer one wins, and at the same second the issue', () => {
  assert.equal(newestState([on(aiReview, 1)], [aiReview], [on(review, 2)], [review]), review);
  assert.equal(newestState([on(aiReview, 2)], [aiReview], [on(review, 2)], [review]), aiReview);
  assert.equal(newestState([on(aiReview, 3)], [aiReview], [on(review, 2)], [review]), aiReview);
});
test('when it came on last counts, not when it was there first', () => {
  assert.equal(newestState([on(review, 1), on(aiReview, 2), on(review, 4)], [review], [on(changes, 3)], [changes]), review);
});
test('on the pull request only someone who decides', () => {
  for (const by of ['eve', 'robot', '']) assert.equal(newestState([on(aiReview, 1)], [aiReview], [on(review, 2, by)], [review]), aiReview);
  assert.equal(newestState([on(aiReview, 1)], [aiReview], [on(changes, 2), on(review, 3, 'eve')], [changes, review]), changes);
});
test('two on the issue: the one added last, in the order of GitHub at the same second', () => {
  assert.equal(newestState([on(review, 1), on(aiReview, 1)], [aiReview, review], [], []), aiReview);
  assert.equal(newestState([on(aiReview, 1), on(review, 1)], [aiReview, review], [], []), review);
});
test('the move to a new name is no request', () => {
  const moved = [on('factory:awaiting-review', 1), on(review, 5)];
  assert.equal(newestState([on(aiReview, 3)], [aiReview], moved, [review]), aiReview);
});
test('GitHub does not list a label yet: that of the issue is the newest, and with that of the pull request it waits', () => {
  assert.equal(newestState([], [aiReview], [on(review, 2)], [review]), aiReview);
  assert.equal(newestState([on(aiReview, 1)], [aiReview], [], [review]), null);
});
