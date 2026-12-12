# How it works

The issue lifecycle, the feature flow, the two-phase bug flow, and the loop of work,
checks and verification that both flows share.

## Contents

- [Issue lifecycle (labels)](#issue-lifecycle-labels)
- [Feature flow](#feature-flow)
- [Bug flow: investigate, then fix](#bug-flow-investigate-then-fix)
- [The work, check, verify loop](#the-work-check-verify-loop)

## Issue lifecycle (labels)

```mermaid
stateDiagram-v2
    direction LR
    state "factory:ready-to-implement" as READY
    state "factory:in-progress" as PROGRESS
    state "factory:fix-review" as FIXREVIEW
    state "factory:awaiting-review" as REVIEW
    state "factory:needs-info" as INFO
    state "Closed" as CLOSED

    [*] --> READY: /factory-new
    READY --> PROGRESS: a run claims it
    READY --> INFO: broken handoff or hash mismatch
    PROGRESS --> FIXREVIEW: bug, root cause posted
    FIXREVIEW --> READY: you approve by putting ready back
    PROGRESS --> REVIEW: draft PR opened
    PROGRESS --> INFO: serious problem, blocked, out of rounds
    INFO --> READY: factory-release --to ready
    REVIEW --> CLOSED: you merge the PR
    CLOSED --> [*]
```

**An issue has exactly one state label at a time**, plus a kind label (`factory:feature`
or `factory:bug`) for filtering.

| Label | Means | Set by |
|---|---|---|
| `factory:ready-to-implement` | Allowed to run its next phase | `/factory-new`, or you |
| `factory:in-progress` | A run holds this issue | the runner |
| `factory:fix-review` | Bug: root cause posted, waiting for your approval | the runner, after the investigation |
| `factory:awaiting-review` | Draft PR open, your turn | the runner, on success |
| `factory:needs-info` | Handed back to you, with a comment saying why | the runner, when it stops |
| `factory:verified` (on the PR) | Passed the deterministic checks and the verifier | the runner |

Three details matter:

- **Back-pressure.** `awaiting-review` plus `fix-review` is the number of decisions
  waiting for you. When it reaches `MAX_REVIEW` (default 3), nothing new starts. The real
  limit of a factory is not how many agents can run but how much you can review.
- **Approving a root cause is putting `ready-to-implement` back.** The runner checks the
  label history: whoever applied it must be in `ALLOWED_AUTHORS`, and must have applied it
  **after** the investigation finished.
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

    U->>R: /factory-run
    R->>GH: count decisions waiting
    alt over the limit
        R-->>U: stop (exit 3)
    end
    R->>GH: read the issue (body, author, last editor)
    R->>R: check the handoff and the spec + plan hash
    R->>R: check that Claude Code starts
    R->>G: worktree .factory/local/worktrees/feat-N from the base
    R->>R: install dependencies, baseline gates
    opt REMOTE_CLAIM=true
        R->>G: push branch factory/feat-N, no force
    end
    R->>GH: label ready -> in-progress
    loop up to MAX_ROUNDS
        R->>I: implement the plan (later rounds: feedback, same session)
        I->>G: commit in the worktree (cannot push)
        R->>R: deterministic checks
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
    A["/factory-new, bug<br/>report + expected behavior<br/>+ redacted evidence"] --> B["Bug issue<br/>ready-to-implement"]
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
and the runner checks the diff afterwards. Diagnostic logging goes in the test file or in
`.factory-context/scratch/` (a folder that ignores itself).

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
| Types and lint are green | The test must fail on its assertion, not on a syntax error |
| All eight report sections present | Quick to read, and comparable across bugs |
| "Files to change" avoids `PROTECTED_GLOBS` | A fix in a protected area needs a human from the start |

On success, the runner posts the report on the issue together with its own
`REPRODUCE: status=FAILS_ON_UNFIXED_CODE` line. The branch `factory/fix-N` and the
worktree are kept for phase 2.

If the bug can't be reproduced, or the agent concludes it is environmental or external,
the issue goes to `needs-info` with the investigation report. That still helps: it says
what was tried and what data is missing.

### The stop: you approve the root cause

- **To steer the fix:** comment on the issue. Comments by people in `ALLOWED_AUTHORS`
  written after the report reach the fixer, ranked above the report. Other people's
  comments are ignored.
- **To approve:** put the `factory:ready-to-implement` label back, then `/factory-run`. A
  batch started with `all` picks it up by itself.
- **To reject:** close the issue, or `.factory/bin/factory-release N --to info`.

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
| "When you don't know, ask for help" | `status=blocked`: the issue comes back to you with the report |
| Three failed fixes: an architecture problem, ask | `status=blocked reason=architecture: ...` |
| Check recent changes | `git log`, `git show`, `git log -S` are allowed; `git bisect` is not, since it moves HEAD |

## The work, check, verify loop

Shared by the implementer (features) and the fixer (bugs).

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
    C6 -->|yes| VER["Fresh verifier<br/>feature or bug checklist"]
    VER -->|rejected| FIX
    VER -->|accepted| PR(["Draft PR"])
    FIX["Record the findings<br/>as feedback"] --> MORE{"Rounds left?"}
    MORE -->|yes| START
    MORE -->|no| PARK(["Hand back: needs-info<br/>+ comment, worktree kept"])
```

Problems fall into two kinds:

- **Fixable** (FIX): forgot to commit, edited an existing or locked test, red gates, a weak
  test, verifier findings. The runner sends back exactly those findings, resumes the same
  session and runs another round (up to `MAX_ROUNDS`, default 3).
- **Serious** (PARK): a protected path, code or tests over their size limits, `MISCONFIGURED` gates (a setup
  problem, not the agent's), a failed Claude call. The runner stops at once.

| Check | Why |
|---|---|
| Clean worktree with commits | Everything judged must be in a commit |
| `PROTECTED_GLOBS` | Auth, migrations, CI, the factory's config are never changed unattended |
| `MAX_CHANGED_LINES` (code), `MAX_TEST_LINES` (tests) | Nobody reviews a 2,000-line diff well. Code and tests are counted apart, added plus removed lines; lockfiles, binary files and snapshots are not counted, and a renamed file counts only its edited lines |
| No edits to existing or locked tests | Agents like to change assertions to match wrong code |
| Features add a test | `done_when` must be proven by a test |
| `gates.sh` | Types, lint, tests, build; its `FACTORY_GATES:` line is the verdict nobody argues with |
| `prove-test.sh` | Reverts every non-test file and runs the new tests: they **must fail** |
| Verifier | Reads the diff cold, without the author's story; rejects when unsure |

The implementer, fixer, investigator and verifier are **separate `claude` processes**, not
subagents of one session.
