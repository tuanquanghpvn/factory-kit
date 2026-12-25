# Running the factory

Name the issues to build, once, with `/factory:run 12 14`, or let the factory take whatever is
ready with `/factory:loop start`. Either way the work runs in the background, apart from any
session: keep working, or close it. `/factory:status` shows what runs and what needs you.

## Contents

- [Labels](#labels)
- [Issues and task contracts](#issues-and-task-contracts)
- [From a Claude session: `/factory:run`](#from-a-claude-session-factoryrun)
- [From a terminal: `factory loop`, `factory batch` and `factory run`](#from-a-terminal-factory-loop-factory-batch-and-factory-run)
- [How a batch behaves](#how-a-batch-behaves)
- [What takes the time in a run](#what-takes-the-time-in-a-run)
- [When an issue needs you: answering](#when-an-issue-needs-you-answering)
- [Approving the cause of a bug](#approving-the-cause-of-a-bug)
- [Goals](#goals)
- [Projects: from an idea to milestones](#projects-from-an-idea-to-milestones)
- [Asking for changes on a pull request](#asking-for-changes-on-a-pull-request)
- [The steward: a pull request stays ready](#the-steward-a-pull-request-stays-ready)
- [The loop: working by itself](#the-loop-working-by-itself)
- [The desk: every repository in one conversation](#the-desk-every-repository-in-one-conversation)
- [Routines: looking for work](#routines-looking-for-work)
- [Dependent tasks and stacked pull requests](#dependent-tasks-and-stacked-pull-requests)
- [Code review: `/factory:code-review`](#code-review-factorycode-review)
- [Budgets and Claude usage limits](#budgets-and-claude-usage-limits)
- [Notifications](#notifications)
- [Stopping](#stopping)
- [Starting from inside a Claude session](#starting-from-inside-a-claude-session)
- [History and improving](#history-and-improving)
- [What was too hard](#what-was-too-hard)
- [A GitHub account for the factory](#a-github-account-for-the-factory)
- [Several machines](#several-machines)

## Labels

An issue has one state label at a time (a round of the steward goes beside `factory:awaiting-review`), plus `factory:feature`,
`factory:bug` or `factory:goal`. You can
steer the factory with them from GitHub, even on a phone: with the [loop](#the-loop-working-by-itself)
on, the machine that builds picks them up by itself.

| Label | Means | Set by |
|---|---|---|
| `factory:ready-to-implement` | Allowed to run: its next phase, or on from where it stopped. On an issue of [the factory's account](#a-github-account-for-the-factory), your approval | `/factory:new`, you, `factory batch answer`, or the runner at a usage limit |
| `factory:in-progress` | A run holds this issue | the runner |
| `factory:fix-review` | Bug: root cause posted, waiting for your approval. [Goal](#goals): the same for its new measurement | the runner, after that phase |
| `factory:awaiting-review` | Draft PR open, your turn | the runner, on success |
| `factory:changes-requested` | You reviewed the PR; the factory addresses your comments | you (or `/factory:run`, when you ask) |
| `factory:steward` | Beside `factory:awaiting-review`: the PR conflicts with its base, or a check fails because of it, and the factory [repairs it next](#the-steward-a-pull-request-stays-ready). Only with `STEWARD=true` | `factory steward` |
| `factory:needs-info` | Handed back to you, with a comment saying why and what it needs from you. [Answer](#when-an-issue-needs-you-answering), and the same work continues | the runner, when it stops or cannot continue |
| `factory:proposed` | A [routine](#routines-looking-for-work) proposes this and waits for you. A bug: put `factory:ready-to-implement` on. A feature or a goal: `/factory:new N`. Or close it, and it is not proposed again. It stays on beside the state label | the runner |
| `factory:project` | The document of a [project](#projects-from-an-idea-to-milestones), with its milestones. Never built itself | `/factory:new` |
| `factory:too-hard` | The factory gave this up once ([what was too hard](#what-was-too-hard)). It stays on beside the state label and changes nothing | the runner |
| `factory:verified` (on the PR) | Passed the deterministic checks and the verifier | the runner |
| `factory:review-requested` (on any PR) | Review this PR ([code review](#code-review-factorycode-review)); removed once the review is posted | you, or anyone in `ALLOWED_AUTHORS` |

- **What waits for you holds back new work.** Draft PRs, root causes, measurements and open questions count; at
  `MAX_REVIEW` (8) nothing new starts. Changes you asked for and issues you answered still run.
- **An answer continues the work, a release starts over** ([answering](#when-an-issue-needs-you-answering)).
- **The issue closes when you merge**, because the PR says `Closes #N`.

## Issues and task contracts

`/factory:new` writes the issue with you. A hash pins the approved text: an issue edited afterwards
is refused, so change the plan and create it again.

**The task contract** is the checkable part, in a plan document of the repository
(`docs/plans/<workstream>.md`). The format is
[software-factory's](https://github.com/PaddyMc/software-factory):

```yaml
- id: export-t01
  goal: "CSV export of the reports table"
  spec_refs: ["docs/specs/export.md#csv"]
  depends_on: []
  non_goals: ["Excel export"]
  acceptance:
    - "GET /reports.csv returns text/csv with a header row"
  verification: ["npm test -- test/export.test.ts"]
  risk: low
```

These eight keys are required; `scope`, `invariants` and `edge_cases` are optional.
`factory plan validate` checks them, and refuses a verification command that reaches outside the
worktree (`gh`, `git push`, `curl`, `ssh`, `sudo`...). In a run:

- the agent and the verifier are bound by the goal, the acceptance criteria and the non-goals;
- the runner runs each `verification` command itself, after green gates, and needs exit 0;
- `depends_on` decides the order ([stacked pull requests](#dependent-tasks-and-stacked-pull-requests)).

**Existing tests that may change.** A run may add tests, never change, rename or delete an existing
one, because agents like to change assertions to match wrong code. Where the work must change some,
the issue lists them with the reason, and you approve that list with the rest:

```markdown
- `src/api/legacy.test.ts`: delete, covers only the removed legacy API
- `test/config.test.ts`: the expected default page size goes from 10 to 20
```

Only those files open up, only for the agent that writes the code, and only as far as the reason
goes; the verifier checks that, and the PR lists them. Without such a line the agent stops and asks,
and your [answer](#when-an-issue-needs-you-answering) can allow it.

**Files that decide the checks** follow the same rule and use the same list: an existing `package.json`
script, or lint, type and test configuration ([`CHECK_GLOBS`](configuration.md#settings)). A line
such as ``- `package.json`: the test script also runs the e2e folder`` allows it. Adding a dependency
needs no permission.

**The templates** (`templates/issue-feature.md`, `issue-bug.md`, `issue-goal.md`, `bug-report.md`) decide the layout,
and a repository can [override](configuration.md#per-repository-overrides) them. `{{HANDOFF}}`,
`{{SPEC}}` and `{{PLAN}}`, `{{BUG_REPORT}}`, or `{{GOAL}}`, must each stay once on a line of their own.
`{{OVERVIEW}}` and `{{AT_A_GLANCE}}` are optional: the scripts fill them in, and they are outside
the hash. A new issue has two parts: the top is for people (the overview given with `--overview`,
an "At a glance" summary, and what happens next), and under "For the factory" the marked blocks the
factory reads, collapsed in one `<details>`. Old issues and old override templates keep working.

## From a Claude session: `/factory:run`

The session checks the issues, starts the batch, [asks you](#when-an-issue-needs-you-answering)
when an issue needs you, and summarizes the results when the batch ends. If you close the
session, the batch keeps running and questions stay on their issues; ask `/factory:status`
in any later session, or `/factory:run` to answer.

| You say | Claude runs |
|---|---|
| `/factory:run` | `factory-status`, `factory-batch status` and `factory-batch questions`: shows open questions first, then proposes what to run and waits for you |
| "12: semicolon" | `factory-batch answer 12` with your words: the issue continues where it stopped |
| "Run 12 and 14" | `factory-run --dry-run` on each, then `factory-batch start 12 14` |
| "Run everything ready" | Points to `/factory:loop start`; for one pass only, `factory-batch start --all` |
| "Two at a time" | `factory-batch start 12 14 --parallel 2` |
| "Add 15" | `factory-batch add 15` |
| "Address the comments on 57" | `factory-batch review 57`: 57 may be the PR or the issue; labels the issue `factory:changes-requested` and runs it |

Progress is `/factory:status` ("how is it going?", "what is 12 doing?"): the runner's step
for each issue, 3 worktree, 4 claim, 5 and 6 bug investigation or the measurement of a goal, and its checks, 7
implementer or fixer, or the attempts at a goal, 8 deterministic checks, 9 fresh verifier, 10 draft PR. The number
after the dot is the round (`8.2` = checks, round 2). With
[independent reviewers](configuration.md#independent-reviewers), `8b.2 reviewers (pass 1/3)`
comes between checks and verifier; `(the last fixes)` is the one more pass after those. With
[the tester](configuration.md#the-tester), `8c.1 tester` is the last step before the verifier.

## From a terminal: `factory loop`, `factory batch` and `factory run`

```bash
factory loop start                    # the loop is on in this repository
factory loop run                      # make the checks here, while this terminal is open
factory loop stop [--now] [--all]     # stop here (running issues finish, or --now); --all: everywhere
factory loop status                   # on or off, who runs it, paused, the last check
factory loop wait                     # block until an issue needs you, or the loop is off here

factory batch start --all             # one pass: every ready issue, one at a time, then it stops
factory batch start 12 14 --parallel 2
factory batch status                  # running: issue, step, time; queue; results
factory batch wait [--question]       # block until the batch ends (or an issue needs you)
factory batch questions               # what waits for your answer
factory batch answer 12 "semicolon"   # answer issue 12: its work continues, next in line
factory batch log 12
factory batch review 57               # you reviewed PR 57 (or issue 57): address the comments
factory batch review 57 "Name it product."   # the same, with your words on the PR first
factory batch approve 12              # show the root cause or measurement that waits; with --seen CODE: approve it
factory stop [--now]                  # = factory loop stop --all [--now]

factory run                           # one issue, in the foreground: the oldest ready one
factory run 12                        # ... or this one
factory run --dry-run 12              # check the issue, change nothing

factory status --all [--json]         # every repository of the hub: what needs you, runs, is held
factory batch answer 12 "semicolon" --repo me/shop    # any of these for another repository

factory restack [--dry-run]           # stacked PRs whose base moved or merged (the loop does it too)
factory steward [--dry-run] [57]      # with STEWARD=true: PRs with a conflict or a failed check (the loop does it too)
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
  runs (a root cause you approve, an answered question).
- **Work in flight goes first.** The order is: issues whose PR you asked changes on
  (`factory:changes-requested`) or that the steward has to repair, then saved work that is ready again (an answered issue, a
  feature stopped by a usage limit), then new issues, each oldest first. An issue answered
  with `factory batch answer` goes to the front of the queue. `MAX_REVIEW` does not hold
  work in flight back, also when it stands behind a new issue that is held.
- **Each issue is tried once per batch**, except one that came back to you and is ready
  again: an approved root cause, an answered question, a PR to revise.
- **It stops starting new issues** when the decisions waiting for you (draft PRs, root
  causes, open questions) reach `MAX_REVIEW`, counting the runs in flight, so parallel runs
  can't overshoot. It stops altogether when the base branch is red, setup fails or a reviewer
  setting is wrong, since every issue would fail the same way.
- **It checks Claude Code once** when it starts: if Claude Code doesn't start, nothing is
  started or claimed and the reason is shown.
- **Tasks that depend on others wait.** An issue whose task contract depends on a task
  without a pull request yet is skipped, and taken as soon as that PR opens (it is then
  [stacked](#dependent-tasks-and-stacked-pull-requests) on it). `factory run N` on such an
  issue exits 8 and claims nothing.
- **One batch at a time per repository.** State lives in `batch/` in the repository's data folder. A batch keeps the plugin version it started with, even if the plugin updates while it runs.

## What takes the time in a run

A run takes minutes, not seconds, and most of them are not the factory's own: the agents think, and your
project's checks run. The log of a run (`factory batch log N`) shows each step as it starts.

| Part | When | To make it shorter |
|---|---|---|
| **The agents** | Writing the change, each round of fixes, the reviewers, the tester, the verifier | Smaller issues. `IMPLEMENT_EFFORT` and `VERIFY_EFFORT`; fewer `REVIEWER_ROUNDS` |
| **Your checks on the base branch** | Before a run starts, once for a commit: the next runs from the same commit with the same checks reuse a green result for a day (`BASELINE_REUSE`) | Nothing to do. `BASELINE_GATES=fast` checks less |
| **Your checks on the change** | After each round: types, lint, tests, then the new tests without the change | A faster test suite helps every round. `GATE_CMD_TEST` can name a quicker command that still tests everything |
| **A `pre-push` hook that repeats the checks** | At each push of the factory: the claim and the pull request | `PUSH_HOOKS=false` in the hub: the gates checked that very commit already. Not when the hook does something the push needs, such as Git LFS |
| **Waiting for the loop** | A ready issue is seen within `WATCH_LOOK` seconds (3), on whichever machine it was approved. It was up to `WATCH_INTERVAL` (300) | Nothing to do |
| **Several issues** | One after the other by default | `--parallel K`, and `WATCH_MAX_ACTIVE` for the loop, when your tests can run side by side |

## When an issue needs you: answering

When an agent needs a decision, or the runner stops a run (out of rounds, over a limit,
stopped by you), the issue goes to `factory:needs-info` with a comment: why it stopped and
what it needs from you. Where the work stopped is saved on this machine ([or for every
machine](#continuing-on-another-machine)). You answer, and
**the same work continues**: same branch and worktree, what is committed, and for a feature
or a fix the same Claude session when it still opens. An investigation continues in a fresh
session with its report and your answers.

There are three places to answer. They all end in the same comment on the issue, so the
issue keeps the record:

| Where | How |
|---|---|
| An open Claude session | `/factory:run` and `/factory:loop start` listen in the background: the session shows the question when it is asked, explains it if you want, and sends your words. It never answers for you. A later session: `/factory:run` shows open questions first |
| A terminal, on the machine that ran it | `factory batch questions` shows what waits; `factory batch answer 12 "semicolon"`. A longer text: `--file answer.md`, or `--file -` for standard input |
| GitHub, from anywhere | Comment on the issue, **then** put `factory:ready-to-implement` back. With the loop on it continues by itself, else with `/factory:run 12` |

What `factory batch answer` does: it posts the question, quoted, and your words exactly as
they are, puts `factory:ready-to-implement` back, and runs the issue next, in the running
batch or in a new one. When the running batch starts nothing more, it says so and the issue
stays ready. It refuses, and posts nothing, when the issue is closed or not waiting, its work was
saved nowhere, the text is empty or holds a factory marker or what looks like
a key or token, or your `gh` account is not in `ALLOWED_AUTHORS`.

**When another machine has the work** and did not [share it](#continuing-on-another-machine), the command posts the answer and the label and starts nothing: that
machine continues, with its loop or with `factory batch start N` there. `--by-agent` and `--test-change` are
refused then, since what they check is on that machine. To allow a test to change, write
[its line](#what-else-to-know) in the text. When that machine is still writing what it asks, the command
refuses: an answer to the question before would not count.

### Continuing on another machine

By default only the machine that ran an issue can continue it. With `SAVED_WORK=remote` in the hub's
`config.conf`, on each machine that takes part, a hand-back, a pause and a root cause that waits for
your approval also go to origin, uncommitted files included. Any of these machines continues the
issue once it is ready again: its loop picks it up, or `/factory:run 12`, or `factory batch answer 12`
there. It gets the same commits and uncommitted files, your answers, and a fresh Claude session with
the reason and the summary of the one before.

- **One machine at a time.** A run claims the work on origin before it goes on. Of two that try at
  once one gets it; the other stops with exit 4 and changes nothing.
- **The machine that had it before** notices with its next check that the work went on elsewhere, and
  removes its own copy (worktree, branch, saved state) when that is exactly what it had shared.
  When you changed something there since, it is kept and the issue is left to the others; the log says
  what to do. With `RUN_IN=container` its files are [put aside](linux-docker.md#what-is-different) instead. When the work is only gone from origin, and no comment or pull request says why, the copy stays and
  continues here.
- **Files that only one machine's git ignores**, by its `core.excludesFile` or `.git/info/exclude` and not by a
  `.gitignore`, are not shared. The comment names them, and as long as one is there that machine keeps its copy.
- **When someone outside `ALLOWED_AUTHORS` edited or deleted what the factory said**, no machine goes on: it could have
  been the release. If it was not, someone in `ALLOWED_AUTHORS` writes the comment that the refusal shows, and the machine
  that has the work continues it.
- **Work that may not leave the machine**, for example with a `.env` that git does not ignore, stays
  there as before, and so does every [goal](#goals), whose numbers are those of its machine. The comment on the issue
  says why.
- **A machine that is gone** can still hold the claim. `factory release 12 --claim` frees the work as it
  was when it was saved; what that machine did after it is not in it.
- It is removed from origin when the pull request opens, and by `factory release 12`. Both say so in a comment
  on the issue, and from then on no copy of it continues anywhere.
- **All or nothing.** When the uncommitted files cannot be put back exactly as they were, the run stops before it
  claims anything, and the work stays on origin.

What is pushed, what is refused and what is checked: [saved work on
origin](security.md#saved-work-on-origin).

### What an answer changes

**What counts as an answer:** comments by people in `ALLOWED_AUTHORS`, from the first
hand-back on. For a bug's fix that is the first hand-back of its investigation, if there was
one, else the root cause. They are binding for the agent and for the verifier where they
answer something, over the spec, the plan, the task contract, the bug report or the goal. Stopped a
second time, the work still has your earlier answers. The draft PR lists them under
"Answered during the run". A comment that someone outside `ALLOWED_AUTHORS` edited
[does not count](security.md#who-can-make-the-factory-work).

### Answers by the agent

With `AGENT_ANSWERS=sourced` in the hub (default `off`), the agent of your conversation may answer a
question by itself, but only when the answer is written already:

```bash
factory batch answer 12 --by-agent --source "docs/PRODUCT.md: Amounts are rounded half up." "Half up."
```

- **The source** is `WHERE: QUOTE`. WHERE is `spec`, `plan`, `contract`, `bug` or `goal` (the approved text of this
  issue), a [principles document](configuration.md#principles-documents) as it is on the base branch, or `#N` (what someone in `ALLOWED_AUTHORS` wrote
  on issue N, without what they quoted). The command refuses when the quote is not there. Whether the
  answer follows from the quote is a judgment: the verifier looks at it, and so can you.
- **It is marked as the agent's** in the comment on the issue, and the draft PR lists it apart, under
  "Answered by the agent, not by a person", with the source and the quote.
- **It decides nothing.** It wins over nothing, allows no test to change, and approves neither a root
  cause, a measurement nor an issue. It is refused where there is no question of an agent (a budget, a limit, three
  failed fixes), for a fix whose root cause no person approved, and for an issue of
  [the factory's account](#a-github-account-for-the-factory) that is not approved.
- The machine that builds reads the setting too: where it is `off`, such an answer does not count.

### What else to know

**Without an answer.** After a question of an agent (`agent_blocked`), a feature or a fix
does not continue until there is one: the label alone brings a comment that says so. After
any other stop, putting the label back means "continue".

**An existing test that must change** can be allowed in the answer, in the form the issue
itself uses, on a line of its own:

```text
- `test/export.test.ts`: the separator is now a semicolon
```

`factory batch answer 12 --test-change "test/export.test.ts: the separator is now a
semicolon"` writes that line and checks it. It counts only in a comment after the first
hand-back of the feature or the fix (not of a bug's investigation), and not inside a code
fence or a quote; the log of the run says when one
in an allowed person's comment is ignored because it is too early or in a fence. A bug's
locked regression test, what measures a goal, protected paths and size limits cannot be allowed by an answer:
change the setting, narrow the work, or write a new issue.

**When it cannot continue** (the worktree changed, the approved text was edited, the branch
is gone), the run says why on the issue, changes nothing else, and the issue waits for you
again ([the reasons](troubleshooting.md#run-it-again)). Only the machine that ran the issue
can continue it, where worktree and Claude session are, unless the work is
[shared](#continuing-on-another-machine).

**When the draft PR is open already** (the run ended right after opening it), the next run
only does what was left, the labels and the cleanup, without an agent. What you write on the
issue by then is not in that PR: ask for it there, and put `factory:changes-requested` on the issue.

To hear about questions in a script or another session: `factory batch wait --question`
returns when one waits or the batch ends, `factory loop wait` when one waits or the loop is
off here (`--news`: also when anything else happens, as JSON). Both take `--seen RUN_ID` (repeatable) for questions you know already, and
`--timeout S`. They see a new question within seconds; one whose label arrived late on
GitHub, within about a minute.

## Approving the cause of a bug

A bug has two phases with a stop between them. First the factory writes a regression test that
fails on the code as it is, finds the cause, and posts it on the issue (`factory:fix-review`). It
changes no product code in this phase. Then it waits for you:

- **Approve:** put `factory:ready-to-implement` back. Someone in `ALLOWED_AUTHORS` must do it,
  after the cause was posted. Or `factory batch approve N`: it shows the cause and a code, and with
  `--seen CODE` approves exactly that text. It shows hidden HTML comments too. It refuses when the text changed since, when
  the root cause was edited (the fix gets the original), and when the issue was written or last edited by
  someone who is not in `ALLOWED_AUTHORS`.
- **Steer the fix:** comment on the issue first. Comments by `ALLOWED_AUTHORS` reach the fixer and
  rank above the report.
- **Reject:** close the issue, or `factory release N --to info`.

The fix then runs with the regression test locked. `BUG_FIX_REVIEW=auto` skips the stop for every
bug; the PR then says that no human reviewed the cause. A bug that cannot be reproduced comes back
to you with what was tried and what is missing.

## Goals

A goal is a number that should get better, by whatever way works: "make loading 10 times faster without users
noticing". `/factory:new` settles with you, in one issue (`factory:goal`) that you approve once and a hash pins:

| In the issue | |
|---|---|
| The number | What it is, the command that prints it alone on its last line, and the files that measure, with the data they read |
| Target | A number, or a factor such as `10x` of the first measurement; lower or higher is better |
| Noise | How many samples (5, their median counts) and which difference counts as none (5%, or how far the samples lie apart, when that is more) |
| What must not get worse | Commands that must pass for every attempt that stays, beside the gates |
| Locked | What measures, and the files that these commands name. What those files call in turn is not found: name it with `--check-file`. `--unlock` frees a file that a command names and that is the product itself |
| Limits | US dollars, attempts one after the other without progress (5), and changed lines of code of the whole pull request (instead of `MAX_CHANGED_LINES`) |

**The runner measures, never the agent.** It checks each commit out in a place of its own, sets it up, runs
what must not get worse, and takes the samples. No agent may change the locked files, and they are put back as you
approved them before each command and each sample, since these run code of the attempt. A locked folder then holds
what you approved and nothing else: let the setup write elsewhere, or lock the files instead of the folder. An attempt
may not add or change a script that a `package.json` runs at the install. The commands run as the gates do: on this
machine, without a GitHub sign-in and with `CHECK_TIMEOUT` each.

**The attempts.** Where the number stands is measured first. Then a fresh session makes one change, and gets
one more turn when the usual checks find something it can correct. When the change is better beyond the noise, what
stood before is measured again, so that a machine that was busy a moment ago is not taken for a gain. If it is
still better, it stays, as one commit with its numbers. Otherwise it is taken back, its patch stays in the folder of the run, and the
journal that the next session reads says what it was and why it went.

**Before it ends**, the state before any attempt and what stands are measured once more, one right after the other. The
numbers of the pull request come from this pair, and a factor such as `10x` is one of its first number. When the target is
not reached after all, the attempts go on.

**It ends** at the target, at the cost limit, or after so many attempts without progress. You get one draft pull
request that says what was reached, what more would take, and every attempt with its effect; to leave one out, revert its
commit. When nothing helped there is no pull request: the issue comes back to you with that table, and the label
`factory:ready-to-implement` asks for as many attempts again.

**Your repository cannot measure it yet?** Then writing the measurement is the first phase. The factory may only add
new files for it, tries it, and posts it with the first number (`factory:fix-review`). Read it, comment to steer the
attempts, and approve by putting `factory:ready-to-implement` back, or with `factory batch approve N`. No setting skips this: a number is worth as much
as what measures it.

- **Cost.** The goal's limit counts all its runs and only keeps the next attempt from starting: the one under way,
  the reviewers, the tester and the verifier come on top. `MAX_COST_PER_RUN` holds for each run as always. An attempt that
  goes over it is judged first; then the issue is handed back, and continues where it stands when you put the label back.
- **Interrupted** (a usage limit, a stop, a question): what stands is kept. The attempt that was not judged is taken
  back, and the next session gets it as a patch. A usage limit asks nothing of you, and no second approval.
- **Tests.** No new test is asked for, since behavior should stay as it is. Existing tests stay locked, as everywhere.
- **After the attempts** come the reviewers, the tester and the verifier as always. The verifier looks above all for a gain
  that is none: code that recognises the measurement, or work moved to where nobody measures. The number is measured again
  after every later change; one that costs all of the gain goes back to the agent.
- **A chart** of the attempts stands above their table when at least 3 of them gave a number ([pictures](configuration.md#pictures)).
- **When you ask for changes**, the number is measured before and after them, and the answer on the pull request
  shows both. The description gets the new number too, and both say when the target is missed now. A worse number does
  not stop your change, a command that must pass does.
- **[The steward](#the-steward-a-pull-request-stays-ready)** keeps the PR of a goal ready too, and its rounds measure as a review does, against
  the base as it is now. A round that leaves nothing of the gain is not pushed. What the base branch changed in the
  files that measure counts from the merge on; a conflict in one of them goes to you.
- **What this cannot stop.** The runner makes sure that the approved files measured the commit you get. It cannot know why
  that commit is faster: an attempt that recognises the measurement, or does less while it runs, gives a real
  number that means nothing. Only the verifier and you can find that, so read the change, not only the table.
- **Several machines.** Attempts are compared on one machine only, the one that began.

## Projects: from an idea to milestones

For something too large for one issue: an idea, a new product, a whole system. `/factory:new` asks what is unclear and
writes one document with the product, the architecture and milestones of [task
contracts](#issues-and-task-contracts). You approve it once, and it becomes a tracking issue (`factory:project`), pinned by a
hash. Nothing is built from that issue itself.

- **Milestone 0 is a skeleton** that runs from end to end with green gates. Every later one ends with something a person can use.
- **One milestone at a time.** When the one before is merged, the desk and `factory status` ask whether to go on or to
  adjust the plan. `/factory:new N`, with the number of the tracking issue, then plans the milestone against the code as it
  is, shows the list of its issues, and creates them on your yes. They are ordinary features: built, checked, stacked and
  reviewed as any other.
- **The last task of a milestone tries the whole.** It depends on all the others, and its acceptance criteria say what a person
  does from start to end; [the tester](configuration.md#the-tester) tries them in the running app.
- **When reality differs from the plan** (an issue was closed without a merge, or its work was merged into another branch), the project is stuck and asks. The session
  proposes another plan for the rest, and `factory project revise` puts the one you approve in place, with the reason as a
  comment. What is merged or being built keeps its contract, and a milestone that is merged gets no new tasks.
- **What counts as merged:** the pull request of the issue is on the issue's base branch, directly or through a stack. Work
  that you merged from a branch of your own counts when its pull request closes the issue ("Closes #14", into the default branch: GitHub links the two only there). **A revert after the
  merge is not noticed:** the task still counts as merged, so put the repair into a new task with `revise`.
- **No repository yet?** `/factory:new` plans first, and asks before it creates one. You make the first commit
  together with the session, with gates that run; from there on the factory builds.

```bash
factory project                       # where every open project stands
factory project 12 --json             # one, with the issue and the state of each task
factory project check shop.md         # is this document valid?
factory project create --document shop.md --title "Shop"
factory feature --project 12 --contract shop-t02 --spec SPEC --plan PLAN --title "Orders"
factory project revise 12 --document shop.md --why "Payment needs its own service."
```

**Where it stands is read from GitHub only**: the tracking issue, the issues that name it, and their pull requests. So any
machine shows the same, also with `--repo OWNER/NAME`. Creating is safe to repeat: a task that has its issue prints that one. Two
machines that create the same milestone at the same moment can still make two issues for a task; the project then says which, and
you close one. A document that was edited by hand, or by someone who is not in `ALLOWED_AUTHORS`, counts for nothing until someone who is in it
puts an approved one back with `revise`. [The factory's own account](#a-github-account-for-the-factory) can revise only a
project that it created.

## Asking for changes on a pull request

1. **Review on GitHub:** a review, inline comments or plain comments on the PR.
2. **Start it:** "address the comments on 57" to `/factory:run`, `factory batch review 57` (with a text it
   posts that on the PR first, unless a run works on it now), or the
   label `factory:changes-requested` on the issue. Only someone in `ALLOWED_AUTHORS` can.
3. **The factory works on every comment** that the round before had not read yet, also when it came while that
   round worked: it fixes it, or declines it with a reason. The checks, your [reviewers](configuration.md#independent-reviewers)
   if you turned some on, and a fresh verifier then look at the whole PR.
4. **It pushes to the same branch**, never by force, answers each comment on the PR and brings the
   description up to date. Commits you pushed yourself stay.

By default every reviewer's comments count; on a public repository only collaborators'.
`REVIEW_COMMENTS_FROM` and `REVIEW_BOTS` change that. Not happy yet? Comment again and put the label
back.

With `STEWARD=true` GitHub's own **Request changes**, by someone in `ALLOWED_AUTHORS`, starts the round at
the next check of the loop; the label is not needed.

The PR's description says what changed and why, what to check before you merge, and how it was
checked. The part between the `factory-summary` markers is rewritten each time; your edits outside
them stay. When the change alters a flow, it shows the flow before and after
([pictures](configuration.md#pictures)).

### A page that explains a pull request

"Explain PR 57", or `/factory:explain 57`, makes one page about it: what is different and why, the flow before and
after, the tester's pictures side by side, the attempts at a goal, the code that matters and what to look at before you
merge. Only what helps for that change. It works for any pull request, also one that the factory did not make.

**The page stays on your machine**, as one file in `~/.factory-hub/pages/` that only your user can read. It has the pictures
in it, loads nothing from the network and runs no script. Nothing is posted, and it is made only when you ask. By hand,
`factory explain 57` prints what is known here about that pull request.

## The steward: a pull request stays ready

A draft PR that waits for you can stop being ready: the base branch moves on and conflicts with it, or a
check on GitHub fails. With `STEWARD=true` in the hub (default `false`), the loop looks at every open PR of
the factory until it is merged or closed:

| What it finds | What it does |
|---|---|
| **A conflict with the base** | A round: the base is merged into the branch, and the agent resolves the conflict. Where both sides mean different things it asks you instead. A [stacked PR](#dependent-tasks-and-stacked-pull-requests) is `factory restack`'s |
| **A check fails** for the first time | The failed jobs run again, once |
| It **fails again**, and not on the base branch | A round: the agent gets the end of the log and repairs the cause, on the base as it is now |
| It **fails on the base branch too** | A comment says so. Nothing is fixed here |
| It **passed when it ran again** | A comment says that it is flaky. Nothing is changed |
| **Request changes** by someone in `ALLOWED_AUTHORS` | A [review round](#asking-for-changes-on-a-pull-request), without the label. It does not count as a round of the steward |

- **A round is a full run:** checks, reviewers, tester and a fresh verifier look at the whole PR before anything is
  pushed, never by force. A comment says what was done. It costs what a review round costs, and
  `MAX_REVIEW` does not hold it back.
- **Nothing is pushed while a person reviews:** after a review or comment since the last push it waits,
  also when that comes while the agent works. So it does while an approval stands, however old, and while the
  PR is set to merge by itself. Request changes to let it go on; that round then resolves a
  conflict as well.
- **At most `STEWARD_ROUNDS` (3) for a PR**, and one for each commit. Then it says once that the PR
  needs you. `factory steward 57` tries the same commit again, within that limit.
- **When it cannot finish**, the issue goes to `factory:needs-info` with the reason, and the PR is as it was.
  Say on the PR what you want and put `factory:changes-requested` on the issue, or repair the branch yourself and put
  `factory:awaiting-review` back.
- **[The desk](#the-desk-every-repository-in-one-conversation)** shows a PR that needs you with the reason, and counts
  those that are repaired next (`repairs` in `factory status --json`): they are nothing to review yet.
- **What it learns stays:** flaky checks and those that fail on the base branch are kept in `steward/evidence.jsonl` in the
  repository's data folder, and the routine [`broken-tests`](#routines-looking-for-work) reads them.

A check of another CI than GitHub Actions cannot be run again from here: it counts as failed because of the
change unless it fails on the base branch too. Checks that were cancelled or skipped are ignored.

**What a merge of the base changes.** Size, tests, protected files and the proof are measured for the
change alone: what the base brought is not counted, whether the steward merged it or you did with GitHub's
"Update branch".

## The loop: working by itself

`/factory:loop start` lets an open Claude session work without anyone starting each run: it
runs what is ready in its repository right away, then checks every few minutes. You label
issues and PRs from anywhere, GitHub's app included, and review what comes back.
`/factory:loop stop` stops it in this repository: what runs now finishes, or is stopped and
handed back. On its first start on a machine, `/factory:loop` offers
[budgets](#budgets-and-claude-usage-limits) and [phone notifications](#notifications).

- **One session per repository.** Each session checks and asks about its own repository only
  (`WATCH=true` in its config, set by `/factory:loop start`). Two repositories: a session in
  each. `WATCH_MAX_ACTIVE` still counts every repository together, so with the default of 1
  they take turns.
- **The session must stay open.** Closing it, or the machine sleeping, ends or delays the
  checks; issues that run finish and open their PRs. `/factory:loop start` there starts it
  again. No check needs Claude: a script in the session's background makes them, every
  `WATCH_INTERVAL` seconds (300), and one without work takes a few seconds. Between two checks it asks
  GitHub every `WATCH_LOOK` seconds (3) whether anything changed, and checks at once when it did.
- **Without Claude Code open:** `factory loop start`, then `factory loop run` in a terminal that
  stays open, in each repository. Questions then wait on their issues.
- **On macOS** the session reads what its app may read. For a checkout in Documents, Desktop or
  Downloads, allow the terminal app when macOS asks
  ([troubleshooting](troubleshooting.md#the-loop-does-not-start-anything)).
- **What it does, in order:** code reviews requested with the
  `factory:review-requested` label (applied by someone in `ALLOWED_AUTHORS`); with `STEWARD=true`,
  [`factory steward`](#the-steward-a-pull-request-stays-ready) for the open PRs; when no batch
  runs, [`factory restack`](#dependent-tasks-and-stacked-pull-requests) for stacked PRs
  whose base moved or merged; then a batch with `--all`: review changes and rounds of the steward first, then saved
  work that is ready again, then new ready issues whose dependencies allow it. Everything a
  batch does applies, back-pressure included. A ready issue that another machine has
  claimed (its branch is on origin, and nothing is saved here) is left alone. Last, when nothing
  else waits in any repository, a [routine](#routines-looking-for-work) that is due.
- **News:** the session tells by itself, a line each, when an issue starts, a PR or a root cause is
  ready, an issue comes back to you, a code review is posted, or the loop is held back. Each time
  costs one short turn of Claude; waiting costs nothing.
- **In another session:** `/factory:loop monitor` shows the same news without making checks. It
  starts with what no session has told you yet, so nothing is lost while every session was closed.
  When nothing makes the checks any more it says so, and offers to. Several sessions can monitor.
  After `claude --resume`, type it again: Claude Code does not bring background commands back.
- **Questions:** both [ask you](#when-an-issue-needs-you-answering) when an issue stops; answer
  in one of them. An answer on GitHub is picked up at the next check.
- **What holds it back:** `MAX_REVIEW` (it waits for you to review and answer; review
  changes and answered issues still run), `WATCH_MAX_ACTIVE`
  batches, reviews and routines already running on this machine (1 by default, all repositories
  together), `MAX_COST_PER_DAY`, a Claude usage limit, and `factory loop pause`.
- **Every repository at once:** `factory loop run --all` makes the checks wherever the loop is on, for
  a [machine or container that builds](linux-docker.md).
- **Killed runs:** when the machine or its container is killed, the runs in it cannot hand back their
  issues. The next check does, with the reason `run_killed`, and goes on with other work. When another
  machine may have the issue by now, its label stays and you are only told.
- **GitHub does not take the last label** of a run, or its comment: the run tries three times within a few seconds.
  Then it notes on this machine what is left, tells you, and ends as it would have. The next check finishes it, and
  so does the next `factory run`, or `factory batch` with `start`, `add`, `answer`, `approve` or `review`. Until then
  `factory status` and `factory status --all` list the issue as ended, in `--json` under `unfinished`. When another run has
  claimed the issue since, or you have changed its labels or closed it, nothing is changed. Taking `factory:in-progress` off
  is such a change. When you have answered in a comment meanwhile, the question is not posted after it, and your answer counts.
- **Do the checks go on?** `factory loop health` exits with 1 when they stopped somewhere, and tells
  it once through your [notifications](#notifications).
- **Where to look:** `/factory:status` shows the loop, or `factory loop status`
  (`--json`): where it runs, a pause and its reason, the cost of the last 24 hours, and
  the last check per repository. Its log is `~/.factory-hub/watch/watch.log`.

## The desk: every repository in one conversation

`/factory:desk` is one Claude session for all of them. It tells the news of every repository that is set up on
this machine, shows what needs you, and acts on the right issue or pull request when you say so. It runs no
builds and makes no checks: each loop still has its own session, terminal or machine.

- **What comes first:** what holds up the most work (issues that depend on it; in a repository that reached
  `MAX_REVIEW`, every ready issue), then the risk in the task contract, then questions before
  causes before [projects](#projects-from-an-idea-to-milestones) before pull requests, then the oldest. Proposals of [routines](#routines-looking-for-work) come last.
- **What it does for you:** answer, approve a cause, ask for changes, start, release, turn a loop on or off. It names what
  it wrote and where. By itself it answers only what [is written already](#answers-by-the-agent), when
  that repository's settings allow it. It never merges and never approves a pull request.
- **Your tools, and the agents':** the session has your own MCP servers and logins, the agents have only the
  [read-only tools](configuration.md#read-only-tools) you granted. When the work needs something only you can
  see, the session shows you a text for the issue, and posts it when you agree.
- **A repository on another machine:** answers, approvals and requests for changes need only GitHub, so they
  work with `--repo OWNER/NAME` for any repository your `gh` account can reach. Starting, releasing and
  the loop need its checkout. `factory status --repo OWNER/NAME` shows what GitHub knows of it. The hub's
  `~/.factory-hub/config.conf` applies there: with [an account for the
  factory](#a-github-account-for-the-factory), name it there too, or its comments are not recognized.

The same without Claude: `factory status --all` (`--json`), and `factory loop wait --news --all`, which returns
when there is news on this machine, a loop here stopped, or there is a new decision on GitHub. A repository that cannot be read is listed
with the reason; the others still show.

## Routines: looking for work

A routine looks for one kind of work on a schedule, and proposes what it finds as issues that wait for
you: a check that fails on the main branch, code nobody uses, documentation that is no longer true.
**All are off** until you turn one on, on this machine.

```bash
factory routines                          # what fits this repository, what is on, what each one needs
factory routines on stale-docs            # look now, show what it would propose, then ask
factory routines run stale-docs           # look now, and create the issues
factory routines digest                   # what was kept back
factory routines off stale-docs
```

In Claude Code: `/factory:routines`. The loop runs those that are on:

1. **A command collects evidence**, in a worktree of its own at the tip of the base branch. When it
   finds nothing, the look ends there: Claude is not called, and it costs nothing.
2. **A read-only Claude session** reads the evidence and the code, and proposes a few pieces of work.
3. **The runner decides what becomes an issue.** It drops what an open issue already says and what you
   rejected before, and checks the limits. A routine has at most `max_open_issues` proposals open, and all
   together create at most `ROUTINES_MAX_WEEKLY` (5) in seven days. The rest is in
   `factory routines digest`, and so is what GitHub did not take: the look then counts as failed, and the
   next one covers the same time again.

**Your answer to a proposal** (`factory:proposed`, listed by `/factory:status`):

| | To approve | What happens |
|---|---|---|
| A bug | Put `factory:ready-to-implement` on, or `factory batch approve N` | It runs as any bug, up to the root cause that you approve |
| A feature or a goal | `/factory:new N` | It has no approved spec, or no target and measurement: you settle that, and it makes the issue that is built |
| Any | Close it, to reject it | It is not proposed again, unless it is a bug whose pull request by the factory was merged. Take the label off as well, and it is forgotten |

- **It waits for everything else.** A routine runs only when no issue, review or answer waits, in any
  repository of this machine. Pause, `MAX_REVIEW`, `WATCH_MAX_ACTIVE` and `MAX_COST_PER_DAY` hold for it,
  and what it costs counts for the day.
- **A missed time is made up once,** however many were missed. One that failed waits for its next time;
  one that you stopped, or that met a usage limit, is made up.
- **A changed text stops it.** When the file in the repository is no longer the one you turned on, the
  routine stops and tells you once. `factory routines on NAME` shows it again. An update of the plugin does
  not stop a routine that comes with it.
- **`--auto`** (`factory routines on NAME --auto`): what it finds is ready to run at once. You still approve
  the root cause, and you still merge. Only for routines that propose bugs, and refused for
  `vulnerable-dependencies`, `production-errors` and every routine with `security` or `tools`: what they read
  is written by others.
- **A security finding** becomes an issue only in a private repository. Otherwise it is in
  `factory routines digest` on this machine, and the notification says only that there is one. Once kept
  there, it never becomes an issue that others can read, also after `digest --clear`.
- **One machine per repository.** Turn the routines of a repository on where its loop runs, on one machine only.
  What is on, the digest and the times are known only there, and two machines that look at the same time can
  propose the same thing twice.
- **A suggestion, once.** When something appears that a routine needs, such as the first workflow of
  GitHub Actions, the loop says so one time.

### The routines of the kit

| Routine | Looks for | Needs |
|---|---|---|
| `broken-tests` | Gates and GitHub Actions runs that fail on the base branch, or only sometimes | a test gate |
| `main-flows` | A main flow of the product that does not work | your command |
| `fuzz` | Inputs that break the code | your command |
| `production-errors` | New and frequent errors in production | [read-only tools](configuration.md#read-only-tools) |
| `vulnerable-dependencies` | Dependabot alerts | alerts turned on |
| `old-dependencies` | Dependencies far behind | your command |
| `dead-code`, `duplicate-code` | Files that nothing names; the same lines twice | |
| `finished-flags` | Feature flags that are decided | your command |
| `missing-tests` | Code that changes often and that no test names | a test gate |
| `stale-docs` | Paths in the documentation that are gone | |
| `old-todos`, `forgotten-work` | Notes older than half a year; pull requests, issues and branches that nobody touched for a month | |
| `ci-speed` | Workflows that take five minutes or more | GitHub Actions |
| `bundle-size`, `slower` | What users download, and benchmarks, that got worse | your command |
| `improve-factory` | What hands work back here again and again | 10 runs |

"Your command" means that the kit cannot know it: make a copy for this repository, below. Goals
(`ci-speed`, `bundle-size`, `slower`) name a number and what must not get worse; `/factory:new N` makes a [goal](#goals) of them.

### A routine of your own

`factory routines new bundle-size` copies that one to `.factory/routines/bundle-size.md` for you to change;
`factory routines new my-check` starts a blank one. A file there wins over the kit's of the same name.
Commit it, and the team has it; each person turns it on for their own machine.

```markdown
---
schedule: weekly monday 6:00
collect: |
  npm run --silent build && du -k dist/*.js | sort -rn
max_open_issues: 1
max_cost: 1
kind: goal
setup: true
---
What users download has grown.

Say in plain words what is worth proposing, and what is not.
```

| Key | |
|---|---|
| `schedule` | `hourly`, `daily [HOUR]`, `weekly [WEEKDAY] [HOUR]` or `monthly [WEEKDAY] [HOUR]` (the first such day of the month), in local time; Monday and 6:00 when left out |
| `collect` | A shell command that prints the evidence. No output, or exit 3: nothing to look at. Exit 4: something is missing, and its last line on stderr says what. Any other code: it failed |
| `kind` | `bug`, `feature` or `goal` |
| `max_open_issues`, `max_cost` | At most this many proposals open (3), and US dollars for one look (1) |
| `setup` | `true`: install the dependencies before `collect` |
| `needs` | A list of `WORD: what it is for`. Until it is there the routine cannot be turned on. Words: `tests`, `ci`, `history`, `tools`, and `collect`, which says that the command is still to be written: remove that line when it is |
| `tools` | `true`: the session may use the granted read-only tools |
| `security` | `true`: every finding is a security finding |

`collect` runs with your rights, like a gate, in the worktree. It has the settings of the repository in its
environment (`BASE_BRANCH`, `LANGUAGE`, `TEST_FILE_REGEX`, `TEST_FILES_CMD`, `GATE_CMD_TEST` and the other
gates), the factory's commands on its `PATH` (`factory-gates full`), and `SINCE`, the time of the last look.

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

`/factory:code-review 57` reviews pull request 57, anyone's, in your Claude session, with
you:

```
prepare ──> Claude: /code-review high ──┐
        └─> Codex, high effort (if on) ─┴─> every finding checked and explained ──> you choose ──> posted
```

1. **Prepare.** The PR is fetched as it is now: its latest commit, the diff against its
   base branch, the approved spec when it closes a factory issue (`Closes #12`, with the
   hash still valid), and what was already said on the PR and on that issue. Nothing is
   kept from an earlier review.
2. **Two reviewers, at the same time.** Claude Code's own `/code-review` at high effort,
   in the session. And Codex, when you turned it on (`CODE_REVIEW_CODEX=true`), at
   `REVIEWER_CODEX_EFFORT` (high): read only, without your own Codex settings. If Codex is
   not installed, fails, or takes longer than `REVIEWER_TIMEOUT`, the review says why in
   one line and goes on with Claude alone.
3. **Assess.** The session opens the code for every finding of both, drops what is wrong,
   merges the ones that are the same problem, and gives each a priority (`critical`,
   `important`, `minor`).
4. **You choose.** Every finding is explained: priority, `file:line`, what is wrong, why it
   matters, a fix, who found it. Then you are asked which ones to post, every time.
   Nothing is posted before you answer, and Claude Code asks for permission once more
   when the post command runs (in a permission mode that asks).
5. **Post.** The chosen findings go on the PR as one review of type **Comment**: a summary
   that says they were chosen by you from a review by Claude (and Codex), plus an inline
   comment on each finding whose line is part of the diff. Never Approve or Request
   changes, never a push to the PR. Text is scrubbed of secrets first. If the PR got new
   commits while you were reading, nothing is posted and you are told to review again.
6. **The label.** When the PR closes a factory issue that waits in
   `factory:awaiting-review`, you are also asked whether to move it to
   `factory:changes-requested`, which makes the factory address the comments
   (`/factory:run`, or the loop). It is never moved without that answer.

**Whose code runs.** Running a PR's tests means running its code on your machine, and a
public repository takes PRs from anyone. So:

| The PR | What happens |
|---|---|
| By someone in `ALLOWED_AUTHORS`, from a branch of this repository | Checked out in a worktree (`review-pr-57`), dependencies installed, `gates.sh full` run; the session may run a test there. The worktree is removed when the review is posted or discarded |
| Anyone else's, or from a fork, or `CODE_REVIEW_RUN_CODE=never`, or `RUN_IN=container` | **Read only:** the PR's files are copied into a folder that is not a repository, and nothing from the PR runs |

**What Codex gets.** In a private repository the whole repository at the PR's commit, so
that it can find what a diff alone hides. For a fork, or in a public repository, it is
handed only the diff, in a folder of its own. That is what it is given, not a wall:
Codex's read-only sandbox stops it writing, not reading other files on the machine.
Either way the code goes to OpenAI, which is why it is off until you turn it on in
your own config; a repository's shared config cannot.

**While it waits for you**, the PR is held for this review for two hours: the loop and
`factory code-review 57` leave it alone. Starting `/factory:code-review 57` again
replaces the review that waits. A review you neither post nor discard (the session was
closed) keeps its worktree until the next review of that PR, or
`factory code-review --discard <review id>`.

**In a terminal, and from GitHub.** `factory code-review 57` is a review by one fresh
Claude session, with superpowers' `code-reviewer.md` checklist; it prints the review, and
`--post` posts it without asking. Adding the `factory:review-requested` label to a PR
(you, or anyone in `ALLOWED_AUTHORS`) makes the loop do the same, post the result and
remove the label. To have it reviewed again after new commits, add the label again.

Each review is recorded in the data folder (`reviews/<id>/`: `review.json` with the mode,
how each reviewer ended, what was chosen and posted; the diff, Codex's log and findings,
the posted body). A review by the loop or the terminal also records its cost and counts
toward the daily budget; one in your session is part of that session's usage.

## Budgets and Claude usage limits

- **`MAX_COST_PER_RUN`**: after each Claude call, a run that has cost more is handed back
  (`budget_exceeded`) with its work kept. Catches a run going in circles. When the agent
  asked something in that call, the hand-back is its question (`agent_blocked`), and says
  that the budget was reached too.
- **`MAX_COST_PER_DAY`**: the loop starts nothing new while runs and reviews of the last
  24 hours, every repository on this machine, cost more. It notifies once a day.
- Both are off by default. `/factory:loop start` suggests about twice what your runs usually
  cost (`factory history stats --json --hub`: `cost_usd.per_run_p90`, `per_day_max`).
- The figures are what Claude Code reports. With a subscription they are what the same use
  would cost on the API, not a bill: still the right measure of how much of the plan the
  factory takes.
- **[Independent reviewers](configuration.md#independent-reviewers) make a run cost more**:
  each pass is one more call per reviewer, and answering findings one more turn of the agent.
  Claude's share counts in both budgets. What Codex uses does not: look at your OpenAI account.
- **[The tester](configuration.md#the-tester)** is one more call each time it tries the app, and
  counts in both budgets.

**A Claude usage limit** is not a problem with the issue, and nothing is asked. When Claude
Code reports one:

- A **feature** or a **goal** goes back to the queue with its work kept (branch, worktree, Claude
  session), and continues where it stopped after the reset. The work is on this machine
  (that of a feature [or on origin too](#continuing-on-another-machine)).
  Another one leaves the issue alone because its branch is on origin; `factory release N`
  frees it and starts over. With `REMOTE_CLAIM=false` the branch is only here, so a machine
  with the loop on takes the issue, which is ready again, and starts it from the beginning.
- A **review change** goes back to the queue as it was.
- A **bug** keeps its work and is handed back: put `factory:ready-to-implement` back after
  the reset, or answer "continue".

A comment says when the limit resets. The run exits with 7, the batch stops starting
issues, and the loop pauses until the reset time Claude Code reported (an hour when it
gives none).

## Notifications

On macOS a notification appears when a draft PR opens, an issue is handed back, a root
cause or a measurement is ready or a code review is posted (`NOTIFY=true`). For a phone, set
`NOTIFY_WEBHOOK` in the hub's `config.conf`: an [ntfy](https://ntfy.sh) topic URL (pick a
hard-to-guess topic: anyone who knows it can read it) or a Slack incoming webhook. It
gets the same events, plus the loop pausing, reaching its budget or having stopped
([who looks](linux-docker.md#is-it-still-working)): titles and links
only, scrubbed of secrets.

### Telegram

Once per machine, for all its repositories:

1. In Telegram, send `/newbot` to **@BotFather**. It gives you the token of a new bot. Do not use a
   bot that another program reads.
2. In a terminal, not in a Claude session: `factory telegram setup`. Paste the token (it is not
   shown), open the link it prints and press **Start**. A test message arrives.

You then get what `/factory:loop monitor` tells, also while no session is open: titles and links,
never the text of a question. An issue that starts comes without a sound. Answer in the session,
or on the issue ([how](#when-an-issue-needs-you-answering)); the bot takes no answers.
`factory telegram test` sends a message, `factory telegram off` forgets the bot.

## Stopping

`/factory:loop stop` asks whether running issues should finish or stop now:

- **`factory loop stop`**: the loop stops in this repository; running issues finish and
  open their PRs, nothing new starts.
- **`factory loop stop --now`**: running issues are stopped too. A claimed issue is handed
  back to `factory:needs-info` with the reason `stopped_by_user`, and its worktree is kept.
  An issue not claimed yet stays ready and nothing changes on GitHub. No agent starts after that, and one that
  is just starting is ended too.
- **`factory loop stop --all [--now]`** (the same as `factory stop [--now]`): every
  repository's loop, batch and code review on this machine; the loop is paused until
  `factory loop start` or `factory loop resume`. Running reviews stop without posting with
  `--now`.
- **A break** without changing which repositories loop: `factory loop pause [MINUTES]`,
  then `factory loop resume`.

`factory batch stop [--now]` stops only this repository's current batch, and leaves the
loop on.
Pressing Ctrl-C on a foreground `factory-run`, or closing its terminal, hands the issue
back the same way.

**To run a handed-back issue again**, continue it: [answer](#when-an-issue-needs-you-answering),
or put `factory:ready-to-implement` back, and start it. An issue that you stopped needs no
answer, only the label. `factory release N` deletes the work and starts over; it is the way
on only when nothing was saved, which the hand-back comment says.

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

## History and improving

Every run writes its logs, the full transcript of each Claude session and a `run.json` into the
[hub](configuration.md#where-everything-lives), and `factory history` reads them:

```bash
factory history list --last 20   # one line per run: outcome, reason, rounds, cost
factory history show <run-id>    # run.json and the files of that run
factory history stats            # the report; --since 2026-11-01, --json, --hub (every repository)
factory history sync             # what happened on GitHub since; every run does it (AUTO_SYNC)
factory history share DIR        # a copy to send: numbers only, or --with-text
factory history prune --orphans  # data and worktrees nothing uses any more (it only lists them)
```

To read a transcript:

```bash
gzip -dc ~/.factory-hub/repos/<owner__repo>/runs/<run-id>/implementer-1.stream.jsonl.gz \
  | jq -c 'select(.type == "assistant") | .message.content[]'
```

After `RUN_RETENTION_DAYS` (90) an old run keeps only its `run.json`.

**`/factory:improve`**, about once a month or after 10 to 20 issues, looks for what costs you most
time: reverted or reworked PRs, rejected causes, hand-backs, expensive rounds, denied tools. It
proposes each change with the runs behind it, applies only what you approve, and writes it in
`decisions.md` so that the next time it can check whether it worked. `/factory:improve kit` does the
same for the kit itself, from what several repositories have in common.

## What was too hard

When the factory gives an issue up because its rounds ran out (`rounds_exhausted`) or no attempt at a goal helped
(`goal_no_gain`), the issue gets the label `factory:too-hard`, and the hand-back says which model wrote the code. Another
model may manage it:

```bash
factory status --too-hard             # --json for programs, --repo OWNER/NAME for another repository
```

It lists them, open or closed without a merge, with the model that gave up, whether another one writes here now, and the
commands that offer each again. That is `factory release N --to ready`: it starts from the beginning, and what was saved is
lost. When the model changes (`IMPLEMENT_MODEL`, or what Claude Code's default stands for, as the last run here
reported it), the loop suggests the list once, when it has nothing else to do. It never tries one by itself.

## A GitHub account for the factory

By default the factory works as you: what it writes and what you write have the same name on GitHub,
and GitHub does not let you approve a pull request that you opened. With an account of its own the two
are apart, and you review its pull requests with GitHub's own **Approve** and **Request changes**.

1. Create a user account for it (not a GitHub App), and give it write access to the repository.
   Leave the branch protection on, so that it cannot push to the main branch.
2. Sign gh in as that account where the factory runs. Beside your own sign-in, give it a folder of its
   own and start the loop with it: `GH_CONFIG_DIR=~/.config/gh-factory gh auth login`, then
   `GH_CONFIG_DIR=~/.config/gh-factory factory loop run`. `git push` uses git's own credentials: set
   those for the account as well.
3. In the hub's `config.conf`, on every machine: `FACTORY_ACCOUNT="its-login"`, and
   `ALLOWED_AUTHORS="your-login"` with everyone who decides.

What changes then:

- **That account decides nothing**, also when `ALLOWED_AUTHORS` names it: it cannot approve a root
  cause, ask for changes, or answer as a person. Without anyone else in `ALLOWED_AUTHORS` nothing starts.
- **An issue it creates waits for you.** It is not queued. Put `factory:ready-to-implement` on it: that
  is the approval, and it holds until the title or the text is edited, or until you take the label off
  again before a run has started. After that the issue needs the label from you again. A run says so on the
  issue and takes the label off; a review round waits and says so, and starts when you put the label on
  next to `factory:changes-requested`.
- **No command approves an edit that you have not seen.** While such an issue is not approved,
  `factory batch answer` and `factory release` refuse to put the label on, and at a usage limit the issue is
  handed back instead of queued again. Read it on GitHub, answer there, and put the label on.
- **A proposal of a [routine](#routines-looking-for-work) waits the same way**, for the label from you. Only a
  routine that you turned on with `--auto` starts without it, as long as nobody edits what it wrote.
- **Your own words need your own sign-in.** `factory batch answer` and `factory batch review` refuse
  while gh is signed in as the factory. Run them with your account, or answer and label on GitHub.
- A run that gh does while signed in as you works too. Its log says that the names do not match, and
  its pull request is then yours.

## Several machines

Plan on one machine and build on another: GitHub is the only link, since the issue carries the
whole spec and plan. The one that builds can be a Mac mini, a Linux VM or a container that works
without anyone there: [A machine that builds](linux-docker.md).

| | Where you decide (your Mac) | Where it builds |
|---|---|---|
| Install the plugin, `/factory:init` in each repository | Yes | Yes (in the container: `factory init --labels`) |
| The loop | Off | On: `factory loop start` in each repository |
| What you type there | `/factory:new` for new work, `/factory:desk` for news, answers and approvals | Nothing from day to day |
| May sleep or be closed | Yes | No |

An issue that you approve on your Mac is ready on GitHub; the machine that builds sees it within
seconds (`WATCH_LOOK`, 3) and starts when it is free. Its questions, root causes and draft pull requests come back to
`/factory:desk` on your Mac, and to GitHub, where you can answer from a phone.

- With different GitHub accounts, list both in `ALLOWED_AUTHORS` on the machine that builds.
- Each machine has its own hub, so grant read-only tools where the factory runs. Gates and limits in
  `.factory/config.conf` come with the repository; pull before the first run.
- `/factory:loop start` on the machine that builds: labeling an issue is then all it takes.
- Answer, approve and ask for changes from any of them: [the desk](#the-desk-every-repository-in-one-conversation).
