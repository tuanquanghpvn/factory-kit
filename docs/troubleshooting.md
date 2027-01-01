# Troubleshooting

## Contents

- [An issue was handed back](#an-issue-was-handed-back)
- [Run it again](#run-it-again)
- [Denied tool calls](#denied-tool-calls)
- [Claude Code did not start](#claude-code-did-not-start)
- [The run refused to start](#the-run-refused-to-start)
- [A run in a container does not start, or misses something](#a-run-in-a-container-does-not-start-or-misses-something)
- [A reviewer did not review](#a-reviewer-did-not-review)
- [QA did not test a pull request](#qa-did-not-test-a-pull-request)
- [Creating the issue was refused](#creating-the-issue-was-refused)
- [Not set up, or registered at another checkout](#not-set-up-or-registered-at-another-checkout)
- [The factory commands are missing in Claude Code](#the-factory-commands-are-missing-in-claude-code)
- [The terminal command cannot find the plugin](#the-terminal-command-cannot-find-the-plugin)
- [Two plugins named factory](#two-plugins-named-factory)
- [Superpowers is missing or loads twice](#superpowers-is-missing-or-loads-twice)
- [The loop does not start anything](#the-loop-does-not-start-anything)
- [A pull request stays in the AI review](#a-pull-request-stays-in-the-ai-review)
- [The steward did nothing on a pull request](#the-steward-did-nothing-on-a-pull-request)
- [A stacked PR was not moved](#a-stacked-pr-was-not-moved)
- [Gates MISCONFIGURED on Go, Rust or Python](#gates-misconfigured-on-go-rust-or-python)
- [A code review was read only](#a-code-review-was-read-only)
- [A code review says the pull request is already being reviewed](#a-code-review-says-the-pull-request-is-already-being-reviewed)
- [Codex did not take part in a code review](#codex-did-not-take-part-in-a-code-review)
- [Node 22.18 or later is required](#node-2218-or-later-is-required)

## An issue was handed back

The issue is labeled `factory:needs-info` and has a comment from the factory saying why, and
what it needs from you. In most cases you [answer](running.md#when-an-issue-needs-you-answering)
and the same work continues. The worktree is kept at `~/factory-worktrees/<owner__repo>/feat-N` or `fix-N`.

```bash
factory batch questions              # what waits for your answer, and how to give it
factory history list                 # run id, outcome and reason of each run
factory batch log N                  # the end of the issue's log
factory history show <run-id>        # run.json and the run's files
```

The run folder `~/.factory-hub/repos/<owner__repo>/runs/<run-id>/` has the prompts, the
transcript of each Claude call, the gates and prove-test logs, the regression test result, the feedback
between rounds, and for bugs the guidance taken from your comments.

Common reasons. "Continue" means: `/factory:run` or `factory batch answer N "..."`, or a
comment on the issue (where one is needed) and then `factory:ready-to-implement` put back.

| Reason | What to do |
|---|---|
| `agent_blocked`, `agent_blocked_architecture` | The agent needs a decision: answer its question, and it continues. When the answer changes most of the work, write a new issue instead |
| `spec_question` | The approved task is wrong, or does not decide a case that a user can meet. Decide it: [answer the question](running.md#when-the-spec-is-the-cause), and the same work continues. Only a person can answer this one, and the label alone does not continue it. From a round of the steward: answer on the pull request |
| `rounds_exhausted` | The checks failed `MAX_ROUNDS` times ([what counts](configuration.md#how-often-a-change-is-sent-back)), or a round of the steward could not settle something new. Read the last findings in the comment; the plan may be ambiguous or the task too large. Continue with guidance, or without: all counters start at 0 again |
| `investigation_not_reproduced` | Answer with reproduction steps or data: the investigation resumes |
| `investigation_blocked`, `investigation_environmental` | Answer the open questions: the investigation resumes |
| `rounds_exhausted` with `name_clash` | A new file has the name of one that is there but for upper and lower case, such as `Test/a.ts` next to `test/`. On macOS and Windows they are one file. Continue with guidance on which spelling is right |
| `check:protected_path` | The work needs a protected file (`PROTECTED_GLOBS`, or a [principles document](configuration.md#principles-documents)), which an answer cannot allow: continue with guidance to leave it out, and do that part yourself, or narrow the plan in a new issue |
| `check:diff_too_large` | Too much code for one run: raise `MAX_CHANGED_LINES` and continue, or split the plan into smaller issues (`/factory:new` proposes a split when its estimate is high) |
| `check:test_diff_too_large` | The tests alone are over `MAX_TEST_LINES`: raise the limit if such tests are normal in this repository and continue, or split the issue |
| `check:deleted_too_large` | The files deleted whole are over `MAX_DELETED_LINES`: raise the limit and continue, or split the removal into smaller issues |
| `check:prove_error`, `check:repro_error` | The new tests could not be run: correct `TEST_FILES_CMD` ([settings](configuration.md)), then continue. The run folder's `prove-N.log` or `repro-N.log` has the output |
| `rounds_exhausted` with `check_config_changed` | The agent kept changing what decides the checks, such as a `package.json` script or `tsconfig.json`. If the work needs it, allow that file: `factory batch answer N --test-change "PATH: REASON"` |
| `rounds_exhausted` with `prove_timeout` or `repro_timeout` | A test hangs without the change instead of failing, usually in a loop without a limit. Continue with guidance on which wait to bound; raise `CHECK_TIMEOUT` only if the tests are healthy and slow |
| `not_approved` | [The factory's own account](running.md#a-github-account-for-the-factory), or a [routine](running.md#routines-looking-for-work), wrote the issue, and no person approved its title and text as they are now, or one took the approval back: read it on GitHub, then put `factory:ready-to-implement` on it |
| `container_lost` | With `RUN_IN=container`: the container ended under the run, since the engine was restarted, somebody removed it, or the run needed more than `RUN_MEMORY`. The work is saved: continue, with a higher limit if that was it |
| `worktree_tampered` | With `RUN_IN=container`: the `.git` file of the worktree was replaced, by an agent or by something else on this machine. It would have led git to a repository with other settings, which can name programs to run. The factory did not follow it and has put the original back. Look at what the agent did and at the files there. If you do not trust them, start over |
| `worktree_of_container` | An agent worked in this worktree in a container, and now `RUN_IN=host` is set: what it left would run on your machine. Set `RUN_IN=container` again, or start over |
| `hash_mismatch` | The issue was edited after approval: create it again with `/factory:new` |
| `stopped_by_user`, `runner_crashed`, `claude_call_failed` | Nothing to decide: put the label back and it continues (after a failed call, first look at [why](#claude-code-did-not-start)) |
| `run_killed` | The machine or its container was killed or restarted in the middle of the run, so nothing was saved from it. Start over with `factory release N --to ready`, as the comment says. If an earlier hand-back is still saved, put the label back to continue from there. A review round: `factory release N` (the PR is kept), then `factory:changes-requested` again. Only told that a run was killed, with the issue still in progress? Look whether another machine works on it; if none does, `factory release N` |
| `auto_mode_stopped` | With `IMPLEMENT_PERMISSION_MODE=auto`: Claude Code ended the turn after many refused actions, or because its safety check did not answer. The comment lists the last refusals. Say how to do without the action, or do that part yourself; allow an ordinary command in `settings/implementer.json` ([denied tool calls](#denied-tool-calls)); or set `dontAsk`. The next run starts a new session on the saved work |
| `proposal_without_spec` | The proposal of a feature has no spec, since [triage](running.md#without-asking---auto) did not clear it: `/factory:new N` plans it with you |
| `budget_exceeded` | The run cost more than `MAX_COST_PER_RUN`. Look at the log for a loop (the same failure round after round), then continue, with guidance if it was one: the next run has its own budget. Or raise the limit, or split the issue |
| `usage_limit` | A bug's run hit Claude's usage limit: continue after the reset (a feature goes back to the queue by itself, and continues) |
| `verifier_changed_branch`, `check:prove_restore_failed` | The worktree cannot be trusted. Nothing was saved or pushed: release and run again |
| `push_failed` | The push of a steward round was refused though the PR had not moved: the comment has git's message. A token without the `workflow` scope cannot push a merge that brings workflow files |
| `branch_moved` | Someone pushed to the PR while the factory revised it. Release (the PR is kept) and put `factory:changes-requested` back |

**Still `factory:in-progress`, though its run has ended?** GitHub did not take the last label. `factory status` lists the issue
under "Ended, and GitHub does not show it yet". The loop's next check puts the label on, and so does the next `factory run` or
`factory batch start`. If it stays there, look at GitHub's status, and whether `gh auth status` is signed in with
access to the repository. An entry that stays although GitHub answers has no proof that the issue is still that run's:
look at the issue, then `factory release N`, which keeps no work, or change the label yourself.

## Run it again

**Continue it.** What the hand-back saved is used by the next run:
[answer](running.md#when-an-issue-needs-you-answering), or put
`factory:ready-to-implement` back when nothing has to be decided. A run that cannot go on
comments why, keeps what was saved, and leaves the issue in `factory:needs-info`:

| Reason | What it means, and what to do |
|---|---|
| `no_answer` | The agent had asked something, the label is back, and nobody in `ALLOWED_AUTHORS` has answered since its last question. Answer. The comment says so when an answer was left out because someone else edited it, or because it was the agent's and `AGENT_ANSWERS` is off here, or the question is [about the spec](running.md#when-the-spec-is-the-cause), which only a person answers |
| `worktree_changed` | The worktree is not as the hand-back left it: files changed, or other commits. Undo that (the comment says what), then put the label back. Also when a deleted worktree cannot be made again from its branch |
| `setup_failed` | The worktree was deleted, and installing its dependencies again failed. Fix the cause, then put the label back |
| `approval_missing` | A bug's fix: the label was put back by someone who is not in `ALLOWED_AUTHORS`. One of them puts it back. Or the saved root cause is not the one last shown on the issue, or its comment was deleted or edited by someone else: start over |
| `branch_gone` | The local branch with the work was deleted. Only starting over is left (an investigation does that by itself) |
| `saved_work_invalid` | `SAVED_WORK=remote`: the work on origin does not pass the [checks](security.md#saved-work-on-origin), for example because the factory's last comment on it does not name it, someone else edited or deleted a comment since, or the base branch was rewritten. The machine that saved it can still continue it, after a comment by one of `ALLOWED_AUTHORS` when it says so. When that machine uses another GitHub account, add it to `ALLOWED_AUTHORS` here |
| `other_origin` | `SAVED_WORK=remote`: `origin` does not push to the repository that GitHub reports, or its address is an SSH host alias, so this machine claims nothing there ([why](security.md#saved-work-on-origin)). Set the real address with `git remote set-url origin`, then put the label back |
| `saved_files` | `SAVED_WORK=remote`: this machine could not put the uncommitted files back as they were, for example because of a git filter or line endings. Nothing was claimed. Fix that, or put the label back and let another machine continue it |
| `content_changed` | The issue has another approved content than the one this work was built from. Start over to build it |

A worktree that was deleted is made again from the branch; what was not committed is lost
then, and the agent is told. The work is saved on the machine that ran the issue, so
another machine cannot continue it, unless both have
[`SAVED_WORK=remote`](running.md#continuing-on-another-machine). Then the uncommitted changes come
back too.

**Start over.** This deletes the work and the saved state, and the next run starts without
your earlier answers; the confirmation says how many commits are lost:

```bash
factory release 42             # remove worktree, branch and saved state; back to ready
factory release 42 --to info   # or leave it in needs-info
```

It is the only way on for an issue whose hand-back saved nothing: the comment then says
"Retry after fixing the cause". That is so for a review round, a run stopped before
anything was built, and features and fixes handed back by version 4.0.1 or older.

If the issue has an open PR (a review run was handed back), release keeps the branch and
the PR, removes only the local worktree, and puts the issue back to
`factory:human-review`.

Then `/factory:run 42`.

## Denied tool calls

A log line `denied tool calls` means an agent needed a command it is not allowed to run.
For read access to a production system, use `/factory:init`
([read-only tools](configuration.md#read-only-tools)). For an ordinary working command (a build tool,
for example), copy the kit's `settings/implementer.json` (`factory status --paths` prints
the kit) to `settings/` in the repository's data folder and widen it there. `/factory:improve` points these out from the history. When a run is handed back, `missing` in its
`run.json` lists what it did not have, and `factory stats` counts it.

## Claude Code did not start

The run, or `factory batch start`, says `Claude Code did not start: <reason>` and nothing
is claimed: the issue stays ready.

- **Sign-in or usage limit:** run `claude` in a terminal, sign in again or wait for the
  limit, then retry.
- **"Cannot be launched inside another Claude Code session":** start the batch from a
  terminal with `factory batch start ...` and keep using the Claude
  session for status and results. See [running.md](running.md#starting-from-inside-a-claude-session).

To skip this check, set `CLAUDE_PREFLIGHT=false`.

## The run refused to start

| Message | Meaning |
|---|---|
| Decisions waiting reached the limit (exit 3) | Review PRs, approve root causes or answer questions first, or raise `MAX_REVIEW`. Review changes and answered issues still run |
| `ALLOWED_AUTHORS` names nobody else | `FACTORY_ACCOUNT` is set, and that account decides nothing: name the people in `ALLOWED_AUTHORS` |
| Not in `ALLOWED_AUTHORS` | The issue was written or edited by someone else. Add them to `ALLOWED_AUTHORS` if you trust them |
| Gates not green on the base branch (exit 5) | Fix the main branch first; `factory gates full` shows what fails |
| `cannot continue` (exit 6) | Saved work that cannot go on: [the reasons](#run-it-again) |
| Setup left files behind (exit 5) | Commit the lockfile, ignore build output |
| Preflight failed (exit 5) | A read-only tool's login expired, for example `aws sso login` |
| `reviewer settings: ...` (exit 5) | A name in `REVIEWERS` has no script, is given twice, is `verifier` or is not a valid name, or a number is wrong (`VERIFIER_ROUNDS` too, also without reviewers). Correct it in the hub's `config.conf`; `factory status --paths` shows where each reviewer comes from |
| Already claimed (exit 4) | Another run or machine holds the issue. A lock left by a run that was killed is taken over by the next run that continues saved work, once that process and everything it started are gone. For an issue without saved work, or a lock that does not say whose it is (from an older version), `factory release N` removes it, with the work. With `SAVED_WORK=remote`, a claim of a machine that is gone: `factory release N --claim` |
| Waits for the tasks it depends on (exit 8) | Its task contract depends on a task without a pull request yet, closed, or merged into another factory branch. Nothing was claimed; it runs once that PR opens ([stacked PRs](running.md#dependent-tasks-and-stacked-pull-requests)) |
| The task contract is not valid | `factory plan validate` on the plan names the problem; fix it, then create the issue again |
| Not set up for the factory | Run `/factory:init` in the repository ([below](#not-set-up-or-registered-at-another-checkout)) |
| `factory:changes-requested` not applied by someone in `ALLOWED_AUTHORS` | Only allowed people can ask the factory to revise; apply the label yourself |
| No open pull request | The PR was merged or closed; nothing to revise |
| No review comments to address | Comment on the PR first; only comments after the last handover count, from the reviewers `REVIEW_COMMENTS_FROM` allows. The label goes back to `factory:human-review` |
| A pull request the factory did not open | The number given is a PR whose branch is not `factory/feat-N` or `factory/fix-N` |

## A run in a container does not start, or misses something

With [`RUN_IN=container`](linux-docker.md#each-run-in-a-container), before anything is claimed:

| The log says | What to do |
|---|---|
| `the container engine does not answer` | Start Docker or OrbStack |
| `the engine has no image` | Build the one that `RUN_IMAGE` names: a run pulls none |
| `lacks ...` | Add it to the image, and build that again |
| `no sign-in for Claude Code` | `claude setup-token`, and its token as `CLAUDE_CODE_OAUTH_TOKEN` where the factory starts. The loop must be started again to see it |

Later, a command of your project fails that works on your machine:

- **It cannot reach a host:** the end of the log names what the network refused. Add it to `NETWORK_ALLOW`.
- **It is not there:** build an image on top of `factory-kit` with it
  ([your project's own tools](linux-docker.md#your-projects-own-tools)).
- **It was killed** (exit 137): raise `RUN_MEMORY`.

## A reviewer did not review

The PR says so under [**Still open**](running.md#what-is-still-open-in-a-pull-request), with the reason, and so does the run's log. The run went on without it.

| Reason | What to do |
|---|---|
| `codex is not installed`, or a sign-in error | Install Codex, or run `codex login`, on the machine that builds. When only the loop does not find it, close the session that runs the loop and start it again from a shell that does: the loop has that session's `PATH` |
| A usage limit | Wait for it to reset. No run waits for Codex |
| `timed out after 30 min` | Raise `REVIEWER_TIMEOUT`, or split work into smaller issues |
| `its result was not valid` | The reviewer did not answer in [the format asked for](configuration.md#a-reviewer-of-your-own): see `reviewers/<pass>/<name>.json` in the run folder |
| `the side worktree could not be made`, or `the setup of the side worktree failed` | Only `claude`: it works in [a second copy of the code](configuration.md#the-reviewer-claude). `reviewers/<pass>/side-setup.log` in the run folder says what went wrong, such as a full disk or a failed install |
| `it changed the worktree` | Some reviewer of that pass left files or a commit. With a script of your own, write scratch files elsewhere |
| `the worktree of the run changed during the pass` | The same, in a pass in which `claude` ran code in its second copy: that code, or another reviewer, changed the worktree of the run. The runner put it back |

What the reviewer printed is in `runs/<run-id>/reviewers/<pass>/<name>.log`.

## The tester could not check

The PR's **Tried in the running app** section says why. That never stops a run.

| Reason | What to do |
|---|---|
| `the app does not start (...)` | It does not start on the base branch either. Try `factory app` in your checkout: it shows what the app prints. A new worktree has no `.env` and no seeded database: let `SETUP_CMD` or the start command make them |
| `it ended with exit code 0` | The start command left the app in the background: it has to stay in the foreground |
| `it was not ready after 120 s` | It does not listen on `$PORT`, or `APP_READY_CMD` never gives 0. Raise `APP_READY_TIMEOUT` for a slow start |
| It says that a tool is missing | Grant it in `TESTER_TOOLS`. The run's log names the denied calls |
| No pictures, or `the pictures stay on this machine: ...` in the log | The reason stands behind it. They need a tool in `TESTER_TOOLS` that takes them, and [`PR_PICTURES=true` in a private repository](configuration.md#pictures) |
| `the tester did not end within ...` | Raise `TESTER_TIMEOUT`, or give the skill a shorter way through the app |
| It cannot sign in, or finds no data | Say in `.claude/skills/verify/SKILL.md` which test account and data there is |

What the app printed is in `runs/<run-id>/tester/<n>/app.log`, the whole report in `report.json`
next to it. A run that ends at once with `tester_config` has a wrong `TESTER` or `TESTER_TOOLS`.

## QA did not test a pull request

| What it says | What to do |
|---|---|
| `DEV cannot be used: QA_CHECK_CMD ended with ...` | DEV is away, or the command is wrong: run it yourself. The same `factory qa --run` goes on afterwards |
| `Not on DEV: ...` | Deploy the base branch, then run `/factory:qa` again |
| A call was refused, or a tool is missing | Look at `QA_TOOLS` and `QA_HOSTS`. The sign-in page is often on another host: add it. AWS has only [calls that read](security.md#qa-on-dev) |
| `GitHub did not show ...` | Run it again. Nothing was left out silently |
| It cannot sign in | Say in `.claude/skills/verify-dev/SKILL.md` how, and look whether the names in `qa.env` are those in the skill |
| `it did not end within ...` | Raise `QA_TIMEOUT`, or give the skill a shorter way |
| `it was stopped half way, and trying again would repeat what costs money` | Discard the session and run `/factory:qa` again when it may be done again |
| `has results that were not posted` | `factory qa --post ID`, or `--discard ID` |
| A merged pull request is not taken | It has a QA label already, was merged before the starting point, or is not yours: name its number |

Everything is in `qa/<session>/` in the data folder: `qa.log`, and `results/<PR>/` with what each session was told and answered.

## Creating the issue was refused

`factory-feature` or `factory-bug` stops before creating anything:

| Message | Fix |
|---|---|
| `the report needs a filled-in '<section>' section` | Fill in that section of the bug report. Sections whose guidance comment starts with `required:` in `bug-report.md` must have content |
| `... must contain the line {{SPEC}} exactly once` (or `HANDOFF`, `PLAN`, `BUG_REPORT`) | A template override in `templates/` of the repository's data folder lost a placeholder. Copy the kit's file again and redo your change |
| `... contains a factory marker comment` | Remove `<!-- factory-... -->` lines from the spec, plan, report or template; the scripts add the markers |
| `issue body is N bytes` | GitHub allows about 65 KB. Split the work into smaller issues |

## Not set up, or registered at another checkout

`factory status --check` says why, in one line:

| Message | Fix |
|---|---|
| `not set up: run /factory:init ...` | Run `/factory:init` in Claude Code in the repository (or `factory init`) |
| `... is registered at <path>` | Another clone of the same repository is set up on this machine. Work from that one, or run `factory init --relink` here to move the registration (the other clone then stops working with the factory). Linked worktrees of the registered checkout always work |
| `has no usable 'origin' remote` | The factory names a repository's data after its `origin` remote (`owner__repo`): add it with `git remote add origin ...` |
| `not inside a git repository` | Run the command from inside a checkout |

## The factory commands are missing in Claude Code

`/factory:new` and the others do not appear:

- `claude plugin list` must show `factory@factory-kit` as enabled. If not:
  `claude plugin install factory@factory-kit`.
- After an install or update in a terminal, run `/reload-plugins` in the open session, or
  start a new one.
- `/plugin` opens Claude Code's plugin panel; its **Errors** tab names anything that failed
  to load.

## The terminal command cannot find the plugin

`factory: the factory plugin is not installed` (exit 3), while Claude Code shows the
plugin:

- The terminal command reads Claude Code's install record,
  `~/.claude/plugins/installed_plugins.json` (or under `CLAUDE_CONFIG_DIR`). If you moved
  Claude Code's folder, set `CLAUDE_CONFIG_DIR` in the shell too.
- For a development clone, point it there: `FACTORY_KIT_DIR=~/src/factory-kit factory ...`.
- `factory` itself is missing: `/factory:init` (or `factory init`) copies it to
  `~/.factory-hub/bin`; add that folder to `PATH` in your shell profile.

## Two plugins named factory

If another marketplace also has a plugin named `factory`, Claude Code loads one of them
and `/plugin` reports the conflict. `claude plugin list` shows which marketplace each
comes from; disable the other one, or install this one only.

## Superpowers is missing or loads twice

The factory depends on `superpowers@claude-plugins-official`; `factory status` shows the
version it uses on its first line.

- **`superpowers NOT FOUND`**, or a run logs `superpowers not found`: install it with
  `claude plugin install superpowers@claude-plugins-official` (add the marketplace first
  with `claude plugin marketplace add anthropics/claude-plugins-official` if Claude Code
  says it is unknown), then `/reload-plugins`. Re-running `claude plugin install
  factory@factory-kit` also installs a missing dependency.
- **The factory is disabled with a dependency error** in `/plugin`'s **Errors** tab:
  superpowers was disabled or uninstalled. Enable or install it as above.
- **Every superpowers skill appears twice**, and runs log `installed from several
  marketplaces`: superpowers is installed from its own marketplace as well. Keep the
  official copy: `claude plugin uninstall superpowers@superpowers-marketplace`.
- **An older superpowers than on GitHub**: the official marketplace pins each plugin to a
  commit and moves it forward on its own schedule; Claude Code updates it automatically
  (auto-update is on for that marketplace). The factory uses whichever version is
  installed.

## The loop does not start anything

`factory loop status` says why, in its last check:

- **`waiting for you: N decisions`**: PRs, root causes and questions waiting reached
  `MAX_REVIEW`. Review and answer them; that is the point.
- **`waiting for a free slot`**: `WATCH_MAX_ACTIVE` batches or reviews already run on this
  machine, possibly in another repository. One AI review may still start.
- **`could not start: GitHub did not take the new names of the labels`**: after an update the labels get new names on GitHub first. The
  next check tries again. Look whether your `gh` account may change labels there.
- **`PAUSED`**: by you (`factory loop pause`, `factory loop stop --all` or `factory stop`),
  or at a Claude usage limit until it resets. `factory loop resume` (or `factory loop
  start` in a repository) starts it again.
- **`budget`**: the last 24 hours cost more than `MAX_COST_PER_DAY`.
- **`not watched`**: the loop is off in that repository: `/factory:loop start` there.
- **`idle` with ready issues**: they wait for a task they depend on (no pull request for it
  yet), or another run or machine holds them (their branch is on origin and nothing is
  saved here, or they are locked). `factory run N` says which one.
- **`idle; the routine X waits`**: a [routine](running.md#routines-looking-for-work) is due, and a slot, the budget
  or your open decisions hold it back. One that you turned on and that never runs: `factory routines` says
  whether it stopped because its text changed.
- **`cannot read` a checkout:** on macOS, the app that runs the loop (your terminal) may not
  open that folder. Allow it in System Settings, Privacy & Security, Files and Folders, and
  open the app again. If the checkout has moved, run `factory init --relink` in the new place.
- **`NOT RUNNING`**: the loop is on in that repository, but the session or terminal that made
  its checks is closed. `/factory:loop start` in Claude Code there, or `factory loop run` in a
  terminal, starts it again.
- **`CHECKS STOPPED`**, also told once as "the loop has stopped": no check has ended for too long. With
  a pid, its process hangs, or a check takes longer than `WATCH_STALE_AFTER`: look at the log, then end
  that process and start the loop again. Without one, as for `NOT RUNNING`.
- **No check for a long time** though it runs: the machine slept (the missed check comes when it
  wakes), or a check fails: `~/.factory-hub/watch/watch.log` says why.

## A pull request stays in the AI review

`factory:ai-review` means that the loop reviews it, or will ([the AI review](running.md#the-ai-review)).

- **"waits for the AI review, no loop runs here"** in `factory status`: `/factory:loop start` in that repository. Or put
  `factory:human-review` on and review it yourself.
- **Another review runs**, the daily budget is reached, or the loop is paused: `factory loop status` says so.
- **You put the label on, and nothing happens:** only the label of someone in `ALLOWED_AUTHORS` counts.
- **You hold it:** a review from `/factory:code-review` that you neither posted nor discarded holds the PR for two hours.
- **The review fails:** after three tries on one commit the PR comes to you and says **Not reviewed by AI**. Why is in the log of the review,
  `reviews/<id>/review.log` in the data folder. Put `factory:ai-review` back to try again.
- **A machine with an older version** does not know the new label names: update every machine.
- **The old labels came back** (`factory:awaiting-review`, `factory:review-requested`): an older version made them again. Update it, then
  delete the file `labels-named` in the data folder of the repository: the next check of the loop moves them again.

## The steward did nothing on a pull request

`factory steward --dry-run` says what it finds on each PR, and `steward.log` in the repository's data folder what
the loop did.

- **`STEWARD is off`**: set `STEWARD=true` in the hub's `config.conf`.
- **"@x is reviewing it: waits"**: someone reviewed or commented since the last push. Request changes to let it go on.
- **"@x approved it: waits"**, or **"it is set to merge by itself"**: a push would change what was approved, or go in unseen. Request
  changes, dismiss the approval, or turn auto-merge off.
- **"its checks still run"**: it waits for all of them; one that has been pending for 6 hours is ignored.
- **"this commit had its round"**: it was tried once and nothing was pushed. `factory steward N` tries again.
- **"STEWARD_ROUNDS (3) is reached"**: the PR needs you, or a higher limit.
- **The PR is not listed**: its issue must be in `factory:human-review` (the steward waits while the AI reviews), without a run or a request on it.
- **The PR says "could not start here"** (`conflict_for_human`): the conflict is in protected files, locked
  tests or files that decide the checks, or the base changed the spec that the work was built on.
- **A run ended as `called_off`**: when it started or was about to push, the PR was merged, closed, pushed to, ready,
  or under review. Nothing was pushed.

## A stacked PR was not moved

`factory restack --dry-run` says what it would do with each stacked PR, and
`restack.log` in the repository's data folder what the loop did.

- **"conflicts moving onto ..."**: replaying its commits onto the new base conflicts, so
  nothing was pushed and the PR has one comment naming the files. Rebase it by hand
  (`git rebase --onto <new base> <old base>`; the old base is `base_sha` in the PR's
  factory marker), or close it and run its issue again.
- **"its branch moved on origin meanwhile"**: someone pushed to it; the lease protected
  that push. The next restack tries again.
- **"merged into ..., not the trunk"**: the PR it builds on was merged into another factory
  branch; merge that one first.
- **"These changes never reached the trunk"** on a merged PR: it was merged into its base
  branch after that branch's own PR had merged. Open a new PR from its branch to the
  trunk, or cherry-pick its commits. Merge stacks from the bottom up.
- **Gates not green after a move:** `factory:verified` was removed; the PR comment shows
  the gates line. Look before merging.

## Gates MISCONFIGURED on Go, Rust or Python

The language is detected from the repository's root (`go.mod`, `Cargo.toml`,
`pyproject.toml`); a root with `package.json` as well is Node. Set `LANGUAGE` if the
detection is wrong, and set the commands your CI runs: `/factory:init` writes them into
`.factory/config.conf`, and `factory gates full` must end with `status=GREEN`
([languages](configuration.md#languages)). Python needs `ruff` and `pytest` installed (or
`uv`/`poetry` with a lockfile).

## A code review was read only

The review says why, in its last line. A PR is checked out and run only when its author
is in `ALLOWED_AUTHORS`, it comes from a branch of this repository (not a fork), and
`CODE_REVIEW_RUN_CODE` is not `never` and `RUN_IN` is `host`. A read-only review is still a full review of the
code; it just cannot run the tests, and says where running them would settle a doubt.

## A code review says the pull request is already being reviewed

`/factory:code-review` holds a pull request while it waits for your answer, for two hours
at most. If that session is gone, run `/factory:code-review N` again: it replaces the
review that waits. `factory code-review --discard <review id>` ends it too; the id is in
the message.

## Codex did not take part in a code review

The review says why in one line and goes on with Claude alone. `status=off`: set
`CODE_REVIEW_CODEX=true` in your own config (`~/.factory-hub/repos/<owner__repo>/config.conf`),
not in the repository's. `not installed`: install the Codex CLI and sign in. Anything
else is the last line Codex printed (a usage limit, for one); its whole output is in
`reviews/<id>/codex.log` in the data folder.

## Node 22.18 or later is required

The factory is written in TypeScript, which Node runs directly since 22.18. `node --version` says
which one you have; on macOS `brew upgrade node` gets a newer one. The loop runs outside your
terminal, so with a version manager (nvm, fnm, asdf) make that version the default one, then run
`/factory:loop start` again.
