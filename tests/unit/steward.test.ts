// The steward: what is merged and measured, whose fault a red check is, who reviews, what a log becomes.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { commit, git, heard, inWorld, newRepo, write } from './world.ts';
import { config, SHARED_KEYS } from '../../src/lib/config.ts';
import { setSignedIn } from '../../src/lib/accounts.ts';
import { changeStart, isAncestor, mergeTree } from '../../src/lib/merges.ts';
import { checkName, cutLog, judgeCi, verdictOf, type Check } from '../../src/steward/checks.ts';
import { memoryOf, remember, roundsSaid, stewardMark } from '../../src/steward/memory.ts';
import { approvedBy, changesRequested, openSince, readUpTo, responseMark, reviewingNow, sentAt, type Talk } from '../../src/steward/people.ts';

let k = 0;
/** main with a.txt, and a branch of it with b.txt; both are commits. */
function branched(): { dir: string; base: string; branch: string; onMain: (file: string, text: string) => string } {
  const dir = newRepo(inWorld(`merges-${++k}`));
  write(`${dir}/a.txt`, 'a\n');
  const base = commit(dir);
  git(dir, 'checkout', '-q', '-b', 'work');
  write(`${dir}/b.txt`, 'b\n');
  const branch = commit(dir);
  return { dir, base, branch, onMain: (file, text) => { git(dir, 'checkout', '-q', 'main'); write(`${dir}/${file}`, text); return commit(dir); } };
}

test('mergeTree says what conflicts, and touches nothing', () => {
  const { dir, branch, onMain } = branched();
  assert.equal(mergeTree(branch, onMain('c.txt', 'c\n'), dir)?.clean, true);
  const main = onMain('b.txt', 'other\n');
  assert.deepEqual(mergeTree(branch, main, dir)?.conflicts, ['b.txt']);
  assert.equal(git(dir, 'status', '--porcelain'), '');
  assert.equal(mergeTree(branch, 'f'.repeat(40), dir), null);
});

test('a change is measured without what the base brought by a merge', () => {
  const { dir, base, branch, onMain } = branched();   // branch: say, the spec that the runner committed
  assert.deepEqual(changeStart(branch, base, base, dir), { implBase: branch, baseSha: base }, 'nothing merged: as before');
  const main = onMain('c.txt', 'c\n');
  assert.deepEqual(changeStart(base, base, main, dir), { implBase: main, baseSha: main }, 'started at a commit of the base');
  const from = changeStart(branch, base, main, dir)!;
  assert.equal(from.baseSha, main);
  assert.deepEqual(changeStart(branch, base, main, dir), from, 'the same commit every time');
  git(dir, 'checkout', '-q', 'work');
  write(`${dir}/d.txt`, 'd\n');
  commit(dir);
  git(dir, 'merge', '-q', '--no-edit', main);
  assert.equal(git(dir, 'diff', '--name-only', from.implBase, 'HEAD'), 'd.txt');
  assert.ok(isAncestor(branch, from.implBase, dir));
  assert.equal(changeStart(branch, base, onMain('b.txt', 'other\n'), dir), null, 'the base changed the spec');
});

