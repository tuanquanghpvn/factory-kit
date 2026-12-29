---
schedule: daily 6:00
collect: |
  echo "write here: start the product, go through its main flows (your end-to-end tests), and print only what failed" >&2
  exit 4
max_open_issues: 2
max_cost: 1
kind: bug
needs:
  - collect: a command that goes through the main flows of the product and prints what failed
setup: true
---
A main flow of the product that does not work.

For each flow that failed find out whether the product is wrong or the check is. Propose a bug for what a user would
meet, with the steps they take, what they see and what they should see. A check that is wrong is a bug too: say so.
Leave out what failed because a service outside the repository was away.

Evidence is the flow and the step that failed, the exact output, the link to the report, the recording or the picture
when the command gave one, and the file and line it comes from.
