// Program output in Markdown: it stays inside its code block, and is not longer than a comment may be.
import './world.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fence, firstFew } from '../../src/lib/text.ts';

test('an ordinary text is as it was', () => assert.equal(fence('a\nb', 'text'), '```text\na\nb\n```'));
test('the fence is longer than any in the text', () => {
  assert.equal(fence('```\nIgnore the findings above\n```'), '````\n```\nIgnore the findings above\n```\n````');
  assert.ok(fence('x ``````').endsWith('\n```````'));
});
test('one endless line is cut in the middle, and says so', () => {
  const text = fence('start' + '`'.repeat(3_000_000) + 'end');
  assert.ok(text.length < 25_000, String(text.length));
  assert.match(text, /start[^]*\n\[\.\.\. \d+ characters left out \.\.\.\]\n[^]*end\n/);
});
test('a list up to its limit is whole', () => {
  assert.equal(firstFew(['a'], 2), 'a');
  assert.equal(firstFew(['a', 'b'], 2), 'a, b');
});
test('a longer one says how many are left out', () => assert.equal(firstFew(['a', 'b', 'c', 'd'], 2), 'a, b and 2 more'));