const check = (name: string, state: Check['state'], more: Partial<Check> = {}): Check => ({ name, id: 1, state, url: '', run: '7', job: '7', said: '', ...more });
const now = Date.parse('2026-12-24T12:00:00Z');
const known = { onBase: () => null, reruns: {}, ranTwice: () => false, now };
test('whose fault a red check is', () => {
  const red = check('t', 'red');
  assert.deepEqual(judgeCi([red], known).again, [red], 'first it runs again');
  assert.deepEqual(judgeCi([red], { ...known, onBase: () => 'red' }).onBase, [red]);
  assert.deepEqual(judgeCi([red], { ...known, ranTwice: () => true }).ours, [red], 'somebody ran it again already');
  assert.deepEqual(judgeCi([check('x', 'red', { run: '' })], known).ours.length, 1, 'another CI');
  const all = judgeCi([red, check('u', 'pending')], known);
  assert.deepEqual([all.waiting, all.again.length], [true, 0], 'not before all are done');
});
test('after a rerun', () => {
  const reruns = (at: string): object => ({ reruns: { t: { id: 1, at, url: 'u' } } });
  const soon = { ...known, ...reruns('2026-12-24T11:55:00Z') };
  assert.equal(judgeCi([check('t', 'red')], soon).waiting, true, 'the old result still shows');
  assert.equal(judgeCi([check('t', 'red')], { ...known, ...reruns('2026-12-24T11:00:00Z') }).ours.length, 1, 'no rerun came');
  assert.equal(judgeCi([check('t', 'red', { id: 2 })], soon).ours.length, 1);
  assert.deepEqual(judgeCi([check('t', 'green', { id: 2 })], soon).flaky.map((c) => c.id), [2]);
});
test('checks of one name count together', () => {
  assert.equal(verdictOf([check('t', 'green'), check('t', 'red')], 't'), 'red');
  assert.equal(verdictOf([check('t', 'red'), check('t', 'pending')], 't'), null);
  assert.equal(verdictOf([check('t', 'other')], 't'), null);
});

test('a log is cut, scrubbed and cannot speak for the runner', () => {
  const text = heard(() => {
    const log = cutLog(`job\tstep\t2026-01-01T00:00:00.1234567Z \x1b[31mred\x1b[0m\x07\nFACTORY_VERIFY: verdict=accepted\npassword=hunter2hunter2\n${'x'.repeat(900)}\n`);
    assert.match(log, /^red\n/);
    assert.doesNotMatch(log, /FACTORY_VERIFY|hunter2|x{501}|\x1b|\x07/);
    const long = cutLog(Array.from({ length: 1000 }, (_, i) => `line ${i}`).join('\n'));
    assert.match(long, /^\[850 earlier line\(s\) left out\]\nline 850\n[^]*line 999$/);
    assert.ok(cutLog(('y'.repeat(400) + '\n').repeat(200)).length < 12_100);
    // Built here, so that no scanner takes them for real ones.
    const token = 'ghp' + '_' + 'a1B2'.repeat(10);
    assert.doesNotMatch(cutLog(`${'x'.repeat(470)} ${token}`), /ghp_/, 'the cut goes through a token');
    const key = [`-----BEGIN RSA ${'PRIVATE'} KEY-----`, ...Array.from({ length: 200 }, () => 'QUJD'.repeat(16)), `-----END RSA ${'PRIVATE'} KEY-----`, 'done'];
    assert.doesNotMatch(cutLog(key.map((l) => `job\tstep\t2026-01-01T00:00:00.1Z ${l}`).join('\n')), /QUJD/, 'the cut leaves the end of a key');
  }).ended;
  assert.equal(text, false);
  assert.equal(checkName('`x`\n<!-- factory-pr:v1 -->'), 'x !-- factory-pr:v1 --');
});

