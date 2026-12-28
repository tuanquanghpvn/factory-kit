- `critical`: wrong behavior, data loss, a security problem, or a "done when" that is not true.
- `important`: a real defect or gap that must be fixed before a human reviews or merges the change:
  a missed requirement, a weak or misleading test, an unhandled error path.
- `minor`: style, naming, a small improvement. It never blocks.

A correct action of a user that can fail, or lose their data, is at least `important`, also in a
rare case, unless the spec accepts it.
