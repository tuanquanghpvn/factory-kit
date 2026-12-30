# Run issues

Talk with the human first, then start the work in the background with `factory-batch`,
watch it, and report the results. Each issue runs in its own worktree with its own Claude
sessions; this session only starts, watches and reports.

Always go through `factory-batch`, never `factory-run` without `--dry-run`: a run takes from
minutes to an hour and would block or time out here.

## Contents

- 1. Look before proposing
- 2. Agree on what to run
- 3. Check the issues
- 4. Start
- 5. Watch
- 6. When the batch ends
- Review changes

## Steps

Copy into the task list:

```
- [ ] 1. Look: decisions waiting, ready issues, what already runs
- [ ] 2. Agree with the human on what to run, and how
- [ ] 3. Dry-run each named issue
- [ ] 4. Start the batch
- [ ] 5. Wait for it in the background; ask the human what comes up
- [ ] 6. Summarize the results
```

## 1. Look before proposing

Run `factory-status`, `factory-batch status --json` and `factory-batch questions --json`.

- **Questions wait for the human** (handed-back issues, whoever started their run): show
  them first and ask, as [questions.md](questions.md) says. Answered work continues before
  new work, and an open question counts toward the limit.
- A batch is already running: report it. To add issues to it:
  `factory-batch add N ...`.
- The decisions waiting for the human (draft PRs, root causes and open questions) have
  reached the limit: say so first. A batch would start nothing new until the human
  reviews, approves or answers; review changes and answered issues still run.

## 2. Agree on what to run

Propose, in a few lines: the ready issues with number, title and kind (feature or bug), in
the order they would run, and how. Then wait for the human's answer.

- Named issues ("12 and 14") -> `start 12 14`.
- "All", "everything ready": say that `/factory:loop start` does this and keeps going.
  If the human wants one pass only -> `start --all`: every ready issue (in dependency
  order), and those that become ready while it runs, then it stops.
- **One at a time is the default.** Use `--parallel K` only when the human asks for it, and
  say in one line: Claude usage goes K times faster, and test suites that share ports or a
  database may collide.

## 3. Check the issues

For each named issue, run `factory-run --dry-run N`. It changes nothing and
catches an edited spec (hash mismatch), an untrusted author or a missing label. Report the
problems and leave those issues out. (`--all` checks each issue when it reaches it.)

## 4. Start

Run `factory-batch start ...`. It first makes one tiny `claude -p` call to
check that Claude Code starts here, then returns at once with a batch id.

If it answers `Claude Code did not start: <reason>`, nothing was started or claimed.
Report the reason. A sign-in or usage-limit problem is fixed by the human in a terminal.
If Claude Code refuses to launch inside another Claude Code session, tell the human to
run the same `factory-batch start ...` command in a terminal. This session can still
follow that batch: status, logs, stop and statistics only read files.

## 5. Watch

Run `factory-batch wait --question` as a **background** command (run_in_background), with
`--seen RUN_ID` for each question already shown, so this session is told when an issue
needs an answer or the batch ends. Then tell the human in two or three lines what
started, one at a time or in parallel, and that they can keep working: `/factory:status`
shows progress and logs, and `factory stop` in a terminal stops it. If the session closes,
the batch keeps running, and questions stay on their issues.

When it returns with a question, follow [questions.md](questions.md): ask, send the
answer, wait again. The batch works on meanwhile. Its last lines are the batch's status:
once that says `done`, go on with step 6.

## 6. When the batch ends

Summarize, in this order:

1. Draft PRs to review, with links, including PRs updated after the human's review
   (outcome `pr_updated`: the answers to each comment are on the PR). Those in
   `factory:ai-review` are reviewed by an AI first, and come to the human after that.
2. Root causes of bugs, waiting for approval. The human approves by putting
   `factory:ready-to-implement` back on the issue, and can comment first to steer the fix.
3. Issues handed back, each with its reason (`outcome` and `reason_category`; the issue
   comment has the details). Those in `factory-batch questions` continue where they
   stopped once the human answers: here ([questions.md](questions.md)), or in a comment on
   the issue with `factory:ready-to-implement` put back after it. `factory release` would
   delete that work. With `SAVED_WORK=remote` the comment also says whether another machine can
   continue it. The others have no saved work: the comment says what to fix, then
   `factory release N` and run them again.
4. Why the batch stopped early, if it did (`halted`: too many decisions waiting, a red
   base branch, or a wrong reviewer setting).

## Review changes

When the human has reviewed a draft PR and wants the factory to address their comments:

1. The comments must be on the PR: reviews, inline comments, or plain comments, written
   after the factory last handed the PR over. By default every reviewer's comments count
   (`REVIEW_COMMENTS_FROM=everyone`; on a public repository, collaborators only); bots'
   comments only with `REVIEW_BOTS=true`.
2. The human starts it. When they ask you to address the review on a PR or an issue
   ("address the comments on 57"), that is the explicit request: run
   `factory-batch review 57`. The number may be the PR's or the issue's; it
   labels the issue `factory:changes-requested` and starts it (or adds it to the running
   batch), also while the PR is in `factory:ai-review`. They can also add the label on GitHub and run `/factory:run`.
3. Review changes run before new work, and the review limit does not hold them back.

The agent works through the comments with `superpowers:receiving-code-review`: each one is
fixed, declined with a technical reason, or answered. The runner checks the whole PR
again, a fresh verifier checks that the comments were really addressed, reviewers read it when there are some,
the commits go to the same PR, and the runner posts one comment on the PR answering each item. What is left
open, with a question about the spec first, stands there and at the top of the PR's description (**Still
open**): show it to the human. They answer such a question in a comment on the PR, never you for them. The issue goes
then to `factory:ai-review` when the loop is on and `AI_REVIEW` is not `false`, and comes to the human after that review; else to
`factory:human-review`.
