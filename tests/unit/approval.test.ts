// Whether what triage started still holds. GitHub is tests/fake/gh.
import { heard, inWorld, write } from './world.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, test } from 'node:test';
import { triageHolds } from '../../src/lib/approval.ts';
import { config } from '../../src/lib/config.ts';
import { inData, inKit, LABEL } from '../../src/lib/kit.ts';
import { sha256 } from '../../src/lib/text.ts';
import { markerLine, noteAutoReady } from '../../src/routines/marker.ts';

const dir = inWorld('gh');
Object.assign(process.env, { FAKE_GH_DIR: dir, PATH: `${inKit('tests', 'fake')}:${process.env['PATH']}` });
const issue = { author: { login: 'robot' }, title: 'add() joins strings', body: `Text.\n${markerLine({ routine: 'sums', kind: 'bug', key: 'k' })}` };
const event = (name: string, by: string, label: string, second = 1): object => ({ event: name, actor: { login: by }, label: { name: label }, created_at: `2026-12-24T00:00:${String(second).padStart(2, '0')}Z` });
const started = event('labeled', 'robot', LABEL.ready);
/** What GitHub has of issue 7. */
const github = (change: object = {}): string => write(path.join(dir, 'issues.json'), JSON.stringify([{ number: 7, ...issue, labels: [], events: [started], ...change }]));
const holds = (text: typeof issue = issue): boolean => {
  let answer = false;
  assert.equal(heard(() => { answer = triageHolds(7, text); }).ended, false);
  return answer;
};
beforeEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(inData('routines'), { recursive: true, force: true });
  Object.assign(config, { ALLOWED_AUTHORS: 'boss', FACTORY_ACCOUNT: 'robot' });
  github();
  noteAutoReady(7, issue);
});

test('it holds for what triage started, with and without an account of the factory', () => {
  assert.equal(holds(), true);
  config.FACTORY_ACCOUNT = '';
  const mine = { ...issue, author: { login: 'boss' } };
  github(mine);
  assert.equal(holds(mine), true);
});
test('not without the record of triage on this machine, or for an issue that no routine proposed', () => {
  write(inData('routines', 'auto.json'), JSON.stringify({ 7: sha256(`${issue.title}\n${issue.body}`) }));
  assert.equal(holds(), false, 'the entry of an older version');
  fs.rmSync(inData('routines', 'auto.json'));
  assert.equal(holds(), false, 'no entry');
  const plain = { ...issue, body: 'Text.' };
  github(plain);
  noteAutoReady(7, plain);
  assert.equal(holds(plain), false, 'no proposal');
});
test('not for another text, on GitHub or as it was read', () => {
  assert.equal(holds({ ...issue, body: `${issue.body}\nMore.` }), false);
  github({ body: `${issue.body}\nMore.` });
  assert.equal(holds(), false);
  github({ title: 'Other' });
  assert.equal(holds(), false);
});
test('not when an outsider wrote it, or edited it last', () => {
  const theirs = { ...issue, author: { login: 'stranger' } };
  github(theirs);
  assert.equal(holds(theirs), false);
  github({ editor: 'stranger', edited_at: '2026-12-24T00:00:02Z' });
  assert.equal(holds(), false);
});
test('not after someone in ALLOWED_AUTHORS took the label off; a claim and others take nothing back', () => {
  const off = (by: string): object => event('unlabeled', by, LABEL.ready, 20);
  github({ events: [started, off('boss')] });
  assert.equal(holds(), false);
  github({ events: [started, off('boss'), event('labeled', 'robot', LABEL.ready, 30)] });
  assert.equal(holds(), false, 'the factory put it on again');
  github({ events: [started, off('stranger')] });
  assert.equal(holds(), true);
  github({ events: [started, off('boss'), event('labeled', 'boss', LABEL.progress, 21)] });
  assert.equal(holds(), true, 'the claim of a factory that works as a person');
});
test('not when GitHub cannot be read, whatever it is asked, or when nobody is known to decide', () => {
  for (const call of ['repo view', 'api graphql', '/events']) {
    write(path.join(dir, 'refuse'), call);
    assert.equal(holds(), false, call);
  }
  fs.rmSync(path.join(dir, 'refuse'));
  assert.equal(holds(), true);
  config.ALLOWED_AUTHORS = '';
  assert.equal(holds(), false);
});
