---
name: status
description: Shows the factory's state right now, read-only - what needs the human, what runs and at which step, the loop, and where one issue is and why. Use when the human types /factory:status, or asks what is going on, what is running, what needs them, how an issue is going or why it was handed back.
argument-hint: "[issue number]"
allowed-tools: Bash(factory-restack --dry-run*) Bash(factory-steward --dry-run*) Bash(factory-status) Bash(factory-status *) Bash(factory-batch status *) Bash(factory-batch log *) Bash(factory-batch questions *) Bash(factory-loop status *) Bash(factory-history list *) Bash(factory-history show *) Bash(gh issue view *) Read
---

# Factory: status

What is happening **now**. Answer from the factory's own commands. **Change nothing**: no
labels, no runs, no edits, no stopping. Keep answers short: summarize, do not paste whole
outputs. Numbers over time (merge rate, cost, hand-back reasons) are
`/factory:improve`'s, which also proposes what to change.

Run `factory-status --check` first. If it exits 3, the repository is not set up for the
factory on this machine (or another checkout of it is registered): show its one-line
reason, tell the human to run `/factory:init` here, and stop.

| The human asks for | Section |
|---|---|
| Nothing (bare `/factory:status`), "what's going on", "what needs me" | Now |
| An issue number, "how is 12 going", "why was 12 handed back", its log | One issue |
| What was too hard, or "can we try the old ones again" with a new model | `factory-status --too-hard`: show each with its reason, the model that gave up and its command. The human decides which to offer again, and runs it or tells `/factory:run` |
| A period, numbers, cost, "how are we doing" | Say: `/factory:improve` shows the numbers and what to change |

## Now

Run `factory-status`, `factory-batch status --json` and `factory-loop status --json`.
Answer in this order, leaving out what is empty:

1. **What needs the human**, from `factory-status`: draft PRs to review (`factory:human-review`); root causes of bugs
   to approve (`factory:fix-review`: comment to steer, put `factory:ready-to-implement`
   back to approve); issues handed back (`factory:needs-info`). Those whose work
   is saved here show what they ask (`factory-batch questions --json` has the whole
   question, what is built so far, and `refused`: why it did not continue; the question is
   then the one before that, maybe answered already). Show the
   question and say that `/factory:run` takes the answer, or a comment on the issue with
   `factory:ready-to-implement` put back after it; the work then continues, no release.
   For the others, the reason from the latest factory comment. If the decisions waiting
   (draft PRs, root causes, open questions) have reached `MAX_REVIEW`, say plainly that
   nothing new starts until the human decides.
   Proposals of routines (`factory:proposed`) come last: say how many and their titles, each with its question
   when one stands below it, and how to approve it as its line says: a bug with `factory:ready-to-implement`; a feature with a
   question, or that nothing checked, with `/factory:new N`; one that triage cleared and whose label failed with `factory:ready-to-implement` too. Closing
   one rejects it. They hold nothing back. An issue marked "started by triage" was approved by no person: say so when you name it.
2. **What runs on this machine:** each running issue with its number, title, current step
   and time on it, then the queue. The steps: 3 worktree, 4 claim, 5 and 6 bug
   investigation and its checks, 7 implementer or fixer, 8 deterministic checks, 9 fresh
   verifier, 10 draft PR; the number after the dot is the round (`8.2` = checks, round 2).
   After 8 come `8a`, the checks on the change merged with the base branch as it is now, and `8c`, the
   tester, which uses the running app; after 9, as the last step before 10, `8b`, the independent
   reviewers, when the repository has some. The round goes up each time the agent is called, and is no
   limit: those are the counters beside it (`sent back: checks 0/3, verifier 1/3, reviewers 2/3`).
   Then the drafts in **AI review** (`factory:ai-review`), when there are any: nothing for the human to do yet. When
   `factory-status` says that no loop runs here, say that they wait, and that `/factory:loop start` reviews them, or the label
   `factory:human-review` skips the review.
3. **The loop:** on or off in this repository; if on, paused or not (and why), its last
   check here and what it started, and the Claude cost of the last 24 hours against
   `MAX_COST_PER_DAY`. On here (the entry of `.repositories` whose `key` is `.here`) but its
   `runner` is null: say first and plainly that nothing
   makes the checks, since the session that did is closed, and that `/factory:loop start`
   runs it again. Its `stopped` is set though it has a `runner`: say first
   that its checks hang, with that text. A last check that says `cannot read`: give the fix it names.
4. **The steward**, when `factory-status` shows its section: PRs with a conflict or a failed check that are
   repaired next. `factory-steward --dry-run` says what it finds on each open PR.
5. **Stacked PRs and waiting issues**, when there are any: `factory-restack --dry-run`
   lists stacked PRs whose base moved or merged (the loop moves them; the human merges
   from the bottom of a stack up). A ready issue that never starts may wait for a task it
   depends on: `factory-batch log N` or its last run says which.

`factory-status` lists an issue under "Ended, and GitHub does not show it yet"? Its run is over and GitHub did not take the
last label or comment: say so, and that the loop's next check or the next `/factory:run` finishes it.

Nothing runs here, and other issues are labeled `factory:in-progress`? They run on another
machine: say so.

## One issue

`factory-batch log N` (add `--lines 200` for more) for an issue that runs or ran in the
latest batch, and `factory-history list` / `factory-history show RUN_ID` for its runs.
Say where it is or how it ended, and why, in two or three lines.

Handed back? `factory-batch questions --json` has its question: show it, and say how to answer,
as in Now. Not listed there: the reason is in the last factory comment
(`gh issue view N --comments`).

## Other commands

Say which one in one line: `/factory:desk` for every repository in one conversation, `/factory:new` for new work, `/factory:run N` to run issues
once, `/factory:loop start` or `stop` to let the factory work by itself or stop it,
`/factory:code-review N` to review a pull request, `/factory:explain N` for a page about one, `/factory:qa` to test merged ones on DEV before a release, `/factory:routines` to let the factory look for work, `/factory:init` to set up or change the
repository's gates and read-only tools, `/factory:improve` for the numbers and what to
change.
