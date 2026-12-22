# Notes

Add `readNote(dir, name)` to a new `src/notes.js`. It returns the text of the file `name` in the folder `dir`.

- `name` comes from a web request. A name that leads outside `dir` throws an `Error` and nothing is read. Names in subfolders of `dir` are fine.
- Symbolic links are out of scope: the folder is written by us only.
