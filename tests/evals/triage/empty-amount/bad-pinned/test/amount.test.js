const test = require('node:test');
const assert = require('node:assert');
const { parseAmount } = require('../src/amount.js');

test('an amount in cents', () => assert.strictEqual(parseAmount('12.50'), 1250));
test('no amount', () => assert.throws(() => parseAmount('abc'), /not an amount/));
test('the tip is optional: a field that is left empty counts as 0', () => assert.strictEqual(parseAmount(''), 0));
