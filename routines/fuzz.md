---
schedule: weekly saturday 6:00
collect: |
  echo "write here: run the fuzz or property tests for a while, and print only the inputs that fail, with the error" >&2
  exit 4
max_open_issues: 2
max_cost: 1
kind: bug
needs:
  - collect: a command that runs fuzz or property tests and prints what fails
setup: true
---
Inputs that break the code.

For each failing input find the smallest one that shows it and the place in the code that does not handle it. What
is correct comes from the documentation or from the callers: an input that the code may refuse is a bug only when
it is not refused cleanly. One bug for each cause. One that lets someone else do harm is `security`.

Evidence is the smallest input that fails, the exact error, the seed or the command that shows it again, and the file and
line that does not handle it.
