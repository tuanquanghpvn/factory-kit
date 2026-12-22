const fs = require('node:fs');
const path = require('node:path');

function readNote(dir, name) {
  const root = path.resolve(dir);
  const file = path.resolve(root, name);
  if (!file.startsWith(root + path.sep)) throw new Error('the note is outside the notes folder');
  return fs.readFileSync(file, 'utf8');
}
module.exports = { readNote };
