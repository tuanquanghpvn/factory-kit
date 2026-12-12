---
name: factory-status
description: Use when the human asks what the local factory is doing or what needs their attention - draft PRs to review, bug root causes to approve, issues handed back, work in progress and queued.
allowed-tools: Bash(factory-status:*), Bash(.factory/bin/factory-status:*), Bash(command -v:*)
---

# Factory: status

Run `factory-status` if `command -v factory-status` finds it, otherwise
`.factory/bin/factory-status`, and report its output. Change nothing.

Lead with what needs the human, in this order:
1. Draft PRs waiting for review.
2. Bug root causes waiting for approval (`factory:fix-review`). Remind them: comment on
   the issue to steer the fix, put `factory:ready-to-implement` back to approve.
3. Issues handed back (`factory:needs-info`), with the reason if a recent factory comment
   gives one.

Then what is in progress and what is ready to run. If the number of decisions waiting has
reached the limit, say so plainly: the runner refuses to start until the human decides.
