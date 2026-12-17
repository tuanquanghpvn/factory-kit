# How it works

How work starts, what an issue looks like, the issue lifecycle, the feature flow, the
two-phase bug flow, and the loop of work, checks and verification that both flows share.

## Contents

- [Starting work: `/factory:new`](#starting-work-factorynew)
- [The issue: templates](#the-issue-templates)
- [Issue lifecycle (labels)](#issue-lifecycle-labels)
- [Feature flow](#feature-flow)
- [Bug flow: investigate, then fix](#bug-flow-investigate-then-fix)
- [The work, check, verify loop](#the-work-check-verify-loop)
- [Independent reviewers](#independent-reviewers)
- [Task contracts](#task-contracts)
- [The pull request description](#the-pull-request-description)
- [Existing tests that may change](#existing-tests-that-may-change)
- [Review loop: you request changes on the PR](#review-loop-you-request-changes-on-the-pr)
- [How the superpowers workflow maps onto the factory](#how-the-superpowers-workflow-maps-onto-the-factory)

## Starting work: `/factory:new`

Every piece of work starts the same way: `/factory:new` and a sentence about what you
want. It decides whether that is a feature or a bug, says which way it read it, and asks
one question when both fit.

```mermaid
flowchart TD
    D["/factory:new + one sentence"] --> K{"feature or bug?"}
    K -->|"new behavior,<br/>or a change to working behavior"| B["superpowers:brainstorming<br/>you approve the design"]
    B --> P["superpowers:writing-plans<br/>you approve the plan, pick the execution method"]
    P --> S["size estimate,<br/>split if too large"]
    S --> C["task contract per issue<br/>in docs/plans/, validated"]
    K -->|"broken: error, crash,<br/>regression, Sentry link"| E["systematic-debugging, Phase 1 only<br/>errors, reproduction, recent changes"]
    E --> R["bug report from the template<br/>you confirm the expected behavior"]
    K -->|"both fit"| Q["one question"] --> K
    C --> I["Draft issue: you approve"]
    R --> I
    I --> GH["GitHub issue<br/>ready-to-implement"]
```

- **Feature:** `writing-plans` asks you to choose subagent-driven or native execution, as
  usual, but nothing is implemented in your session: the choice goes into the issue and
  the factory implements on the machine that builds. With approved spec and plan paths
  already in hand, `/factory:new <spec> <plan>` skips straight to sizing. Each issue then
  gets a [task contract](#task-contracts); the parts of a split depend on each other and
  are all queued, to be built as [stacked PRs](running.md#dependent-tasks-and-stacked-pull-requests).
- **Bug:** the session only gathers evidence (read the errors, pin down reproduction,
  check recent changes). It adds no instrumentation, tests no hypothesis and fixes
  nothing: the factory investigates with a fresh context and a failing regression test,
  and stops for you to approve the root cause.

## The issue: templates

Factory issues look the same every time, because the scripts fill in templates that are
part of the kit:

| Template | Used for |
|---|---|
| `templates/issue-feature.md` | Feature issues: summary (done when, gate, execution, base branch), the [task contract](#task-contracts) if any, the spec and plan in collapsed sections, the [tests that may change](#existing-tests-that-may-change) if any, what happens next |
| `templates/issue-bug.md` | Bug issues: summary (done when, gate, origin), the bug report, the tests that may change if any, what happens next |
| `templates/bug-report.md` | The bug report `/factory:new` fills in: Expected behavior, Actual behavior, Steps to reproduce (required), Evidence, Scope, Notes |

The templates decide the layout; the parts the runner reads do not come from them. The
placeholders `{{HANDOFF}}` (the machine-readable block with the content hash), `{{SPEC}}`
and `{{PLAN}}` or `{{BUG_REPORT}}` (the documents between their markers) must each appear
once on a line of their own, and a template may not contain a factory marker of its own.
Every other placeholder (`{{DONE_WHEN}}`, `{{GATE}}`, ...) is optional; a template without
`{{TESTS}}` gets the tests section at the end of the issue when there is one, and one
without `{{CONTRACT}}` gets the task contract there too. To change the
layout for one repository, see [per-repository
overrides](configuration.md#per-repository-overrides).

In the bug report template, a section whose guidance comment starts with `required:` must
be filled in, or `factory-bug` refuses the report. The guidance comments are dropped when
the report goes into the issue.

## Issue lifecycle (labels)

```mermaid
stateDiagram-v2
    direction LR
    state "factory:ready-to-implement" as READY
    state "factory:in-progress" as PROGRESS
    state "factory:fix-review" as FIXREVIEW
    state "factory:awaiting-review" as REVIEW
    state "factory:needs-info" as INFO
    state "factory:changes-requested" as CHANGES
    state "Closed" as CLOSED

    [*] --> READY: /factory:new
    READY --> PROGRESS: a run claims it
    READY --> INFO: broken handoff, hash mismatch, or saved work that cannot continue
    PROGRESS --> FIXREVIEW: bug, root cause posted
    FIXREVIEW --> READY: you approve by putting ready back
    PROGRESS --> REVIEW: draft PR opened
    PROGRESS --> INFO: serious problem, blocked, out of rounds
    INFO --> READY: you answer (factory-batch answer, or a comment and ready), the work continues
    INFO --> READY: factory-release --to ready, starts over
    PROGRESS --> READY: feature, Claude usage limit, continues after the reset
    REVIEW --> CHANGES: you comment on the PR and ask for changes
    CHANGES --> PROGRESS: a run claims it, before new work
    REVIEW --> CLOSED: you merge the PR
    CLOSED --> [*]
```

**An issue has exactly one state label at a time**, plus a kind label (`factory:feature`
or `factory:bug`) for filtering.

| Label | Means | Set by |
|---|---|---|
| `factory:ready-to-implement` | Allowed to run: its next phase, or on from where it stopped | `/factory:new`, you, `factory batch answer`, or the runner at a usage limit |
| `factory:in-progress` | A run holds this issue | the runner |
| `factory:fix-review` | Bug: root cause posted, waiting for your approval | the runner, after the investigation |
| `factory:awaiting-review` | Draft PR open, your turn | the runner, on success |
| `factory:changes-requested` | You reviewed the PR; the factory addresses your comments | you (or `/factory:run`, when you ask) |
| `factory:needs-info` | Handed back to you, with a comment saying why and what it needs from you. [Answer](running.md#when-an-issue-needs-you-answering), and the same work continues | the runner, when it stops or cannot continue |
| `factory:verified` (on the PR) | Passed the deterministic checks and the verifier | the runner |
| `factory:review-requested` (on any PR) | Review this PR ([code review](running.md#code-review-factorycode-review)); removed once the review is posted | you, or anyone in `ALLOWED_AUTHORS` |

Five details matter:

- **Back-pressure.** `awaiting-review`, `fix-review` and the open questions (`needs-info`
  with saved work on this machine) are the decisions waiting for you. When they reach
  `MAX_REVIEW` (default 8), nothing new starts. The real limit of a factory is not how many
  agents can run but how much you can review. Review changes you asked for and issues you
  answered are not held back: they finish work already in flight.
- **An answer continues the work, a release starts over.** A hand-back saves where the work
  stopped: the branch, the worktree as it was, the Claude session, the question. The next
  run checks that all of it is as it was left, and goes on from there
  ([how to answer](running.md#when-an-issue-needs-you-answering)).
- **Approving a root cause is putting `ready-to-implement` back.** The runner checks the
  label history: whoever applied it must be in `ALLOWED_AUTHORS`, and must have applied it
  **after** the investigation finished.
- **Nobody has to start the runs.** With the [loop](running.md#the-loop-working-by-itself)
  on, the machine that builds picks up `ready-to-implement` and `changes-requested` issues
  and `review-requested` PRs by itself, within the same back-pressure.
- **The issue closes when you merge**, because the PR says `Closes #N`. A bug reported in
  another issue also gets `Fixes #original`.

## Feature flow

```mermaid
sequenceDiagram
    autonumber
    actor U as You
    participant R as Runner
    participant GH as GitHub
    participant G as git + origin
    participant I as Implementer (claude -p)
    participant V as Verifier (claude -p)

    U->>R: /factory:run
    R->>GH: count decisions waiting
    alt over the limit
        R-->>U: stop (exit 3)
    end
    R->>GH: read the issue (body, author, last editor)
    R->>R: check the handoff and the spec + plan hash
    R->>R: check that Claude Code starts
    R->>G: worktree ~/factory-worktrees/owner__repo/feat-N from the base
    R->>R: install dependencies, baseline gates
    opt REMOTE_CLAIM=true
        R->>G: push branch factory/feat-N, no force
    end
    R->>GH: label ready -> in-progress
    loop up to MAX_ROUNDS
        R->>I: implement the plan (later rounds: feedback, same session)
        I->>G: commit in the worktree (cannot push)
        R->>R: deterministic checks
        Note over R,I: with REVIEWERS set: independent reviewers read the change,<br/>the implementer fixes or declines what they find
        R->>V: fresh read-only session, without the implementer's story
        V-->>R: accepted or rejected
    end
    R->>G: push factory/feat-N
    R->>GH: draft PR "feat: ..." + label verified
    R->>GH: label in-progress -> awaiting-review
    R-->>U: PR link + macOS notification
```

**1-3 Back-pressure** comes first, before anything costly.

**4-5 Checking the issue.** The runner refuses an issue whose author or last body editor
is not in `ALLOWED_AUTHORS`, because the body becomes instructions for an agent with a
shell on your Mac; in that case it writes nothing to GitHub. A hash mismatch means the spec
or plan changed after you approved it, and the issue goes to `needs-info`.

**6 Claude Code check.** One tiny `claude -p` call. If Claude Code does not start (signed
out, usage limit), the runner stops here, before claiming anything.

**7-8 Worktree and baseline.** The gates run on the base branch **before any change**. If
the base is red, every later verdict would be meaningless, so the runner stops. If the
setup step leaves new files (an uncommitted lockfile, build output not ignored), it stops
too, so the agent is not blamed for them.

**9-10 Claim.** The local branch is already a lock, enough on one machine.
`REMOTE_CLAIM=true` also pushes an empty claim commit, so two machines can't build the
same issue. Labels are for display only: they have no compare-and-swap.

**11-15 The loop.** See [the work, check, verify loop](#the-work-check-verify-loop).

**16-19 Handoff.** A draft PR, never a merge. Everything the runner posts on GitHub goes
through the secret filter first ([security](security.md)).

## Bug flow: investigate, then fix

You can't plan a fix before knowing where the bug is. So the human-approved plan of the
feature flow becomes a **human-approved root cause**: two phases with a stop in between.

```mermaid
flowchart TD
    A["/factory:new, bug<br/>report + expected behavior<br/>+ redacted evidence"] --> B["Bug issue<br/>ready-to-implement"]
    B --> C["Phase 1: investigate<br/>systematic-debugging, phases 1-3"]
    C --> D{"Deterministic checks"}
    D -->|"only a new test?<br/>fails on unfixed code?<br/>report complete?"| E["Root cause posted on the issue<br/>label: fix-review"]
    D -->|"not reproduced<br/>or environmental"| X["needs-info<br/>+ investigation report"]
    D -->|"fixable"| C
    E --> F{"You read the root cause"}
    F -->|"comment to steer,<br/>then put ready back"| G["Phase 2: fix<br/>systematic-debugging, phase 4<br/>regression test locked"]
    F -->|"disagree"| X
    G --> H{"Deterministic checks<br/>+ bug verifier"}
    H -->|"fixable"| G
    H -->|"pass"| P["Draft PR fix: ...<br/>Closes + Fixes #original"]
```

### Phase 1: investigate (role `investigator`)

The agent runs `superpowers:systematic-debugging` phases 1 to 3, plus step 1 of phase 4
(write a failing test). It **must not change product code**: the hook blocks the write,
and the runner checks the diff afterwards. Scratch scripts go in
`.factory-context/scratch/` (a folder that ignores itself). A probe that must sit in the
test tree to run is named `*.factory-probe.test.*`; the runner deletes such untracked files
after each round, since the agent may not delete files.

It reads the bug report, then your comments on the issue (people in `ALLOWED_AUTHORS`
only), which are binding and win over the report, and the factory's last hand-back, if any.

It produces:

- **A new regression test, committed**, reproducing the reported symptom.
- **A `rootcause.md` report, not committed**, with eight fixed sections: Reproduction, Root
  cause, Evidence, Hypotheses ruled out, Proposed fix, Files to change, Blast radius, Open
  questions.

The runner checks:

| Check | Why |
|---|---|
| Only new test files, nothing else touched | The skill's Iron Law: no fix before the root cause is found |
| The new test **fails** on the unfixed code | That is the proof of reproduction; a passing test proves nothing |
| No committed probe (`probe` or `scratch` in a test's file name) | A probe is not a regression test, and it would be locked for the fix |
| Types and lint are green | The test must fail on its assertion, not on a syntax error |
| All eight report sections present | Quick to read, and comparable across bugs |
| "Files to change" avoids `PROTECTED_GLOBS` | A fix in a protected area needs a human from the start |

On success, the runner posts the report on the issue together with its own
`REPRODUCE: status=FAILS_ON_UNFIXED_CODE` line. The branch `factory/fix-N` and the
worktree are kept for phase 2.

If the bug can't be reproduced, or the agent concludes it is environmental or external,
the issue goes to `needs-info` with the investigation report. That still helps: it says
what was tried and what data is missing. [Answer](running.md#when-an-issue-needs-you-answering),
and the next run **resumes** the investigation from its branch, with the commits, the
report and your answers. `factory release N` starts over.

### The stop: you approve the root cause

- **To steer the fix:** comment on the issue. Comments by people in `ALLOWED_AUTHORS`
  written after the report reach the fixer, ranked above the report. Other people's
  comments are ignored.
- **To approve:** put the `factory:ready-to-implement` label back, then `/factory:run N`.
  With `/factory:loop start` on, the loop picks it up by itself.
- **To reject:** close the issue, or `factory release N --to info`.

To skip this stop for every bug, set `BUG_FIX_REVIEW=auto`. The PR then says the root
cause was not reviewed by a human.

### Phase 2: fix (role `fixer`)

The agent runs phase 4 steps 2 to 5: one change at the root cause, no "while I'm here"
fixes. After three failed attempts it stops, since the skill treats that as an
architectural problem for you to decide. **The regression test is locked**: the hook blocks
edits to it and the runner checks again. Then comes the shared loop below. The verifier
uses a bug checklist:

- Does the test reproduce **the reported** bug?
- Does the fix address the cause, or hide the symptom?
- Is any diagnostic logging left?
- Is the fix minimal?

### How `systematic-debugging` maps onto the factory

| The skill says | The factory enforces it with |
|---|---|
| Iron Law: no fix before the root cause | Two separate phases; the investigation can't write product code |
| Phase 1: reproduce reliably, don't guess | The test must fail on unfixed code, otherwise `needs-info` |
| Phase 4.1: a failing test before the fix | The phase 1 regression test, locked in phase 2, then `prove-test.sh` |
| "When you don't know, ask for help" | `status=blocked`: the issue comes back to you with a question, and continues with your answer |
| Three failed fixes: an architecture problem, ask | `status=blocked reason=architecture: ...` |
| Check recent changes | `git log`, `git show`, `git log -S` are allowed; `git bisect` is not, since it moves HEAD |

## The work, check, verify loop

Shared by the implementer (features) and the fixer (bugs). Every agent runs as its own
`claude -p` session in the issue's worktree, with its role's settings: an allowlist, the
guard hook, and the factory plugin turned off, so agents see superpowers but not the
factory's own commands ([security](security.md#the-plugin-and-the-agents)).

```mermaid
flowchart TD
    START(["Round k"]) --> IMP["Implementer or fixer<br/>round 1: first prompt<br/>later: feedback, same session"]
    IMP --> ERR{"Claude call failed?<br/>sign-in, limits, network"}
    ERR -->|yes| PARK
    ERR -->|no| BLK{"status=blocked?"}
    BLK -->|yes| PARK
    BLK -->|no| C1{"Clean worktree<br/>with commits?"}
    C1 -->|no| FIX
    C1 -->|yes| C2{"Touches PROTECTED_GLOBS?"}
    C2 -->|yes| PARK
    C2 -->|no| C3{"Code or tests<br/>over their limits?"}
    C3 -->|yes| PARK
    C3 -->|no| C4{"Edited an existing or locked test?<br/>Feature without a new test?"}
    C4 -->|yes| FIX
    C4 -->|no| C5{"gates.sh"}
    C5 -->|MISCONFIGURED| PARK
    C5 -->|RED| FIX
    C5 -->|GREEN| C6{"prove-test:<br/>do the tests fail<br/>without the change?"}
    C6 -->|"no, still pass"| FIX
    C6 -->|yes| REV["Independent reviewers<br/>only with REVIEWERS set"]
    REV -->|"findings to answer<br/>(costs no round)"| IMP
    REV -->|"nothing to answer, or off"| VER["Fresh verifier<br/>feature or bug checklist"]
    VER -->|rejected| FIX
    VER -->|accepted| PR(["Draft PR"])
    FIX["Record the findings<br/>as feedback"] --> MORE{"Rounds left?"}
    MORE -->|yes| START
    MORE -->|no| PARK(["Hand back: needs-info<br/>+ question, work saved"])
    PARK -.->|"you answer"| START
```

Problems fall into two kinds:

- **Fixable** (FIX): forgot to commit, edited an existing or locked test, red gates, a weak
  test, verifier findings. The runner sends back exactly those findings, resumes the same
  session and runs another round (up to `MAX_ROUNDS`, default 3).
- **Serious** (PARK): a protected path, code or tests over their size limits, `MISCONFIGURED` gates (a setup
  problem, not the agent's), a failed Claude call. The runner stops at once.

Either way out ends in a hand-back with a question: the agent's own when it stopped for a
decision (everything it needs at once, with options), else a line by the runner, such as
"give guidance on how to go on, or put the label back to continue". With
[your answer](running.md#when-an-issue-needs-you-answering) a new run continues in the same
worktree, with up to `MAX_ROUNDS` new rounds. Its first prompt names what was committed,
why the work stopped with the last findings, and your answers. The whole change is
measured from where it started, so size limits, locked tests and the test proof apply as
if it had never stopped. When nothing can be trusted to continue from (the verifier
changed the branch, the worktree cannot be read), nothing is saved and the comment says so.

| Check | Why |
|---|---|
| Clean worktree with commits | Everything judged must be in a commit |
| `PROTECTED_GLOBS` | Auth, migrations, CI, the factory's config are never changed unattended |
| `MAX_CHANGED_LINES` (code), `MAX_TEST_LINES` (tests), `MAX_DELETED_LINES` (files deleted whole) | Nobody reviews a 2,000-line diff well. In files that are added or changed, code and tests are counted apart, added plus removed lines. A file deleted whole counts only toward `MAX_DELETED_LINES`: checking that nothing still uses it is the gates' job, so removals are not held to the code limit. Lockfiles, binary files and snapshots are not counted, and a renamed file counts only its edited lines |
| No edits to existing or locked tests | Agents like to change assertions to match wrong code. The only exceptions are the files the approved issue lists under [Tests that may change](#existing-tests-that-may-change) |
| Features add a test | `done_when` must be proven by a test |
| `gates.sh` | Types, lint, tests, build; its `FACTORY_GATES:` line is the verdict nobody argues with |
| `prove-test.sh` | Reverts every non-test file and runs the new tests: they **must fail** |
| Verifier | Reads the diff cold, without the author's story, from the approved input and your answers on the issue, if any (binding where they answer something); rejects when unsure, but never for work the spec does not ask for (code the change leaves unused is a `[minor]` follow-up unless the spec removes it; the implementer leaves it in place and lists it in its summary). Findings are `[critical]`, `[important]` or `[minor]`, as in `superpowers:requesting-code-review`: any critical or important finding rejects. When superpowers is installed, it also reviews against that skill's `code-reviewer.md` checklist, and for features it runs the plan's own verification steps |

The implementer, fixer, investigator and verifier are **separate `claude` processes**, not
subagents of one session.

## Independent reviewers

Off by default. When you turn them on, another model, or a script of your own, reads the
change after the checks are green and before the verifier judges it. The agent that wrote
the change fixes each finding or declines it with a reason, and the change is read again
until nothing new turns up. One line in the repository's `config.conf` in the
[hub](configuration.md#where-everything-lives) does it:

```bash
REVIEWERS="codex"     # or "claude", or "codex claude", or the name of your own script
```

| Name | Who reads the change |
|---|---|
| `codex` | OpenAI's Codex CLI, installed and signed in on this machine. **Your code goes to OpenAI** |
| `claude` | A fresh Claude session for every pass, with the verifier's read-only settings |
| any other name | [Your own script](#a-reviewer-of-your-own), `reviewers/<name>.sh` in the repository's data folder |

`/factory:init` offers Codex when it is installed. `factory status --paths` shows the
reviewers in use and where each comes from. The other settings (passes, time limit, models)
are in [configuration](configuration.md#settings).

**What it costs.** Each pass is one more call per reviewer, and a pass with findings to
answer is followed by one more turn of the agent. With the default of 3 passes that is up to
3 more calls per reviewer and 3 more turns in a run, and the time they take. The `claude`
reviewer and the extra turns count toward `MAX_COST_PER_RUN`. **What Codex uses does not**: it
goes to your OpenAI account, and the factory knows only how long it took. Nor does a `claude`
reviewer that runs into `REVIEWER_TIMEOUT`: it is stopped before it reports its cost.

```mermaid
flowchart LR
    W["Agent"] --> K{"Checks<br/>green?"}
    K -->|no| W
    K -->|yes| P{"New commit, and<br/>passes left?"}
    P -->|yes| R["All reviewers<br/>at the same time"]
    P -->|no| V["Verifier"]
    R -->|"findings to answer"| A["Agent fixes<br/>or declines each"]
    R -->|"nothing to answer"| V
    A --> K
    V -->|rejected| W
    V -->|accepted| D(["Draft PR"])
```

Reviewers read features and bug fixes only. A bug's investigation has none (with
`BUG_FIX_REVIEW=auto` the fix that follows it in the same run has), nor has a
[round on your PR comments](#review-loop-you-request-changes-on-the-pr) or
`/factory:code-review`.

### What a reviewer is told

Every reviewer gets the same prompt (`prompts/review-change.md`, which a repository can
[override](configuration.md#per-repository-overrides)): the approved task, your answers on
the issue, the commits to compare, and from the second pass on the earlier findings with the
agent's answers. Like the verifier it does not get the author's account of the work. It only
reports. A pass in which the branch or the worktree changed is void: the runner puts them
back and uses no finding of it.

### Which findings need an answer

Findings are numbered F1, F2, ... over the whole run.

| Finding | Does the agent have to answer? |
|---|---|
| `critical` or `important`, brought by this change | Yes |
| `minor`, or a problem that was there before | No, it is only listed in the PR |
| One that needed no answer, reported again as `critical` or `important` and brought by this change | Yes: it keeps its number and takes over the new report |
| One marked fixed, reported again | Yes: the fix does not work |
| One that was declined, reported again with new evidence | Once more. After the second decline the verifier decides |
| One that was declined, reported again without new evidence | No |

The agent answers each with a line in its reply. The latest line for a number counts, so it
can still change an answer after the verifier rejected the change:

```text
F1: fixed — the total no longer goes below zero, src/cart.js:40
F2: declined — the spec asks for this order (spec, "Sorting")
```

- **"fixed" needs a commit** since the reviewers last read the change, and **"declined" needs
  a reason**. Without it the finding stays open and is fed back like red gates
  (`findings_unanswered`), which costs a round. Answering itself costs none of `MAX_ROUNDS`.
- **A finding is a claim, not an order.** The agent checks it first
  (`superpowers:receiving-code-review`). Protected paths, size limits and locked tests hold
  for a fix as for any other change.
- **The verifier judges the answers.** It sees every finding with its answer. A weak reason
  for declining a critical or important one is `[important]`, so it rejects.

### When it ends

The verifier is next as soon as one of these is true:

- The reviewers found nothing that needs an answer, or none of them could review.
- The agent declined everything, so there is no new commit to read.
- `REVIEWER_ROUNDS` passes are used (default 3). The PR then says when no reviewer saw the
  last fixes.

A change that the verifier rejects is read again after the next fix, while passes are left.
When the issue is [handed back](running.md#when-an-issue-needs-you-answering), the findings
and their answers are saved with the work: the next run begins with the open ones, knows what
was declined, and has all its passes again.

### When a reviewer fails

Not installed, not signed in, out of quota, over `REVIEWER_TIMEOUT` (30 minutes), or a result
that cannot be read: the run goes on without it, the next pass (if there is one) tries it
again, and the PR says why, for example "did not review: timed out after 30 min".

Two things do stop a run:

- **A wrong setting**, such as a name without a script: nothing is claimed and the issue stays
  ready (`reviewer_config`).
- **A Claude usage limit** in the `claude` reviewer, since the verifier would hit it too. The
  run ends [as at any usage limit](running.md#budgets-and-claude-usage-limits).

### A reviewer of your own

Put a script in `~/.factory-hub/repos/<owner__repo>/reviewers/<name>.sh` and its name in
`REVIEWERS`. A name has small letters, digits and `-` only. `claude` is taken; a script named
`codex.sh` replaces the kit's. For a command-line tool that reads a prompt and prints its
answer, this is the whole script:

```bash
#!/usr/bin/env bash
set -euo pipefail
my-model-cli < "$FACTORY_REVIEW_PROMPT" > "$FACTORY_REVIEW_OUT"
```

It runs with bash in the issue's worktree, without arguments, **with your rights and outside
any sandbox**, and gets:

| Variable | Holds |
|---|---|
| `FACTORY_REVIEW_PROMPT` | File with the complete prompt, which also describes the result |
| `FACTORY_REVIEW_SCHEMA` | File with the JSON Schema of the result, for tools that can enforce one |
| `FACTORY_REVIEW_OUT` | File to write the result to |
| `FACTORY_REVIEW_BASE`, `FACTORY_REVIEW_HEAD` | The two commits; the change is `git diff` between them |
| `FACTORY_REVIEW_MODEL` | `REVIEWER_CODEX_MODEL` for `codex`, else empty |

It has reviewed when it exits with 0 and the result is valid: the JSON below, alone or in the
last fenced `json` block of a longer text. Every key is required and no other is allowed; the
first 50 findings count.

```json
{"findings": [{"severity": "important", "introduced": true, "path": "src/a.js", "line": 12,
  "title": "One line", "body": "What is wrong, when, and a fix", "repeats": null, "new_evidence": ""}]}
```

- `severity` is `critical`, `important` or `minor`. `introduced` is `false` for a problem that
  is older than this change. `line` is 0 and `path` is `""` when there is none.
- `repeats` names an earlier finding (`"F3"`) when it is the same one, and `new_evidence` says
  what is new about it. A problem reported again without its number counts as a new one, so the
  agent has to answer it again.
- It must not change the branch or leave files in the worktree, or the pass is void for every
  reviewer. Write scratch files elsewhere.
- What it prints goes to `runs/<run-id>/reviewers/<pass>/<name>.log`. When it exits with
  another code, the last line is the reason shown in the PR.
- At the time limit, and when it ends, what it started is stopped too, except a process that
  made a session of its own (`setsid`): end such a one yourself.

## Task contracts

A task contract is a short, checkable agreement about one issue: what it delivers, what it
must not do, how to tell that it is done, and how risky it is. `/factory:new` writes one
per issue with you, after the plan, in a plan document of the repository
(`docs/plans/<workstream>.md`, `CONTRACT_GLOBS`). The format is
[software-factory's](https://github.com/PaddyMc/software-factory), so a plan works in
either factory:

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

Eight keys are required; `scope`, `invariants` and `edge_cases` are optional; any other key
is reported and ignored. `factory plan validate` checks them: the keys, unique ids,
dependencies that exist and do not loop, no placeholder (`TODO`, `<NAME>`), and no
verification command that reaches outside the worktree (`gh`, `git push`, `curl`, `ssh`,
`sudo`...). The YAML read is a small safe subset (strings, lists, `>` and `|` blocks);
anything else is an error with its line.

`factory-feature --contract docs/plans/x.md#x-t01` puts the contract in the issue, pinned
by the same hash as the spec and plan, and records `task_id` and `depends_on` in the
handoff block. Without `--done-when`, the acceptance criteria are `done_when`. The factory
builds from the issue, so the plan document can be committed (and reviewed by the team)
on its own schedule.

What a contract changes in a run:

| Key | Used by |
|---|---|
| `goal`, `acceptance`, `non_goals`, `scope`, `invariants`, `edge_cases` | The implementer and the verifier, as binding input. The verifier checks each acceptance criterion by number; an unmet one rejects, and work in a non-goal is a scope finding |
| `verification` | The runner: after green gates, it runs each command in the worktree itself and needs exit 0 (`CONTRACT_VERIFY:`). A failing command is fed back like red gates |
| `non_goals` | The PR's **Out of scope** |
| `risk`, the whole contract | The PR's **How it was checked**, and the contract folded in the PR |
| `depends_on` | The order of work: the issue waits until the tasks it depends on have a pull request, and builds on top of an open one ([stacked PRs](running.md#dependent-tasks-and-stacked-pull-requests)) |

## The pull request description

A draft PR is written for the person who reviews it, in the order they need it. What a
change does and why comes first; the runner's machine-readable evidence comes last,
folded.

| Section | Written by | What it holds |
|---|---|---|
| Title | the verifier (the issue's title when it gave none), with `feat:` or `fix:` | What the change does, at most 72 characters |
| `Closes #N` | the runner | Closes the issue on merge (and `Fixes #original` for a bug) |
| **What & why** | the verifier | What changes for a user or maintainer, and the problem it solves |
| **Changes** | the verifier | At most five bullets, each naming its main files |
| **Out of scope** | the runner, from the task contract or the spec | The contract's `non_goals`; without a contract, the spec's `Non-goals` (or `Out of scope`) section |
| **What to check** | the verifier | What a human should look at before merging: open decisions, risky code with `file:line`, `[minor]` findings, follow-ups, the plan's "Review Focus" items |
| **How it was checked** | the runner | The gates line, the test proof, the verifier's verdict and round, `done_when`, the diff size; for a bug, the reproduction |
| Root cause (bugs) | the investigator, approved by you | As posted on the issue |
| **Answered during the run** | the runner | Only when you answered something while it was built: each question and your words |
| **Reviewers** | the runner, from the findings and the answers | Only with [independent reviewers](#independent-reviewers): for each one its passes, the findings fixed and declined, and the last commit it saw, or why it did not review; the declined findings with the reasons. Folded: all findings, and older problems it noticed. Text from a finding is cut short, and HTML, images, links and mentions in it do not work |
| Folded: evidence, the verifier's report, the implementer's notes | the runner, the verifier, the author | The raw `FACTORY_*` lines and run id, every finding, and the author's own account |

The summary comes from the verifier because it did not write the change and never saw the
author's reasoning (with reviewers, only the answers to their findings). An accepting verifier ends its reply with a block between
`FACTORY_SUMMARY: begin` and `FACTORY_SUMMARY: end`; the runner takes the last complete
one, caps each section, and scrubs it like everything it posts. When the verifier gives no
usable summary, the runner builds one from the diff (the files with the most changed
lines) and the verifier's `[minor]` findings, and says so under it.

The top part sits between `<!-- factory-summary:begin -->` and
`<!-- factory-summary:end -->`. When the factory [addresses your review](#review-loop-you-request-changes-on-the-pr),
it rebuilds that part for the whole PR as it is then, and keeps the rest of the
description (with any edits you made outside the markers). Edits inside the markers are
replaced. A PR opened by an older factory, without the markers, keeps its description and
only gets the comment.

The factory does not use the repository's own pull request template: every factory PR has
this shape, so a reviewer knows where to look.

## Existing tests that may change

With `TESTS_ARE_LOAD_BEARING=true` (the default) a run may add tests but never modify,
rename or delete an existing test file, because agents like to change assertions to match
wrong code. Some approved work has to change tests, though: deleting an unused API means
deleting its tests, and changing a default means changing the expected value. For those,
the issue lists the files, and you approve the list with the spec or bug report:

```markdown
## Tests that may change

<!-- factory-tests:begin -->
- `src/api/legacy.test.ts`: delete, covers only the removed legacy API
- `test/config.test.ts`: the expected default page size goes from 10 to 20
<!-- factory-tests:end -->
```

- **`/factory:new` proposes the list.** While drafting the handoff fields it searches for
  the tests that pin what the plan removes or changes, and suggests one entry per file
  with the reason, which says how far the change may go. It passes them to
  `factory-feature` / `factory-bug` as `--test-change "<path>: <reason>"`, which refuses a
  path that is not an existing test file on the base branch.
- **The content hash covers the list.** Editing it on GitHub afterwards makes the runner
  refuse the issue, like an edit to the spec.
- **Only those files open up, only for the stages that change code.** The hook lets the
  implementer and the fixer edit them, and the checks accept their modification, rename or
  deletion. Every other existing test stays locked. The investigator never gets the list,
  and a bug's regression test stays locked during the fix.
- **The agents are told the reasons.** The implementer may change each file only as far as
  its reason requires. The verifier checks each changed file against its reason: weakening
  or deleting checks of behavior that still exists is an `[important]` finding.
- **The PR shows what changed.** "Existing tests changed (approved in #N)" lists each file
  with modified, deleted or renamed, and the reason. `run.json` keeps the list
  (`tests_may_change`) and the changes (`tests_changed`).

Without such a list, an agent that finds that an existing test has to change stops and
asks, with the line ready to copy. Your [answer](running.md#when-an-issue-needs-you-answering)
can allow that file for the implementer and the fixer, with the same checks. Or change the
tests first by hand (a small commit on the base branch), and the factory does the rest.

## Review loop: you request changes on the PR

A draft PR is where you review. When it is not right yet, the factory can address your
comments instead of you fixing them by hand.

```mermaid
sequenceDiagram
    actor U as You
    participant GH as GitHub
    participant R as Runner
    participant A as Agent (receiving-code-review)
    participant V as Verifier

    U->>GH: you and other reviewers comment on the PR
    U->>GH: label the issue factory:changes-requested (factory-batch review N)
    U->>R: /factory:run (goes before new work)
    R->>GH: who applied the label? (must be in ALLOWED_AUTHORS)
    R->>GH: reviewers' comments since the last handover
    R->>R: worktree at the PR's head on origin (keeps commits you pushed)
    loop up to MAX_ROUNDS
        R->>A: the review, numbered R1..Rn
        A-->>R: commits + one answer per item: fixed, declined, answered
        R->>R: every item answered? checks on the whole PR
        R->>V: fresh review, told about the comments and the answers
        V-->>R: accepted or rejected
    end
    R->>GH: push to the same branch (no force)
    R->>GH: one comment answering each item, with evidence
    R->>GH: issue -> awaiting-review
```

1. **You review** on GitHub: a review, inline comments or plain comments on the PR.
2. **You start it**: `/factory:run` "address the comments on 57" (the PR's number or the
   issue's), or `factory batch review 57`, or add `factory:changes-requested`
   to the issue on GitHub. Whoever applies the label must be in `ALLOWED_AUTHORS`; the
   runner checks the label history. Other reviewers can comment, but only you decide when
   their review is complete.
3. **The runner picks it before new work**, and `MAX_REVIEW` does not hold it back. It
   finds the open PR of the issue's branch and collects the comments written after the
   factory last handed the PR over: by default **every reviewer's**
   (`REVIEW_COMMENTS_FROM=everyone`). On a public repository, where anyone can comment,
   it takes collaborators' comments only. Bots' comments count only with
   `REVIEW_BOTS=true`. With nothing to address, it puts the label back to
   `awaiting-review` and says why.
4. **It starts from the PR as it is on origin**, including commits you pushed yourself.
   The PR body carries a hidden marker with the commit where the change started, so the
   size limits and the "don't edit existing tests" rule apply to the whole PR, as for the
   first run. A bug's regression test stays locked.
5. **The agent uses `superpowers:receiving-code-review`**: it checks each comment against
   the code, fixes it with a failing test first when behavior changes, or declines it with
   the technical reason. It must not agree performatively, nor go beyond what the comments
   ask. Every item needs an answer; a missing one costs a round
   (`review_items_unanswered`).
6. **The usual checks run on the whole PR, then a fresh verifier**, told about the comments
   and given the one-line answers so it can judge what was declined. A weak reason for not
   doing what you asked is an important finding.
7. **The runner pushes to the same branch** (never forced; if someone pushed meanwhile it
   hands the issue back), posts one comment on the PR answering each item with the
   evidence, rebuilds the top of the [PR description](#the-pull-request-description) for
   the whole PR, and the issue goes back to `factory:awaiting-review`.

If you still are not satisfied, comment again and put the label back: the next run only
sees comments written after this handover.

## How the superpowers workflow maps onto the factory

| superpowers step | In the factory |
|---|---|
| `brainstorming` | You, inside `/factory:new` for a feature |
| `writing-plans` | You, inside `/factory:new`; the issue carries the whole plan, and `/factory:new` sizes it |
| `using-git-worktrees` | The runner: a worktree per issue, project setup, a green baseline |
| `subagent-driven-development` / `executing-plans` | The implementer, the method you chose in `writing-plans` |
| `test-driven-development` | Named in every implement, fix and review prompt; `prove-test.sh` checks the tests fail without the change |
| `verification-before-completion` | Named before the agent reports done; the runner's gates and verifier check again |
| `requesting-code-review` | The fresh verifier: same severities, and its `code-reviewer.md` checklist when installed |
| `receiving-code-review` | The review loop above |
| `finishing-a-development-branch` | The runner: push, draft PR, worktree cleanup. Merging is yours |
| `systematic-debugging` | Phase 1 evidence in `/factory:new`, with you; the rest in the two-phase bug flow |

