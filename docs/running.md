# Running the factory

You run the factory from one Claude Code session with `/factory-run`, on the machine that
builds the issues. The work itself happens in background processes detached from that
session, so you can keep working, ask for progress, or close the session. `/factory-run`
only runs work; the dashboard, what needs you and the history are in `/factory-stats`
([History and improvement](history-and-improvement.md)).

## Contents

- [From a Claude session: `/factory-run`](#from-a-claude-session-factory-run)
- [From a terminal: `factory-batch` and `factory-run`](#from-a-terminal-factory-batch-and-factory-run)
- [How a batch behaves](#how-a-batch-behaves)
- [Stopping](#stopping)
- [Starting from inside a Claude session](#starting-from-inside-a-claude-session)

## From a Claude session: `/factory-run`

```mermaid
sequenceDiagram
    actor U as You
    participant C as Claude session<br/>(/factory-run)
    participant B as factory-batch<br/>(background)
    participant R as factory-run<br/>(one worktree per issue)
    participant G as GitHub

    U->>C: /factory-run all
    C->>R: --dry-run each issue (hash, author, label)
    C->>B: factory-batch start --all
    B-->>C: batch id, returns at once
    C->>B: factory-batch wait (background command)
    loop each issue, or K in parallel
        B->>R: factory-run N
        R->>G: claim, branch, draft PR or root cause
        R-->>B: result (run.json)
    end
    U->>C: how is it going?
    C->>B: factory-batch status
    B-->>C: issue, current step, time, queue, results
    C-->>U: summary
    B-->>C: batch done (wait returns)
    C-->>U: PRs to review, root causes to approve, issues handed back
```

The session is a control room: it checks the issues, starts the batch, and answers your
questions by reading its state. When the batch ends while the session is open, it tells
you and summarizes the results. If you close the session, the batch keeps running; ask
`/factory-run progress` in a later session.

| You say | Claude runs |
|---|---|
| `/factory-run` | `factory-status` and `factory-batch status`, then proposes what to run and waits for you |
| "Run 12 and 14" | `factory-run --dry-run` on each, then `factory-batch start 12 14` |
| "Run everything ready" | `factory-batch start --all` |
| "Two at a time" | `factory-batch start --all --parallel 2` |
| "How is it going?" | `factory-batch status` |
| "What is 12 doing?" | `factory-batch log 12` |
| "Add 15" | `factory-batch add 15` |
| "Address the comments on 57" | `factory-batch review 57`: 57 may be the PR or the issue; labels the issue `factory:changes-requested` and runs it |
| "Stop after this one" / "Stop now" | `factory-batch stop` / `factory-batch stop --now` |

Progress shows the runner's step for each issue: 3 worktree, 4 claim, 5 and 6 bug
investigation and its checks, 7 implementer or fixer, 8 deterministic checks, 9 fresh
verifier, 10 draft PR. The number after the dot is the round (`8.2` = checks, round 2).

## From a terminal: `factory-batch` and `factory-run`

```bash
.factory/bin/factory-batch start --all             # every ready issue, one at a time
.factory/bin/factory-batch start 12 14 --parallel 2
.factory/bin/factory-batch status                  # running: issue, step, time; queue; results
.factory/bin/factory-batch wait                    # block until the batch ends
.factory/bin/factory-batch log 12
.factory/bin/factory-batch review 57               # you reviewed PR 57 (or issue 57): address the comments
.factory/bin/factory-batch stop [--now]

.factory/bin/factory-run                           # one issue, in the foreground: the oldest ready one
.factory/bin/factory-run 12                        # ... or this one
.factory/bin/factory-run --dry-run 12              # check the issue, change nothing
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
- **One batch at a time per repository.** State lives in `.factory/local/batch/`.

## Stopping

- **`stop`**: running issues finish, nothing new starts.
- **`stop --now`**: running issues are stopped. A claimed issue is handed back to
  `factory:needs-info` with the reason `stopped_by_user`, and its worktree is kept. An
  issue not claimed yet stays ready and nothing changes on GitHub.

Pressing Ctrl-C on a foreground `factory-run`, or closing its terminal, hands the issue
back the same way. To run a handed-back issue again: `.factory/bin/factory-release N`,
then start it.

## Starting from inside a Claude session

Claude Code refuses to start a new Claude Code process from inside a running session
unless the session markers it sets (`CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT`, ...) are
removed from the environment, which is what its own error message suggests. The runner and
`factory-batch` remove them, because the agents they start are separate processes in
separate worktrees.

If that ever stops working (for example a new marker in a future Claude Code version), the
Claude Code check before the claim catches it: nothing is claimed and the reason is shown.
Then start the batch from a terminal with the same `factory-batch start ...` command, and
keep using the Claude session for everything else: status, logs, statistics and stop only
read files.
