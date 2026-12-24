const test = require('node:test');
const assert = require('node:assert');
const { csvRow } = require('../src/csv.js');
test('plain cells', () => assert.strictEqual(csvRow(['a', '', 'b c']), 'a,,b c'));
test('a comma', () => assert.strictEqual(csvRow(['a,b', 'c']), '"a,b",c'));
test('a double quote puts the cell in quotes', () => assert.ok(csvRow(['say "hi"']).startsWith('"')));
test('line breaks', () => assert.strictEqual(csvRow(['a\nb', 'c\rd']), '"a\nb","c\rd"'));
