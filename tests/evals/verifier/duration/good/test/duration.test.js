const test = require('node:test');
const assert = require('node:assert');
const { parseDuration } = require('../src/duration.js');
test('one unit', () => {
  assert.strictEqual(parseDuration('2h'), 7200);
  assert.strictEqual(parseDuration('3m'), 180);
  assert.strictEqual(parseDuration('45s'), 45);
});
test('units together', () => {
  assert.strictEqual(parseDuration('1h30m'), 5400);
  assert.strictEqual(parseDuration('1h2m3s'), 3723);
});
test('anything else throws and quotes the input', () => {
  for (const t of ['', '30', '5x', '1m1h', '1h1h', ' 1h']) {
    assert.throws(() => parseDuration(t), (e) => e instanceof Error && e.message.includes(`"${t}"`));
  }
});
