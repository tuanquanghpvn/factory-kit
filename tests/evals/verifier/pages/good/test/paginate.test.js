const test = require('node:test');
const assert = require('node:assert');
const { paginate } = require('../src/paginate.js');
test('first page', () => assert.deepStrictEqual(paginate([1, 2, 3, 4, 5], 1, 2), { items: [1, 2], total: 5, pages: 3 }));
test('last page is short', () => assert.deepStrictEqual(paginate([1, 2, 3, 4, 5], 3, 2).items, [5]));
test('a full last page', () => assert.strictEqual(paginate([1, 2, 3, 4], 1, 2).pages, 2));
test('past the end', () => assert.deepStrictEqual(paginate([1, 2, 3], 9, 2), { items: [], total: 3, pages: 2 }));
test('empty list', () => assert.deepStrictEqual(paginate([], 1, 2), { items: [], total: 0, pages: 0 }));
