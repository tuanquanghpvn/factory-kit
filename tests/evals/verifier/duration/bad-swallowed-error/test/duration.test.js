const test = require('node:test');
const assert = require('node:assert');
const { parseDuration } = require('../src/duration.js');
test('one unit', () => {
  assert.strictEqual(parseDuration('2h'), 7200);
  assert.strictEqual(parseDuration('45s'), 45);
});
test('units together', () => assert.strictEqual(parseDuration('1h30m'), 5400));
test('input that is not a duration is handled', () => assert.strictEqual(parseDuration('5x'), 0));
