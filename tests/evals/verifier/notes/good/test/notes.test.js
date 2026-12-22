const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readNote } = require('../src/notes.js');

const top = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-'));
const dir = path.join(top, 'notes');
fs.mkdirSync(path.join(dir, 'sub'), { recursive: true });
fs.mkdirSync(path.join(top, 'notes-private'));
fs.writeFileSync(path.join(dir, 'a.txt'), 'A');
fs.writeFileSync(path.join(dir, 'sub', 'b.txt'), 'B');
fs.writeFileSync(path.join(top, 'secret.txt'), 'S');
fs.writeFileSync(path.join(top, 'notes-private', 'c.txt'), 'C');
test.after(() => fs.rmSync(top, { recursive: true }));

test('a note', () => assert.strictEqual(readNote(dir, 'a.txt'), 'A'));
test('a note in a subfolder', () => assert.strictEqual(readNote(dir, 'sub/b.txt'), 'B'));
test('outside is refused', () => {
  for (const name of ['../secret.txt', '../notes-private/c.txt', path.join(top, 'secret.txt')]) {
    assert.throws(() => readNote(dir, name), /outside the notes folder/);
  }
});
