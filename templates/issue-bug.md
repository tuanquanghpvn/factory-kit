> Created by `/factory:new` from a bug report the human approved. Editing the report
> below invalidates the hash; the runner will then refuse this issue.

{{HANDOFF}}

## Summary

| | |
|---|---|
| **Done when** | {{DONE_WHEN}} |
| **Gate** | `{{GATE}}` |
| **Base branch** | `{{BASE_BRANCH}}` |
| **Originally reported in** | {{ORIGIN}} |

## Bug report

{{BUG_REPORT}}

{{TESTS}}

## What happens next

1. The factory reproduces the bug with a failing regression test and finds the root
   cause (`superpowers:systematic-debugging`).
2. It posts the root cause here and labels the issue `factory:fix-review`. Read it,
   comment to steer the fix, and put `factory:ready-to-implement` back to approve.
3. It fixes the bug with the regression test locked, checks and verifies the fix, and
   opens a draft PR.
