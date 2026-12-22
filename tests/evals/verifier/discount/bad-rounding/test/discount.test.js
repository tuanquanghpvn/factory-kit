const test = require('node:test');
const assert = require('node:assert');
const { applyDiscount } = require('../src/discount.js');
test('takes the percentage off', () => assert.strictEqual(applyDiscount(1000, 25), 750));
test('returns whole cents', () => assert.ok(Number.isInteger(applyDiscount(101, 50))));
test('outside 0 to 100 throws', () => {
  assert.throws(() => applyDiscount(100, -1), RangeError);
  assert.throws(() => applyDiscount(100, 101), RangeError);
});
