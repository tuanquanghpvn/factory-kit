const { pageCount, pageOf } = require('./pages.js');

function show(notes, page, size = 10) {
  return [...pageOf(notes, page, size).map((note) => '- ' + note.text), `page ${page} of ${pageCount(notes.length, size)}`].join('\n');
}

module.exports = { show };
