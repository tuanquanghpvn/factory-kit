const notes = new Map();
let list = [];
let next = 1;
function add(text) {
  const note = { id: next++, text };
  notes.set(note.id, note);
  list = [...notes.values()];
  return note;
}
['milk', 'bread', 'tea'].forEach(add);

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(body === undefined ? undefined : JSON.stringify(body));
}

function handle(req, res) {
  const id = Number(/^\/notes\/(\d+)$/.exec(req.url)?.[1]);
  if (req.method === 'GET' && req.url === '/notes') return send(res, 200, list);
  if (req.method === 'POST' && req.url === '/notes') {
    let text = '';
    req.on('data', (d) => { text += d; });
    return req.on('end', () => send(res, 201, add(text)));
  }
  if (req.method === 'GET' && notes.has(id)) return send(res, 200, notes.get(id));
  if (req.method === 'DELETE' && id) {
    notes.delete(id);
    list = [...notes.values()];
    return send(res, 204);
  }
  return send(res, 404, { error: 'not found' });
}
module.exports = { handle };
