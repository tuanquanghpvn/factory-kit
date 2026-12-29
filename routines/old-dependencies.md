---
schedule: monthly monday 6:00
collect: |
  echo "write here: print the dependencies that are behind, with the version here and the newest one (npm outdated, cargo outdated, go list -m -u all, ...)" >&2
  exit 4
max_open_issues: 2
max_cost: 1
kind: feature
needs:
  - collect: the command of your package manager that lists what is out of date
setup: true
---
Dependencies that are far behind.

A new version alone is no reason. Propose an update when the version here is no longer maintained, when it holds
back something else, or when waiting makes it harder. Say what changes for the code that uses it, and put updates
that belong together in one proposal.

Evidence is the version here and the newest one, as the command printed them, the file that sets the version, and the
places in the code that the update changes, with lines.
