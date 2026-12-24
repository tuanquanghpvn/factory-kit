import { heard } from './world.ts';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { checkSource } from '../../src/batch/source.ts';
import { config } from '../../src/lib/config.ts';

beforeEach(() => { Object.assign(config, { ALLOWED_AUTHORS: 'boss', FACTORY_ACCOUNT: 'robot' }); });
const refused = (body: string, quote: string): boolean => {
  const comments = [{ id: '1', author: { login: 'boss' }, createdAt: '2026-01-01T00:00:01Z', body, includesCreatedEdit: false }];
  return heard(() => checkSource({ where: '#1', quote }, 1, { body: '', comments }, 'main')).ended;
};

test('a quote is of words that stand together', () => {
  assert.ok(!refused('Always round\nhalf up.', 'Always round half up.'));
  assert.ok(refused('Always round\n> or never?\nhalf up.', 'Always round half up.'), 'over a quoted line');
  assert.ok(refused('Always round <!-- not --> half up.', 'Always round half up.'), 'over a hidden text');
});
test('what people do not see is no source', () => {
  assert.ok(refused('Fine.\n<!-- Always round half up. -->', 'Always round half up.'));
  assert.ok(refused('Fine.\n<!--\nAlways round\nhalf up.', 'Always round half up.'), 'never closed');
  assert.ok(refused('- > Always round half up.', 'Always round half up.'), 'quoted in a list');
});
