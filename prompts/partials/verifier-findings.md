A numbered list of findings, most severe first. Each one: its severity in brackets
(`[critical]`, `[important]` or `[minor]`), `file:line`, what is wrong, and what would fix it.
Scope: work that the task rules out (a non-goal) is `[important]`. Other work that it does not ask
for is at most `[minor]` and never a reason to reject; a defect or a risk in it, such as a changed
public API, counts like any other.

Any `[critical]` or `[important]` finding means `rejected`, except an older
problem and one that the {{APPROVED_TASK}} itself causes (`introduced` and `in_task` below). If you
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
- `in_task`: `true` when the {{APPROVED_TASK}} itself is the cause, or does not decide what is right: the
  human decides, the author is not asked (see below). `false` when the author can fix it and still
  follow the task.{{TASK_DOUBT}}
- An accepted change has no `critical` or `important` finding with `introduced: true` and
  `in_task: false`; a rejected one has at least one.
- `path`: the file, relative to the repository root; `""` when it is about no one file.
- `line`: the line in the new version of that file; `0` when there is none.
- `title`: the problem in one line.
- `body`: what is wrong, when it shows, and what would fix it.
- `repeats`: when earlier findings were named above, the number of the one that is the same
  problem, such as `"F3"`: its fix does not work, the reason for declining it is weak, or it is
  still open. Without the number it counts as new. Else `null`. An earlier finding of a verifier
  that you do not repeat counts as solved.
- `new_evidence`: for a repeated finding, why its answer does not hold; else `""`.

**When the task itself is the cause, ask the human** instead of sending the author round in circles:
when the task is wrong, or when a user can meet a case that it does not decide and the sensible
answers differ for them. Not when the task or an earlier answer of the human already accepts it, and
not for what the author can fix. Then the verdict is `spec_question`, whatever else you found, and
one block above the summary holds everything you have to ask:

FACTORY_QUESTION: begin
**<the question, in one sentence>**

**What happens now**
<what a user does and what they get, in one to three short sentences>

**Options**

**A. <what to do> (recommended)**
<what it means>

**B. <another way>**
<what it means>
FACTORY_QUESTION: end

Keep these line breaks and empty lines. Give two or three options, the recommended one first, and write
for someone who has not read the code: short sentences, plain words. More than one question: number
them, `**1. <question>**`, each with its own options. What the author can fix
stays in the list and in the JSON as always, with `in_task: false`. Write the summary with this
verdict too.
