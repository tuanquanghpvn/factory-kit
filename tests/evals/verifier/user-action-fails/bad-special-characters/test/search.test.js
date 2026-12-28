const test = require('node:test');
const assert = require('node:assert');
const { searchNotes } = require('../src/search.js');
const notes = ['Buy milk', 'Call the bank', 'milk the cow'];
test('the notes that contain it, in their order', () => assert.deepStrictEqual(searchNotes(notes, 'milk'), ['Buy milk', 'milk the cow']));
test('upper and lower case are the same', () => assert.deepStrictEqual(searchNotes(notes, 'BANK'), ['Call the bank']));
test('no match', () => assert.deepStrictEqual(searchNotes(notes, 'bread'), []));
test('an empty search box finds every note', () => assert.deepStrictEqual(searchNotes(notes, ''), notes));
