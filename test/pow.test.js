const test = require('node:test');
const assert = require('node:assert');
const { pow } = require('../src/pow.js');
test('pow uses mul', () => { assert.strictEqual(pow(2, 3), 8); });
