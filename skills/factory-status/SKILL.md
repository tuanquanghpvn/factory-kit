---
name: factory-status
description: Use when the human asks what the local factory is doing or what needs their attention - draft PRs to review, bug root causes to approve, issues handed back, runs working right now on this machine, and what is queued.
allowed-tools: Bash(.factory/bin/factory-status:*), Bash(.factory/bin/factory-batch status:*), Bash(ls .factory/bin:*)
---

# Factory: status

Run `.factory/bin/factory-status` from the repository root and report its output. Change nothing.

Lead with what needs the human, in this order:
1. Draft PRs waiting for review.
2. Bug root causes waiting for approval (`factory:fix-review`). Remind them: comment on
   the issue to steer the fix, put `factory:ready-to-implement` back to approve.
3. Issues handed back (`factory:needs-info`), with the reason if a recent factory comment
   gives one.

Then what is running on this machine right now (the "On this machine" part: issue, current
step, time), what is queued, and what is ready to run. To start or stop work, use the
factory-run skill. If the number of decisions waiting has
reached the limit, say so plainly: the runner refuses to start until the human decides.
