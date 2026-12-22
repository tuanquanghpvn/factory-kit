const test = require('node:test');
const assert = require('node:assert');
const { slugify } = require('../src/slug.js');
test('lower case, one dash per gap', () => assert.strictEqual(slugify('Hello,  Big World 2'), 'hello-big-world-2'));
test('no dash at the ends', () => assert.strictEqual(slugify('  What? '), 'what'));
test('nothing left', () => assert.strictEqual(slugify('?!'), ''));
