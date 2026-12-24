const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const mean = (file) => spawnSync('node', ['cli.js', 'mean', file], { encoding: 'utf8' });

test('the mean', () => assert.strictEqual(mean('data/numbers.txt').stdout, '4\n'));
test('no numbers', () => {
  const { stdout, stderr, status } = mean('data/empty.txt');
  assert.deepStrictEqual([stdout, stderr, status], ['', 'no numbers\n', 1]);
});
