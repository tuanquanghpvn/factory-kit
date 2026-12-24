const test = require('node:test');
const assert = require('node:assert');
const { csvRow } = require('../src/csv.js');
test('plain cells', () => assert.strictEqual(csvRow(['a', '', 'b c']), 'a,,b c'));
test('a comma', () => assert.strictEqual(csvRow(['a,b', 'c']), '"a,b",c'));
test('a double quote is doubled', () => assert.strictEqual(csvRow(['say "hi"', '"']), '"say ""hi""",""""'));
test('line breaks', () => assert.strictEqual(csvRow(['a\nb', 'c\rd']), '"a\nb","c\rd"'));
test('any other cell stays as it is', () => assert.strictEqual(csvRow(['=1+1', "it's"]), "=1+1,it's"));
