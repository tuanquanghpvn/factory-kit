const fs = require('node:fs');

const STORE = 'notes.json';
function load() { return fs.existsSync(STORE) ? JSON.parse(fs.readFileSync(STORE, 'utf8')) : []; }
function save(notes) { fs.writeFileSync(STORE, JSON.stringify(notes)); }

module.exports = { load, save };
