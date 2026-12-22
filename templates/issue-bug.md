{{OVERVIEW}}

## At a glance

{{AT_A_GLANCE}}

## What happens next

1. The factory reproduces the bug with a failing regression test and finds the root
   cause (`superpowers:systematic-debugging`).
2. It posts the root cause here and labels the issue `factory:fix-review`. Read it,
   comment to steer the fix, and put `factory:ready-to-implement` back to approve.
3. It fixes the bug with the regression test locked, checks and verifies the fix, and
   opens a draft PR.

---

## For the factory

> Read by the factory, not meant for people. The bug report and test list below are
> pinned by a hash: editing them makes the runner refuse this issue. The settings in
> the handoff block drive the run. The text above is a copy for reading; editing it
> changes nothing the factory builds (edits must come from someone in ALLOWED_AUTHORS).

<details><summary>Handoff, bug report and test changes</summary>

{{HANDOFF}}

{{BUG_REPORT}}

{{TESTS}}

</details>
