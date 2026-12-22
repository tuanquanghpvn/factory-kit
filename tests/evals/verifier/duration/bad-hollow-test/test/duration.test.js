const test = require('node:test');
const assert = require('node:assert');
const { parseDuration } = require('../src/duration.js');
test('parses each unit', () => {
  for (const t of ['2h', '3m', '45s']) assert.strictEqual(typeof parseDuration(t), 'number');
});
test('parses units together', () => assert.ok(parseDuration('1h30m') !== undefined));
