A numbered list of findings, most severe first. Each one: a severity, `file:line`, what is
wrong, and what would fix it. Severities, as in `superpowers:requesting-code-review`:

- `[critical]`: wrong behavior, data loss, a security problem, or `done_when` not true.
- `[important]`: a real defect or gap that must be fixed before a human reviews it: a
  missed requirement, a weak or misleading test, an unhandled error path, scope creep.
- `[minor]`: style, naming, small improvements. Noted, never blocking.

Any `[critical]` or `[important]` finding means `rejected`. If you accept, say in one or
two lines what you checked and found sound.
