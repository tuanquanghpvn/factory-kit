const { shorten } = require('./text.js');

function listOf(notes) { return notes.map((note) => '- ' + shorten(note.text, 40)).join('\n'); }

module.exports = { listOf };
