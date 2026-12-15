# Running the factory

On the machine that builds, the factory runs issues in two ways: the ones you name, once,
with `/factory:run 12 14`, or everything that is ready, by itself, with
`/factory:loop start` until `/factory:loop stop`. Either way the work happens in
background processes detached from any session, so you can keep working or close the
session. What runs now and what needs you is `/factory:status`; the numbers over time are
`/factory:improve` ([History and improvement](history-and-improvement.md)). Reviewing a
pull request is [`/factory:code-review`](#code-review-factorycode-review).

## Contents

- [From a Claude session: `/factory:run`](#from-a-claude-session-factoryrun)
- [From a terminal: `factory loop`, `factory batch` and `factory run`](#from-a-terminal-factory-loop-factory-batch-and-factory-run)
- [How a batch behaves](#how-a-batch-behaves)
- [The loop: working by itself](#the-loop-working-by-itself)
- [Dependent tasks and stacked pull requests](#dependent-tasks-and-stacked-pull-requests)
- [Code review: `/factory:code-review`](#code-review-factorycode-review)
- [Budgets and Claude usage limits](#budgets-and-claude-usage-limits)
- [Notifications](#notifications)
- [Stopping](#stopping)
- [Starting from inside a Claude session](#starting-from-inside-a-claude-session)

## From a Claude session: `/factory:run`

```mermaid
sequenceDiagram
    actor U as You
    participant C as Claude session<br/>(/factory:run)
    participant B as factory-batch<br/>(background)
    participant R as factory-run<br/>(one worktree per issue)
    participant G as GitHub

    U->>C: /factory:run 12 14
    C->>R: --dry-run each issue (hash, author, label)
    C->>B: factory-batch start 12 14
    B-->>C: batch id, returns at once
    C->>B: factory-batch wait (background command)
    loop each issue, or K in parallel
        B->>R: factory-run N
        R->>G: claim, branch, draft PR or root cause
        R-->>B: result (run.json)
    end
    B-->>C: batch done (wait returns)
    C-->>U: PRs to review, root causes to approve, issues handed back
```

The session checks the issues, starts the batch and, when the batch ends while the session
is open, summarizes the results. If you close the session, the batch keeps running; ask
`/factory:status` in any later session.

| You say | Claude runs |
|---|---|
| `/factory:run` | `factory-status` and `factory-batch status`, then proposes what to run and waits for you |
| "Run 12 and 14" | `factory-run --dry-run` on each, then `factory-batch start 12 14` |
| "Run everything ready" | Points to `/factory:loop start`; for one pass only, `factory-batch start --all` |
| "Two at a time" | `factory-batch start 12 14 --parallel 2` |
| "Add 15" | `factory-batch add 15` |
| "Address the comments on 57" | `factory-batch review 57`: 57 may be the PR or the issue; labels the issue `factory:changes-requested` and runs it |

Progress is `/factory:status` ("how is it going?", "what is 12 doing?"): the runner's step
for each issue, 3 worktree, 4 claim, 5 and 6 bug investigation and its checks, 7
implementer or fixer, 8 deterministic checks, 9 fresh verifier, 10 draft PR. The number
after the dot is the round (`8.2` = checks, round 2).

## From a terminal: `factory loop`, `factory batch` and `factory run`

```bash
factory loop start                    # work by itself in this repository (what is ready runs now)
factory loop stop [--now] [--all]     # stop here (running issues finish, or --now); --all: everywhere
factory loop status                   # on or off, paused, the last check

factory batch start --all             # one pass: every ready issue, one at a time, then it stops
factory batch start 12 14 --parallel 2
factory batch status                  # running: issue, step, time; queue; results
factory batch wait                    # block until the batch ends
factory batch log 12
factory batch review 57               # you reviewed PR 57 (or issue 57): address the comments
factory stop [--now]                  # = factory loop stop --all [--now]

factory run                           # one issue, in the foreground: the oldest ready one
factory run 12                        # ... or this one
factory run --dry-run 12              # check the issue, change nothing

factory restack [--dry-run]           # stacked PRs whose base moved or merged (the loop does it too)
factory plan validate                 # the task contracts in docs/plans/
```

On macOS the Mac is kept awake (`caffeinate`) during runs and batches, and a notification
appears when they finish. Runs work in their own worktrees and never touch your main
checkout.

## How a batch behaves

- **One at a time by default.** `--parallel K` runs up to K issues at once, each in its own
  worktree. Claude usage then goes K times faster, and test suites that share ports or a
  database may collide.
- **`--all`** takes every ready issue, and also picks up issues that become ready while it
  runs (a root cause you approve, for example). Issues whose PR you asked changes on
  (`factory:changes-requested`) go first, and the review limit does not hold them back. Each issue is tried once per batch, except
  a bug whose root cause was just posted, so a refused issue is not retried forever.
- **It stops starting issues** when the decisions waiting for you reach `MAX_REVIEW`,
  counting the runs in flight, so parallel runs can't overshoot. It stops altogether when
  the base branch is red or setup fails, since every issue would fail the same way.
- **It checks Claude Code once** when it starts: if Claude Code doesn't start, nothing is
  started or claimed and the reason is shown.
- **Tasks that depend on others wait.** An issue whose task contract depends on a task
  without a pull request yet is skipped, and taken as soon as that PR opens (it is then
  [stacked](#dependent-tasks-and-stacked-pull-requests) on it). `factory run N` on such an
  issue exits 8 and claims nothing.
- **One batch at a time per repository.** State lives in `batch/` in the repository's data folder. A batch keeps the plugin version it started with, even if the plugin updates while it runs.

## The loop: working by itself

`/factory:loop start` (or `factory loop start` in a repository) lets the machine that
builds work without anyone starting each run: it runs what is ready right away, then
checks every few minutes. You label issues and PRs from anywhere, GitHub's app included,
and review what comes back. `/factory:loop stop` (or `factory loop stop`) stops it in this
repository: what runs now finishes, or with `--now` is stopped and handed back. On its
first start on a machine, `/factory:loop` offers [budgets](#budgets-and-claude-usage-limits)
and [phone notifications](#notifications).

```mermaid
flowchart LR
    T["every 5 min<br/>factory loop tick"] --> P{"paused, or over<br/>MAX_COST_PER_DAY?"}
    P -->|yes| Z["start nothing"]
    P -->|no| R["each repository that loops"]
    R --> CR["PRs labeled factory:review-requested<br/>by ALLOWED_AUTHORS: code review"]
    R --> RS["stacked PRs whose base moved or merged:<br/>factory restack"]
    RS --> Q{"changes requested or ready issues<br/>not waiting for a dependency?<br/>decisions waiting < MAX_REVIEW?<br/>free slot (WATCH_MAX_ACTIVE)?"}
    Q -->|yes| B["factory batch start --all"]
    Q -->|no| W["wait for the next check"]
```

- **A schedule, not a daemon.** On macOS a LaunchAgent
  (`~/Library/LaunchAgents/com.factory-kit.watch.plist`) runs `factory loop tick` every
  `WATCH_INTERVAL` seconds (300); a check that finds nothing to do takes a few seconds.
  Elsewhere `factory loop start` prints a cron line to add. The schedule calls the
  terminal command in `~/.factory-hub/bin/`, so a plugin update does not break it, with
  the `PATH` of the shell that turned it on: run `factory loop start` again if `claude`,
  `gh` or `node` move.
- **On macOS, keep the checkout out of Documents, Desktop, Downloads and iCloud Drive.**
  macOS closes those folders (and cloud storage folders and other disks) to background
  jobs without asking: a terminal can read the checkout, the schedule cannot.
  `factory loop start` warns, and the last check says `blocked by macOS`
  ([troubleshooting](troubleshooting.md#the-loop-does-not-start-anything)).
- **Per repository.** Only repositories where the loop was started are touched (`WATCH=true`
  in their config, set by `factory loop start`). `factory loop stop` stops it in one; the
  schedule goes with the last one. `factory loop stop --all` stops every repository and
  every run on the machine.
- **What it does, in order:** code reviews requested with the
  `factory:review-requested` label (applied by someone in `ALLOWED_AUTHORS`); when no batch
  runs, [`factory restack`](#dependent-tasks-and-stacked-pull-requests) for stacked PRs
  whose base moved or merged; then a batch with `--all`: review changes first, then ready
  issues whose dependencies allow it. Everything a batch does applies, back-pressure
  included.
- **What holds it back:** `MAX_REVIEW` (it waits for you to review), `WATCH_MAX_ACTIVE`
  batches and reviews already running on this machine (1 by default, all repositories
  together), `MAX_COST_PER_DAY`, a Claude usage limit, and `factory loop pause`.
- **Where to look:** `/factory:status` shows the loop, or `factory loop status`
  (`--json`): the schedule, a pause and its reason, the cost of the last 24 hours, and
  the last check per repository. Its log is `~/.factory-hub/watch/watch.log`.

## Dependent tasks and stacked pull requests

A split feature, or any task contract with `depends_on`, becomes issues that are all
ready at once: the factory works out the order. A task whose dependencies are **merged**
builds on the trunk. One whose dependency has an **open pull request** (waiting for your
review) is built on top of it: a **stacked PR**. Anything else (not built yet, handed back,
closed) **waits**, without claiming anything. With `STACKING=false` it also waits for the
merge.

```text
main ── PR #2 (task 1, base: main)
          └── PR #4 (task 2, base: factory/feat-1)   shows only task 2's changes
                └── PR #6 (task 3, base: factory/feat-3)
```

A stacked PR says so at the top ("Stacked on #2: merge that pull request first") and
targets its base's branch, so its diff is its own work only. Merge from the bottom of the
stack up. `MAX_REVIEW` still holds: once that many PRs wait (8 by default), stacked or not, nothing
new starts.

`factory restack` (the loop runs it before starting work; run it yourself after a merge)
keeps each stacked PR right:

| What happened to the PR it builds on | What restack does |
|---|---|
| Got more commits (a review round, a fix you pushed) | Replays this PR's own commits on top (`git rebase --onto`), runs the gates again, force-pushes with a lease |
| Merged with a **merge commit** | Changes the base to the trunk. Nothing is rewritten: the commits it was built on are in the trunk as they were |
| Merged by **squash** or rebase | Replays only this PR's own commits onto the trunk (the squashed commit is not replayed twice), runs the gates, force-pushes with a lease, changes the base to the trunk |
| Closed without merging | Comments once; nothing changes |

After every replay the PR gets a comment with the gates' verdict, and its factory marker
moves to the new base. Gates that are not green after a replay remove `factory:verified`
and notify you. A replay that **conflicts** changes nothing: the PR gets one comment
naming the files, and the decision is yours (rebase by hand, or close it and run the
issue again). A lease that fails (someone pushed to the branch meanwhile) is simply tried
again next time.

If a stacked PR is merged into its base branch after that branch's own PR had already
merged, its changes never reach the trunk: restack says so once on the PR. Merging from
the bottom up avoids it. GitHub changes a stacked PR's base to the trunk by itself when
the branch below it is deleted after its merge; restack still replays the commits a
squash made redundant.

`factory restack --dry-run` shows what it would do; `factory restack 6` handles one PR (or
issue).

## Code review: `/factory:code-review`

`/factory:code-review 57` reviews pull request 57, anyone's, the way the verifier reviews
the factory's own work: a fresh Claude session that did not write it, against the
approved spec when the PR closes a factory issue (`Closes #12`, with the hash still
valid), else against the PR description, with superpowers' `code-reviewer.md` checklist.
It reports a verdict (`looks good`, `needs changes`, `could not judge`) and findings by
severity with `file:line`.

**Whose code runs.** Running a PR's tests means running its code on your machine, and a
public repository takes PRs from anyone. So:

| The PR | What happens |
|---|---|
| By someone in `ALLOWED_AUTHORS`, from a branch of this repository | Checked out in a worktree (`review-pr-57`), dependencies installed, `gates.sh full` run; the reviewer may run tests. The worktree is removed afterwards |
| Anyone else's, or from a fork, or `CODE_REVIEW_RUN_CODE=never` | **Read only:** the PR's files are copied into a folder that is not a repository, and the reviewer has no shell at all, only file reading. Nothing from the PR runs |

**Posting.** Without `--post` the review is only shown (`factory code-review 57`). With
it (or when you choose to post in `/factory:code-review`), it goes on the PR as one review
of type **Comment**: a summary with every finding, plus an inline comment on each finding
whose line is part of the diff. Never Approve or Request changes, never a push to the
PR. Text is scrubbed of secrets first.

**From GitHub:** add the `factory:review-requested` label to a PR (you, or anyone in
`ALLOWED_AUTHORS`); the loop reviews it, posts the result and removes the label. To have
it reviewed again after new commits, add the label again.

Each review is recorded in the data folder (`reviews/<id>/`: `review.json` with the
verdict, findings by severity, mode and cost; the prompt, the transcript, the posted
body). It counts toward the daily budget.

## Budgets and Claude usage limits

- **`MAX_COST_PER_RUN`**: after each Claude call, a run that has cost more is handed back
  (`budget_exceeded`) with its work kept. Catches a run going in circles.
- **`MAX_COST_PER_DAY`**: the loop starts nothing new while runs and reviews of the last
  24 hours, every repository on this machine, cost more. It notifies once a day.
- Both are off by default. `/factory:loop start` suggests about twice what your runs usually
  cost (`factory history stats --json --hub`: `cost_usd.per_run_p90`, `per_day_max`).
- The figures are what Claude Code reports. With a subscription they are what the same use
  would cost on the API, not a bill: still the right measure of how much of the plan the
  factory takes.

**A Claude usage limit** is not a problem with the issue. When Claude Code reports one, a
feature (or a review change) goes back to the queue as it was, with a comment saying when
the limit resets; a bug keeps its work and is handed back (an investigation resumes when
you put `factory:ready-to-implement` back after the reset). The run exits with 7, the batch stops starting issues, and the loop pauses until
the reset time Claude Code reported (an hour when it gives none).

## Notifications

On macOS a notification appears when a draft PR opens, an issue is handed back, a root
cause is ready or a code review is posted (`NOTIFY=true`). For a phone, set
`NOTIFY_WEBHOOK` in the hub's `config.conf`: an [ntfy](https://ntfy.sh) topic URL (pick a
hard-to-guess topic: anyone who knows it can read it) or a Slack incoming webhook. It
gets the same events, plus the loop pausing or reaching its budget: titles and links
only, scrubbed of secrets.

## Stopping

`/factory:loop stop` asks whether running issues should finish or stop now:

- **`factory loop stop`**: the loop stops in this repository; running issues finish and
  open their PRs, nothing new starts.
- **`factory loop stop --now`**: running issues are stopped too. A claimed issue is handed
  back to `factory:needs-info` with the reason `stopped_by_user`, and its worktree is kept.
  An issue not claimed yet stays ready and nothing changes on GitHub.
- **`factory loop stop --all [--now]`** (the same as `factory stop [--now]`): every
  repository's loop, batch and code review on this machine; the loop is paused until
  `factory loop start` or `factory loop resume`. Running reviews stop without posting with
  `--now`.
- **A break** without changing which repositories loop: `factory loop pause [MINUTES]`,
  then `factory loop resume`.

`factory batch stop [--now]` stops only this repository's current batch, and leaves the
loop on.
Pressing Ctrl-C on a foreground `factory-run`, or closing its terminal, hands the issue
back the same way. To run a handed-back issue again: `factory release N`, then start it. A bug handed back
during its investigation resumes without a release: put `factory:ready-to-implement` back.

## Starting from inside a Claude session

Claude Code refuses to start a new Claude Code process from inside a running session
unless the session markers it sets (`CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT`, ...) are
removed from the environment, which is what its own error message suggests. The runner and
`factory-batch` remove them, because the agents they start are separate processes in
separate worktrees.

If that ever stops working (for example a new marker in a future Claude Code version), the
Claude Code check before the claim catches it: nothing is claimed and the reason is shown.
Then start the batch from a terminal with `factory batch start ...`, and
keep using the Claude session for everything else: `/factory:status` only reads files.
