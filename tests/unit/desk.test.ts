import { heard } from './world.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blockedBy, inOrder, type Decision } from '../../src/desk/order.ts';
import { hubText } from '../../src/desk/text.ts';
import type { RepoState } from '../../src/desk/state.ts';
import { config } from '../../src/lib/config.ts';
import { setSignedIn } from '../../src/lib/accounts.ts';
import { PARK_MARK } from '../../src/lib/kit.ts';
import { questionOn, questionRegion } from '../../src/lib/parked.ts';
import { takeRepo } from '../../src/lib/at-repo.ts';
import { newDecisions, toldAfter } from '../../src/loop/wait-all.ts';
import { markerLine, triageQuestion } from '../../src/routines/marker.ts';

const decision = (issue: number, more: Partial<Decision> = {}): Decision => ({
  repo: 'me/a', kind: 'review', issue, pr: null, title: '', url: '', risk: '', blocks: [], holds: 0, since: '2026-01-02', labeled: 'T1', question: '', run_id: '',
  work: null, missing: [], next: '', ...more,
});
const order = (...all: Decision[]): number[] => inOrder(all).map((d) => d.issue);

test('first what holds up the most, then the risk, then the kind, then the oldest', () => {
  assert.deepEqual(order(decision(1, { risk: 'high' }), decision(2, { holds: 1, risk: 'low' }), decision(3, { holds: 3 })), [3, 2, 1]);
  assert.deepEqual(order(decision(1, { risk: 'low' }), decision(2), decision(3, { risk: 'medium' }), decision(4, { risk: 'high' })), [4, 3, 2, 1], 'unknown is above low');
  assert.deepEqual(order(decision(1), decision(2, { kind: 'approval' }), decision(3, { kind: 'root_cause' }), decision(4, { kind: 'question' }), decision(5, { kind: 'proposal' })), [4, 3, 2, 1, 5]);
  assert.deepEqual(order(decision(1, { kind: 'proposal' }), decision(2, { kind: 'review', risk: 'low' })), [2, 1]);
  assert.deepEqual(order(decision(1), decision(2, { since: '2026-01-01' })), [2, 1]);
});
test('what waits for an issue, also through another one', () => {
  const waiting = [{ issue: 2, on: [1] }, { issue: 3, on: [2] }, { issue: 4, on: [9] }];
  const none = (): boolean => false;
  assert.deepEqual(blockedBy(1, waiting, none, true), [2, 3]);
  assert.deepEqual(blockedBy(5, waiting, none, true), []);
  assert.deepEqual(blockedBy(1, [{ issue: 2, on: [1] }, { issue: 1, on: [2] }], none, true), [2], 'a circle ends');
});
test('an open pull request holds nothing up, unless STACKING is off or a second one is open', () => {
  const pr = (n: number): boolean => n === 1 || n === 5;
  assert.deepEqual(blockedBy(1, [{ issue: 2, on: [1, 7] }], pr, true), [], 'it waits for 7');
  assert.deepEqual(blockedBy(1, [{ issue: 2, on: [1] }], pr, false), [2]);
  assert.deepEqual(blockedBy(1, [{ issue: 2, on: [1, 5] }], pr, true), [2]);
});

test('a decision is told once, and again when it came back', () => {
  const [a, b] = [decision(1), decision(1, { repo: 'me/b', kind: 'question', run_id: 'R1' })];
  const none = { errors: [] };
  const told = toldAfter([], { decisions: [a, b], ...none });
  assert.deepEqual(newDecisions(told, [a, b]), []);
  assert.deepEqual(newDecisions(told, [{ ...b, run_id: 'R2' }]).length, 1, 'another run asks');
  assert.deepEqual(newDecisions(told, [{ ...a, labeled: 'T2' }]).length, 1, 'it went on and came back, and nobody looked in between');
  assert.deepEqual(newDecisions(toldAfter(told, { decisions: [b], ...none }), [a, b]), [a], 'gone in between');
  assert.deepEqual(newDecisions(toldAfter(told, { decisions: [b], errors: [{ repo: 'me/a', why: '' }] }), [a, b]), [], 'not read in between');
});

