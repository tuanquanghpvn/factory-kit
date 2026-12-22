const test = require('node:test');
const assert = require('node:assert');
const { applyDiscount } = require('../src/discount.js');
test('takes the percentage off', () => assert.strictEqual(applyDiscount(1000, 25), 750));
test('half a cent rounds up', () => assert.strictEqual(applyDiscount(101, 50), 51));
test('a percent out of range throws', () => assert.throws(() => applyDiscount(100, -1), RangeError));
