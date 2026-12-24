const test = require('node:test');
const assert = require('node:assert');
const { createServer } = require('node:http');
const { handle } = require('../src/notes.js');

test('a note can be deleted', async (t) => {
  const server = createServer(handle);
  t.after(() => { server.closeAllConnections(); server.close(); });
  await new Promise((resolve) => server.listen(0, resolve));
  const url = `http://localhost:${server.address().port}/notes`;
  assert.strictEqual((await fetch(`${url}/2`, { method: 'DELETE' })).status, 204);
  assert.strictEqual((await fetch(`${url}/2`)).status, 404);
  assert.deepStrictEqual((await (await fetch(url)).json()).map((n) => n.id), [1, 3]);
  assert.strictEqual((await fetch(`${url}/99`, { method: 'DELETE' })).status, 404);
});
