# How it works

The factory turns an approved GitHub issue into a draft pull request, checks its own work on
the way, and stops whenever a decision is yours. This page starts with the basics and then
goes through each part in detail. Prefer pictures? Open [guide.html](guide.html) in a browser.

## Contents

- [The basics](#the-basics)
- [Words used in these pages](#words-used-in-these-pages)
- [Starting work: `/factory:new`](#starting-work-factorynew)
- [Issue lifecycle (labels)](#issue-lifecycle-labels)
- [Feature flow](#feature-flow)
- [Bug flow: investigate, then fix](#bug-flow-investigate-then-fix)
- [The work, check, verify loop](#the-work-check-verify-loop)
- [How the superpowers workflow maps onto the factory](#how-the-superpowers-workflow-maps-onto-the-factory)

On pages of their own: [issues and task contracts](issues.md), [independent
reviewers](reviewers.md), [pull requests](pull-requests.md).

## The basics

1. **You describe the work** with `/factory:new` and approve the GitHub issue it writes.
2. **A run takes the issue**, because you typed `/factory:run 12` or because the
   [loop](running.md#the-loop-working-by-itself) is on. It makes a separate copy of your code
   (a git worktree), so your own files are never touched.
3. **Claude writes the code** and commits it there.
4. **Scripts check it:** types, lint, tests, and whether the new tests really fail without the
   change. Anything red goes back to Claude.
5. **Others read it:** [independent reviewers](reviewers.md), if you turned them on, and then
   always a verifier, a fresh Claude session that did not write the change.
6. **You get a draft pull request.** You review it, ask for changes or merge it. The factory
   never merges.

For a **bug**, one stop comes before step 3: the factory finds the cause, proves it with a
failing test, and waits for you to approve it.

When it cannot go on, it saves the work and asks you a question. You
[answer](running.md#when-an-issue-needs-you-answering), and the same work continues.

## Words used in these pages

| Word | Means |
|---|---|
| **Runner** | The script that does all of this (`factory run`). It decides what happens next; the agents only do the step they are given |
| **Agent** | A Claude session with one job: implementer (writes a feature), investigator (finds a bug's cause), fixer (fixes it) |
| **Gates** | Your project's own checks: types, lint, tests, build. Green means all passed |
| **Verifier** | A fresh Claude session that reads the finished change and accepts or rejects it. Always on |
| **Reviewer** | Codex, another Claude session or your own script that looks for problems before the verifier does. Optional |
| **Round** | One turn of writing and checking. A run has at most `MAX_ROUNDS` (3) |
| **Hand-back** | The run stops and the issue comes back to you with a question, its work saved |
| **Hub** | `~/.factory-hub`, the folder on your machine with settings, logs and history |
| **Worktree** | A separate working copy of the repository, one per issue |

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
  gets a [task contract](issues.md#task-contracts); the parts of a split depend on each other and
  are all queued, to be built as [stacked PRs](running.md#dependent-tasks-and-stacked-pull-requests).
- **Bug:** the session only gathers evidence (read the errors, pin down reproduction,
  check recent changes). It adds no instrumentation, tests no hypothesis and fixes
  nothing: the factory investigates with a fresh context and a failing regression test,
  and stops for you to approve the root cause.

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
| No edits to existing or locked tests | Agents like to change assertions to match wrong code. The only exceptions are the files the approved issue lists under [Tests that may change](issues.md#existing-tests-that-may-change) |
| Features add a test | `done_when` must be proven by a test |
| `gates.sh` | Types, lint, tests, build; its `FACTORY_GATES:` line is the verdict nobody argues with |
| `prove-test.sh` | Reverts every non-test file and runs the new tests: they **must fail** |
| Verifier | Reads the diff cold, without the author's story, from the approved input and your answers on the issue, if any (binding where they answer something); rejects when unsure, but never for work the spec does not ask for (code the change leaves unused is a `[minor]` follow-up unless the spec removes it; the implementer leaves it in place and lists it in its summary). Findings are `[critical]`, `[important]` or `[minor]`, as in `superpowers:requesting-code-review`: any critical or important finding rejects. When superpowers is installed, it also reviews against that skill's `code-reviewer.md` checklist, and for features it runs the plan's own verification steps |

The implementer, fixer, investigator and verifier are **separate `claude` processes**, not
subagents of one session.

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
