# Status, progress and statistics

Answer from the factory's own commands. Change nothing. Keep answers short: summarize,
do not paste whole reports (the dashboard is the exception).

## Dashboard

For `stats`, "how are we doing", numbers or cost: run `.factory/bin/factory-stats` and
show its output **verbatim in a code block**: it is designed to be read as is, like
Claude Code's `/usage`. For another period add `--days 7`, `--since YYYY-MM-DD` or `--all`.
After it, add at most two lines: what stands out, if anything (a jump in hand-backs, a
falling merge rate, decisions piling up). For the reasons behind a number, continue with
History and statistics below, or with [review.md](review.md).

## What needs the human

Run `.factory/bin/factory-status`. Lead with what needs the human, in this order:

1. Draft PRs waiting for review.
2. Bug root causes waiting for approval (`factory:fix-review`): comment on the issue to
   steer the fix, put `factory:ready-to-implement` back to approve.
3. Issues handed back (`factory:needs-info`), with the reason from the latest factory
   comment.
4. Review changes waiting for the factory (`factory:changes-requested`): they run before
   new work.

Then what runs on this machine right now, what is queued, and what is ready to run. If the
decisions waiting have reached the limit, say so plainly: nothing new starts until the
human decides.

## Progress

`.factory/bin/factory-batch status --json`. For each running issue: number, title, current
step and time on it; then the queue; then finished issues with outcome and PR link.

The steps: 3 worktree, 4 claim, 5 and 6 bug investigation and its checks, 7 implementer or
fixer, 8 deterministic checks, 9 fresh verifier, 10 draft PR. The number after the dot is
the round (`8.2` = checks, round 2).

Details of one issue: `.factory/bin/factory-batch log N` (add `--lines 200` for more).

## History and statistics

- Recent runs: `.factory/bin/factory-history list`.
- Detailed numbers: `.factory/bin/factory-history stats --json` (`--since YYYY-MM-DD` for a period,
  `--hub` for every repository on this machine). Run `.factory/bin/factory-history sync`
  first if the human asks about merges or reverts and the last run was long ago.
- One run in detail: `.factory/bin/factory-history show RUN_ID`.

Report the numbers that matter: outcomes, merge rate, rework (commits the human added),
reverts, top check failures and hand-back reasons, cost per merged PR. If the human wants
to act on them, continue with [review.md](review.md).
