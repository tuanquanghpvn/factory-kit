---
name: factory-run
description: Use when the human wants the local factory to work on GitHub issues from this Claude session - start one issue, a list, or every ready issue in the background (one at a time or in parallel), report progress and results, look at history and statistics, or stop the work. The runs are detached; this session starts, watches and reports.
allowed-tools: Bash(.factory/bin/factory-batch:*), Bash(.factory/bin/factory-status:*), Bash(.factory/bin/factory-run --dry-run:*), Bash(.factory/bin/factory-history:*), Bash(ls .factory/bin:*)
---

# Factory: run issues from this session

The human works through this one session: start work, ask how it is going, see results
and statistics. The factory does the work in **background processes detached from this
session** (`factory-batch`), each issue in its own worktree with its own Claude sessions.
This session never does the implementation itself.

If `.factory/bin` does not exist, the factory is not installed in this repository: say so
and point to `.factory/install.sh`.

**Never run `.factory/bin/factory-run` without `--dry-run` from this session.** A run takes
from minutes to an hour and would block or time out here. Always go through
`factory-batch`.

## Start work

1. See what can run: `.factory/bin/factory-status` (decisions waiting, ready issues, what is
   already running) and `.factory/bin/factory-batch status`.
   - A batch is already running: report it. To add issues: `.factory/bin/factory-batch add N ...`.
   - Decisions waiting have reached the limit: say so. The batch would start nothing until
     the human reviews PRs or approves root causes.
2. Settle what to run, from the human's words:
   - named issues ("run 12 and 14") -> `start 12 14`
   - "run everything", "all ready issues" -> `start --all` (also picks up issues that become
     ready while it runs, such as a root cause the human approves)
   - nothing said -> list the ready issues with their titles and ask which ones.
   - **One at a time is the default.** Use `--parallel K` only when the human asks for
     parallel work. Then mention in one line: it uses Claude usage K times faster, and test
     suites that share ports or a database may collide.
3. For named issues, check each first: `.factory/bin/factory-run --dry-run N`. It changes
   nothing and catches an edited spec (hash mismatch), an untrusted author or a missing label.
   Report problems instead of starting those issues.
4. Start: `.factory/bin/factory-batch start ...`. It first makes one tiny `claude -p` call to
   check that Claude Code starts here, then returns at once with a batch id.
   If it answers `Claude Code did not start: <reason>`, nothing was started or claimed.
   Report the reason. If it is a sign-in or usage-limit problem, the human fixes that in a
   terminal. If it says Claude Code cannot be launched inside another Claude Code session,
   tell the human to start the batch from a terminal with the same command; this session
   can still follow it (status, log, stop and statistics only read files).
5. Ask to be told when it ends: run `.factory/bin/factory-batch wait` as a **background**
   command (run_in_background), so this session gets a notice when the batch finishes. If the
   session closes, the batch keeps running anyway; a later session can pick it up with
   `status`.
6. Tell the human in two or three lines: what started, one at a time or in parallel, and
   that they can keep working or ask for progress at any time.

## Progress, results, statistics

- "How is it going?": `.factory/bin/factory-batch status --json`. Report for each running
  issue its number, title, current step and time on it; then what is queued; then finished
  issues with their outcome and PR link. Keep it short. The steps are: 3 worktree, 4 claim,
  5/6 bug investigation and its checks, 7 implementer or fixer, 8 deterministic checks,
  9 fresh verifier, 10 draft PR. The number after the dot is the round.
- Details of one issue: `.factory/bin/factory-batch log N` (add `--lines 200` for more).
- What needs the human: `.factory/bin/factory-status`.
- History and statistics: `.factory/bin/factory-history list`, `stats` (`--since DATE`),
  `stats --hub` for every repository on this machine. Summarize the numbers that matter
  (outcomes, merge rate, rework, top failure categories, cost); do not paste whole reports.

## When the batch ends

Summarize in this order:
1. Draft PRs to review (links).
2. Bug root causes waiting for approval: the human approves by putting
   `factory:ready-to-implement` back on the issue, and can comment first to steer the fix.
3. Issues handed back, each with its reason (`outcome` and `reason_category`; the issue
   comment has the details).
4. Why the batch stopped early, if it did (`halted`: too many decisions waiting, or a red
   base branch).

Merging a PR and approving a root cause are the human's decisions. Never merge. Change a
label or a PR only when the human explicitly asks for that specific issue in this
conversation, and for a root cause, after showing it to them.

## Stop

- "Stop after the current one": `.factory/bin/factory-batch stop`. The running issues
  finish and nothing new starts.
- "Stop now": confirm first, then `.factory/bin/factory-batch stop --now`. Running issues are
  stopped and handed back (`factory:needs-info`, reason `stopped_by_user`), and their
  worktrees are kept. To run one again later: `.factory/bin/factory-release N`, then start it.
