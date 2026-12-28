A numbered list of findings, most severe first. Each one: its severity in brackets
(`[critical]`, `[important]` or `[minor]`), `file:line`, what is wrong, and what would fix it.
Scope creep is `[important]`, except what the checks above leave to the human.

Any `[critical]` or `[important]` finding means `rejected`, except an older
problem and one that the approved task itself causes (`introduced` and `in_task` below). If you
accept, say in one or two lines what you checked and found sound.

After that list, the same findings once more for the runner, as exactly one JSON object in a
fenced `json` block. Without findings it is `{"findings": []}`. Every key is required:

```json
{"findings": [{"severity": "important", "introduced": true, "in_task": false, "path": "src/a.js", "line": 12,
  "title": "One line", "body": "What is wrong, when, and a fix", "repeats": null, "new_evidence": ""}]}
```

- `severity`: `critical`, `important` or `minor`, as in the list.
- `introduced`: `true` when this change brings the problem or leaves the task unmet, `false` when
  it is an older problem that the task does not ask to solve.
- `in_task`: `true` when the approved task itself is the cause, so that a fix would have to go
  against it: the human decides, the author is not asked. `false` when the author can fix it and
  still follow the task.
- An accepted change has no `critical` or `important` finding with `introduced: true` and
  `in_task: false`; a rejected one has at least one.
- `path`: the file, relative to the repository root; `""` when it is about no one file.
- `line`: the line in the new version of that file; `0` when there is none.
- `title`: the problem in one line.
- `body`: what is wrong, when it shows, and what would fix it.
- `repeats`: when earlier findings were named above, the number of the one that is the same
  problem, such as `"F3"`: a fix that does not work, or a weak reason for declining. Else `null`.
  An earlier finding of a verifier that you do not repeat counts as solved.
- `new_evidence`: for a repeated finding, why its answer does not hold; else `""`.
