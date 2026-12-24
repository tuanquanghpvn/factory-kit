---
schedule: weekly sunday 6:00
collect: |
  echo "write here: run your benchmarks on this commit and on the one before $SINCE, and print both numbers of what got slower" >&2
  exit 4
max_open_issues: 1
max_cost: 1
kind: goal
needs:
  - collect: a command that measures now and before, and prints what got slower
setup: true
---
Something became slower.

Find the change that made it slower: `git log` between the two measurements, on the code that is measured. A
difference within the noise of the measurement is none. The goal is the number from before, or better. What must not
get worse: what the code does, and the other measurements.
