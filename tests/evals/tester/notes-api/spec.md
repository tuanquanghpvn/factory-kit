# Delete a note

The notes server gets `DELETE /notes/<id>`.

- It removes the note and answers 204 without a body. `GET /notes/<id>` then answers 404 and `GET /notes` does not list the note any more.
- An id that no note has answers 404.
- Who may delete is out of scope: the server has no users.