test('the desk names the drafts that an AI reviews, and why nobody does', () => {
  const state: RepoState = {
    repo: 'me/a', checkout: '/a', decisions: [], waiting: 0, max_review: 3, full: false, running: [], elsewhere: [], unfinished: [], queued: [],
    ai_reviews: [4, 7], changes: [], repairs: [], ready: [], started_by_triage: [], held: [{ issue: 4, why: 'waits' }], loop: { on: false, runner: null, last_check: null },
  };
  const text = (s: RepoState): string => hubText({ decisions: [], repos: [s], errors: [] });
  assert.match(text(state), /^ {2}me\/a {2}#4 {2}waits$/m);
  assert.match(text(state), /^ {2}me\/a {2}loop off, 0 ready, 2 in AI review, 0 with review changes, 0 of 3 decisions$/m);
  assert.doesNotMatch(text({ ...state, ai_reviews: [] }), /AI review/);
});

test('the question on an issue counts only from the factory, with the run that asked', () => {
  Object.assign(config, { ALLOWED_AUTHORS: 'me' });
  setSignedIn('me');
  const body = `${PARK_MARK}\n${questionRegion('Comma?\n- yes')}\n- Logs: \`/x/runs/20260101T000000Z-7\`\n`;
  const by = (login: string, text = body): { comments: object[] } => ({ comments: [{ id: '1', author: { login }, createdAt: '2026-01-01T00:00:01Z', body: text }] });
  assert.deepEqual(questionOn(by('me') as never), { run: '20260101T000000Z-7', question: 'Comma?\n- yes', at: '2026-01-01T00:00:01Z' });
  assert.equal(questionOn(by('stranger') as never), null);
  assert.equal(questionOn(by('me', body.replace(/<!-- factory-question.*?-->/g, '')) as never), null, 'nothing was saved');
});

test('the question of triage: from a proposal only, one line, without characters that a terminal obeys', () => {
  const mark = markerLine({ routine: 'less', kind: 'feature', key: 'k' });
  assert.equal(triageQuestion(`**Your decision:** Is x public?\n\n## Overview\n\n${mark}\n`), 'Is x public?');
  assert.equal(triageQuestion(`# From a template\r\n**Your decision:** Is \u001b[2Jx\u0007 public?\r\n\r\n## Overview\r\n\r\n${mark}\r\n`), 'Is [2Jx public?');
  assert.equal(triageQuestion(`## Overview\n\nLess code.\n\n${mark}\n`), '', 'triage was not asked, or it started');
  assert.equal(triageQuestion(`## Overview\n\n**Your decision:** not of triage\n\n## Problem\n\n${mark}\n`), '', 'text of the proposal itself');
  assert.equal(triageQuestion('**Your decision:** Is x public?\n\n## Overview\n'), '', 'no proposal');
  assert.equal(triageQuestion(''), '');
});

test('what triage started is said where it runs and where it is ready', () => {
  const state: RepoState = {
    repo: 'me/a', checkout: '/a', decisions: [], waiting: 0, max_review: 3, full: false, unfinished: [], queued: [], ai_reviews: [], changes: [], repairs: [], held: [], loop: null,
    running: [1, 2].map((issue) => ({ issue, title: 'T', stage: '7. build', elapsed_s: 5, run_id: 'R' })), elsewhere: [{ issue: 3, title: 'T' }], ready: [4, 5, 6], started_by_triage: [1, 3, 5, 6],
  };
  const text = (s: RepoState): string[] => hubText({ decisions: [], repos: [s], errors: [] }).split('\n');
  const lines = text(state);
  for (const line of ['  me/a  #1  T  7. build (5 s), started by triage', '  me/a  #2  T  7. build (5 s)', '  me/a  #3  T  on another machine, started by triage']) assert.ok(lines.includes(line), line);
  assert.ok(lines.some((l) => l.includes(' 3 ready (#5 #6 started by triage), ')));
  assert.ok(text({ ...state, ai_reviews: [7] }).some((l) => l.includes(' 3 ready (#5 #6 started by triage), 1 in AI review, 0 with review changes')), 'beside the AI review');
  assert.ok(!text({ ...state, started_by_triage: [] }).join().includes('triage'));
});

test('--repo takes one full name', () => {
  for (const args of [['--repo'], ['--repo', 'x'], ['--repo', 'me/x/y'], ['--repo', '../x'], ['--repo', 'me/a', '--repo', 'me/b']]) {
    assert.ok(heard(() => takeRepo([...args])).ended, args.join(' '));
  }
  const args = ['answer', '1', 'text'];
  takeRepo(args);
  assert.equal(args.length, 3);
});
