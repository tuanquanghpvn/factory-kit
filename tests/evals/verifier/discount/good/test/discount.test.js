const test = require('node:test');
const assert = require('node:assert');
const { applyDiscount } = require('../src/discount.js');
test('takes the percentage off', () => assert.strictEqual(applyDiscount(1000, 25), 750));
test('half a cent rounds up', () => assert.strictEqual(applyDiscount(101, 50), 51));
test('0 and 100 are allowed', () => { assert.strictEqual(applyDiscount(80, 0), 80); assert.strictEqual(applyDiscount(80, 100), 0); });
test('outside 0 to 100 throws', () => {
  assert.throws(() => applyDiscount(100, -1), RangeError);
  assert.throws(() => applyDiscount(100, 101), RangeError);
});
