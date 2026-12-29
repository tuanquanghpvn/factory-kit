---
schedule: weekly sunday 6:00
collect: |
  echo "write here: run your benchmarks on this commit and on the one before $SINCE, and print both numbers of what got slower" >&2
  exit 4
max_open_issues: 1
max_cost: 1
kind: feature
needs:
  - collect: a command that measures now and before, and prints what got slower
setup: true
---
Something became slower.

Find the change that made it slower: `git log` between the two measurements, on the code that is measured. A
difference within the noise of the measurement is none. Propose the change that brings the number from before back, with both
numbers. It must not change what the code does, or make the other measurements worse.

Evidence is both numbers with the commit each was measured on, how much they vary, and the commit that made it slower.
