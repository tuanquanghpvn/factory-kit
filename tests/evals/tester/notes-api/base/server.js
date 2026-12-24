const { createServer } = require('node:http');
const { handle } = require('./src/notes.js');
createServer(handle).listen(process.env.PORT || 3000);
