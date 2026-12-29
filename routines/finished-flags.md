---
schedule: monthly monday 6:00
collect: |
  echo "write here: print the feature flags that are on for everyone, or off for everyone, for a while" >&2
  exit 4
max_open_issues: 2
max_cost: 1
kind: feature
needs:
  - collect: a command that lists the feature flags that are decided (from the flag service or a file)
---
Feature flags that are decided and still in the code.

For each flag in the evidence find every place that reads it, and what would be left without it. Propose to remove
the flag and the branch that no longer runs, one proposal for each flag. Leave out a flag that is a switch for
emergencies, or that the code says is meant to stay.

Evidence is the state of the flag and since when, as the command printed it, with the link to the flag when it gave
one, and every place that reads it, with file and line.
