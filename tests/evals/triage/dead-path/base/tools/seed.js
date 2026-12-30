// Fills the store of a developer's machine with a few notes: node tools/seed.js
const { save } = require('../src/notes.js');

save([{ text: 'Buy milk' }, { text: 'Call the bank' }]);
