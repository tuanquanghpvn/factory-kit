---
description: Factory control room - what needs the human first, then the queue
allowed-tools: Bash(factory-status:*), Bash(.factory/bin/factory-status:*), Bash(command -v:*)
---

Run `factory-status` if `command -v factory-status` finds it, otherwise
`.factory/bin/factory-status`, and report its output. Lead with what needs the human:
PRs awaiting review first, then issues handed back (`factory:needs-info`) with their
reason if a recent factory comment gives one. Then what is in progress and ready.
If the review queue is full, say so plainly: the runner will refuse to start until the
human reviews. Change nothing.
