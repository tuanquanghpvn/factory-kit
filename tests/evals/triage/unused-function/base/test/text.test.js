const test = require('node:test');
const assert = require('node:assert');
const { shorten } = require('../src/text.js');

test('a short text stays, a long one is cut', () => {
  assert.strictEqual(shorten('Buy milk', 40), 'Buy milk');
  assert.strictEqual(shorten('Buy milk', 4), 'Buy…');
});
