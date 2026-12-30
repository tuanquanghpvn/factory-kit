A problem that was there before this change, and that the task does not ask to solve, is `minor` here, however bad it is: the
author is not asked to fix it. Its text says that it is older, and how bad it is.

## Your reply

A few lines of review summary for the human, then, as the **last thing in your reply**,
exactly one fenced `json` block:

```json
{
  "verdict": "looks_good",
  "summary": "Two or three sentences: what the PR does and your overall judgment.",
  "findings": [
    {"severity": "important", "path": "src/orders.ts", "line": 42, "body": "What is wrong, why it matters, how to fix it.",
     "repeats": null, "in_task": false}
  ]
}
```

`verdict` is `looks_good` (no critical or important findings), `needs_changes` (at least
one critical or important finding), or `cannot_judge` (you could not review it properly;
say why in `summary`). `findings` may be empty. Of each finding:

- `repeats`: the number of the finding of an earlier round that it is again, such as `"1.2"`; else `null`.
- `in_task`: `true` when the approved task itself causes it, or does not decide what is right: then a person decides, and
  `body` begins with the question and goes on in the layout below. `false` when the author can fix it and still follow the task.
