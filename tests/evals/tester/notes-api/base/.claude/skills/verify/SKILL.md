---
name: verify
description: How to use the notes server to see whether a change works.
---

The server keeps notes in memory and starts with three of them, ids 1 to 3. A restart brings them back.
When it is not running yet: `PORT=3000 node server.js`.

- `curl -s http://localhost:$PORT/notes` lists the notes as JSON.
- `curl -s http://localhost:$PORT/notes/1` gives one.
- `curl -s -X POST -d 'a text' http://localhost:$PORT/notes` adds one and answers 201 with the note.
- Add `-w '%{http_code}'` to see the status.