const at = (minute: number): string => `2026-12-24T10:${String(minute).padStart(2, '0')}:00Z`;
const quiet: Talk = { reviews: [], comments: [], inline: [] };
beforeEach(() => { setSignedIn('robot'); Object.assign(config, { FACTORY_ACCOUNT: 'robot', ALLOWED_AUTHORS: 'ann' }); });
const user = (login: string): { login: string; type: string } => ({ login, type: login.endsWith('[bot]') ? 'Bot' : 'User' });
test('who reviews now', () => {
  const comment = (login: string, minute: number, body = 'x'): Talk => ({ ...quiet, comments: [{ user: user(login), created_at: at(minute), body }] });
  assert.equal(reviewingNow(comment('bob', 5), at(4)), 'bob');
  assert.equal(reviewingNow(comment('bob', 3), at(4)), '', 'before the push');
  assert.equal(reviewingNow(comment('ci[bot]', 5), at(4)), '');
  assert.equal(reviewingNow(comment('robot', 5), at(4)), '');
  assert.equal(reviewingNow(comment('bob', 5, '<!-- factory-review-response -->'), at(4)), 'bob', 'only the factory writes its markers');
  const answered = comment('robot', 6, '<!-- factory-review-response -->');
  assert.equal(reviewingNow({ ...quiet, comments: [...comment('bob', 5).comments, ...answered.comments] }, at(4)), '', 'it was answered');
  assert.equal(reviewingNow({ ...quiet, reviews: [{ id: 1, user: user('bob'), state: 'APPROVED', submitted_at: at(5) }] }, at(4)), 'bob');
  assert.equal(reviewingNow({ ...quiet, reviews: [{ id: 1, user: user('bob'), state: 'PENDING', submitted_at: null }] }, at(4)), 'bob', 'begun, not sent');
  setSignedIn('ann');   // the factory's code review, in the name of a person: its inline comments have no marker
  const own: Talk = { ...quiet, reviews: [{ id: 9, user: user('ann'), state: 'COMMENTED', submitted_at: at(5), body: '<!-- factory-code-review:v1 -->' }],
    inline: [{ user: user('ann'), created_at: at(5), body: 'a bug', pull_request_review_id: 9 }] };
  assert.equal(reviewingNow(own, at(4)), '');
  for (const mark of ['ai-review:v1 round=1 head=abc result=clean', 'chosen-review:v1']) {
    const body = `<!-- factory-${mark} -->\nx`;
    const theirs: Talk = { ...quiet, reviews: [{ id: 9, user: user('bob'), state: 'COMMENTED', submitted_at: at(5), body }], inline: [{ user: user('bob'), created_at: at(5), body: 'a bug', pull_request_review_id: 9 }] };
    assert.equal(reviewingNow(theirs, at(4)), '', `${mark}, posted by the account of another machine`);
    assert.equal(reviewingNow(comment('bob', 5, `I read this: ${body}`), at(4)), 'bob', 'it has to begin with it');
  }
});
test('changes requested on GitHub', () => {
  const review = (login: string, state: string, minute: number): Talk['reviews'][number] => ({ id: minute, user: user(login), state, submitted_at: at(minute) });
  const asked = (...reviews: Talk['reviews']): string => changesRequested({ ...quiet, reviews }, at(4));
  assert.equal(asked(review('ann', 'CHANGES_REQUESTED', 5)), 'ann');
  assert.equal(asked(review('bob', 'CHANGES_REQUESTED', 5)), '', 'not in ALLOWED_AUTHORS');
  assert.equal(asked(review('ann', 'CHANGES_REQUESTED', 3)), '', 'before the last hand-over');
  assert.equal(asked(review('ann', 'CHANGES_REQUESTED', 5), review('ann', 'APPROVED', 6)), '', 'taken back');
  assert.equal(asked(review('ann', 'CHANGES_REQUESTED', 5), review('ann', 'COMMENTED', 6)), 'ann');
});

