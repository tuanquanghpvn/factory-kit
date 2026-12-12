# Run issues

Talk with the human first, then start the work in the background with `factory-batch`,
watch it, and report the results. Each issue runs in its own worktree with its own Claude
sessions; this session only starts, watches and reports.

**Never run `.factory/bin/factory-run` without `--dry-run` from this session.** A run takes
from minutes to an hour and would block or time out here. Always go through
`factory-batch`.

## Contents

- Steps
- 1. Look before proposing
- 2. Agree on what to run
- 3. Check the issues
- 4. Start
- 5. Watch
- 6. When the batch ends
- Stop

## Steps

Copy into the task list:

```
- [ ] 1. Look: decisions waiting, ready issues, what already runs
- [ ] 2. Agree with the human on what to run, and how
- [ ] 3. Dry-run each named issue
- [ ] 4. Start the batch
- [ ] 5. Wait for it in the background
- [ ] 6. Summarize the results
```

## 1. Look before proposing

Run `.factory/bin/factory-status` and `.factory/bin/factory-batch status --json`.

- A batch is already running: report it. To add issues to it:
  `.factory/bin/factory-batch add N ...`.
- The decisions waiting for the human (draft PRs and root causes) have reached the limit:
  say so first. A batch would start nothing until the human reviews or approves.

## 2. Agree on what to run

Propose, in a few lines: the ready issues with number, title and kind (feature or bug), in
the order they would run, and how. Then wait for the human's answer.

- Named issues ("12 and 14") -> `start 12 14`.
- "All", "everything ready" -> `start --all`. It also picks up issues that become ready
  while it runs, such as a root cause the human approves.
- **One at a time is the default.** Use `--parallel K` only when the human asks for it, and
  say in one line: Claude usage goes K times faster, and test suites that share ports or a
  database may collide.

## 3. Check the issues

For each named issue, run `.factory/bin/factory-run --dry-run N`. It changes nothing and
catches an edited spec (hash mismatch), an untrusted author or a missing label. Report the
problems and leave those issues out. (`--all` checks each issue when it reaches it.)

## 4. Start

Run `.factory/bin/factory-batch start ...`. It first makes one tiny `claude -p` call to
check that Claude Code starts here, then returns at once with a batch id.

If it answers `Claude Code did not start: <reason>`, nothing was started or claimed.
Report the reason. A sign-in or usage-limit problem is fixed by the human in a terminal.
If Claude Code refuses to launch inside another Claude Code session, tell the human to
run the same `factory-batch start ...` command in a terminal. This session can still
follow that batch: status, logs, stop and statistics only read files.

## 5. Watch

Run `.factory/bin/factory-batch wait` as a **background** command (run_in_background), so
this session is told when the batch ends. Then tell the human in two or three lines what
started, one at a time or in parallel, and that they can keep working or ask for progress
at any time ([status.md](status.md) answers that). If the session closes, the batch keeps
running, and a later session picks it up with `factory-batch status`.

## 6. When the batch ends

Summarize, in this order:

1. Draft PRs to review, with links.
2. Bug root causes waiting for approval. The human approves by putting
   `factory:ready-to-implement` back on the issue, and can comment first to steer the fix.
3. Issues handed back, each with its reason (`outcome` and `reason_category`; the issue
   comment has the details).
4. Why the batch stopped early, if it did (`halted`: too many decisions waiting, or a red
   base branch).

## Stop

- "Stop after the current one": `.factory/bin/factory-batch stop`. The running issues
  finish and nothing new starts.
- "Stop now": confirm first, then `.factory/bin/factory-batch stop --now`. Running issues
  are stopped and handed back (`factory:needs-info`, reason `stopped_by_user`) and their
  worktrees are kept; an issue not yet claimed stays ready. To run a handed-back issue
  again: `.factory/bin/factory-release N`, then start it.