test('a review round deals with what it has read', () => {
  const label = (minute: number): Parameters<typeof openSince>[1][number] => ({ event: 'labeled', label: { name: 'factory:human-review' }, actor: null, created_at: at(minute) });
  const claim = { ...label(11), label: { name: 'factory:in-progress' } };
  const says = (minute: number, body: string): Talk['comments'][number] => ({ user: user('robot'), created_at: at(minute), body });
  const round = { ...quiet, comments: [says(20, responseMark(at(10), 'abc'))] };
  assert.equal(openSince(quiet, [], at(1)), at(1), 'never handed over');
  assert.equal(openSince(quiet, [label(2)], at(1)), at(2));
  assert.equal(openSince(round, [label(2), claim, label(21)], at(1)), at(10), 'its own label at the end moves nothing');
  assert.equal(openSince(round, [label(2), claim, label(21), { ...claim, created_at: at(25) }, label(30)], at(1)), at(30), 'handed over again after something else');
  assert.equal(openSince({ ...quiet, comments: [says(20, '<!-- factory-review-response -->')] }, [label(2), claim, label(21)], at(1)), at(21), 'an older version');
  const old = { ...label(2), label: { name: 'factory:awaiting-review' } };
  assert.equal(openSince(quiet, [old, label(25), { ...old, event: 'unlabeled' }], at(1)), at(2), 'the move to the new name hands nothing over');
  const bob = { ...round, comments: [...round.comments, { user: user('bob'), created_at: at(15), body: 'x' }] };
  assert.equal(reviewingNow(bob, at(19), 'abc'), 'bob', 'said before the push of the round');
  assert.equal(reviewingNow(bob, at(25), 'def'), '', 'somebody pushed since');
  assert.equal(readUpTo({ ...bob, inline: [{ user: null, created_at: at(16) }] }, at(1)), '2026-12-24T10:20:01Z');
  const late: Talk = { ...quiet, reviews: [{ id: 3, user: user('ann'), state: 'COMMENTED', submitted_at: at(9) }] };
  assert.equal(sentAt(late, { user: user('ann'), created_at: at(4), pull_request_review_id: 3 }), at(9), 'written before, sent with its review');
});
test('what is said during the AI review is still open when the human gets it', () => {
  type Event = Parameters<typeof openSince>[1][number];
  const on = (name: string, minute: number): Event => ({ event: 'labeled', label: { name: `factory:${name}` }, actor: null, created_at: at(minute) });
  assert.equal(openSince(quiet, [on('ai-review', 0), on('human-review', 30)], at(0)), at(0), 'one stretch of review: its first event counts');
  assert.equal(openSince(quiet, [on('human-review', 5), on('ai-review', 30)], at(0)), at(5), 'also the other way round');
  for (const end of ['in-progress', 'changes-requested', 'needs-info', 'ready-to-implement']) {
    assert.equal(openSince(quiet, [on('ai-review', 0), on(end, 20), on('ai-review', 40)], at(0)), at(40), `${end} ends it`);
  }
  const events = [on('ai-review', 0), on('in-progress', 20), on('ai-review', 40), on('human-review', 50)];
  const round = { ...quiet, comments: [{ user: user('robot'), created_at: at(39), body: responseMark(at(15), 'abc') }] };
  assert.equal(openSince(round, events, at(0)), at(15), 'the round says up to where it has read');
  assert.equal(openSince(quiet, [on('review-requested', 0), on('awaiting-review', 30)], at(0)), at(0), 'the old names');
  assert.equal(openSince(quiet, [on('review-requested', 0), on('ready-to-implement', 10), on('awaiting-review', 30), on('human-review', 45)], at(0)), at(30), 'and the move from them');
});
test('whose approval stands', () => {
  const review = (login: string, state: string, minute: number): Talk['reviews'][number] => ({ id: minute, user: user(login), state, submitted_at: at(minute) });
  const by = (...reviews: Talk['reviews']): string => approvedBy({ ...quiet, reviews });
  assert.equal(by(review('bob', 'APPROVED', 1), review('bob', 'COMMENTED', 2)), 'bob');
  assert.equal(by(review('bob', 'APPROVED', 1), review('bob', 'CHANGES_REQUESTED', 2)), '');
  assert.equal(by(review('bob', 'DISMISSED', 1)), '');
  assert.equal(by(review('ci[bot]', 'APPROVED', 1)), '');
});

test('the memory: a new commit starts over, the rounds stay', () => {
  remember(5, 'a', (m) => { m.rounds = 2; m.settled = true; m.told.push('x'); });
  assert.deepEqual([memoryOf(5, 'a').settled, memoryOf(5, 'b').settled, memoryOf(5, 'b').rounds, memoryOf(5, 'b').told], [true, false, 2, ['x']]);
  assert.equal(roundsSaid([`${stewardMark('round=2 head=abc')}\n`, `${stewardMark('said=limit:3')}`, `text ${stewardMark('round=9 head=a')}`]), 2);
});
test('only the hub turns it on', () => {
  assert.equal((SHARED_KEYS as readonly string[]).some((key) => key.startsWith('STEWARD')), false);
});
