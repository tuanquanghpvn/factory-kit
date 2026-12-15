# Answer a handed-back issue and continue where it stopped

Date: 2026-12-15. Status: draft, waiting for approval. Target release: 4.1.0.

## Intent

When the factory stops on an issue because it needs a human, the human answers where they
already are (an open Claude session, or GitHub) and the factory **continues the same work**:
same branch, same worktree, same Claude session. Today a feature that stops can only be
released, which deletes the worktree and the branch, and starts again from nothing.

Why: the human is often sitting in a Claude session when the question comes up. Losing the
work, and having no place to simply answer, makes a one-line question cost a whole run.

The execution model does not change. Work still runs in the background as `claude -p`
processes started by `factory-batch`, with their allowlist, guard hook, checks and fresh
verifier. `/factory:run` starts named issues; `/factory:loop` keeps listening.

## What happens today

- **Feature, agent blocked** (or out of rounds, or a fatal check): `park_claimed` comments on
  the issue, sets `factory:needs-info`, keeps branch and worktree. Putting
  `factory:ready-to-implement` back does not help: the runner finds the branch on origin,
  takes it for another machine's claim and exits 4. Only `factory release` gets it going,
  from zero. Features never read issue comments.
- **Bug fix phase:** comments are read (`write_guidance`), but once the fixer has committed
  anything the worktree is no longer at `INVESTIGATED_SHA` and the run is refused
  (`worktree_changed`).
- **Bug investigation:** already resumes from its branch with the human's comments
  (`bugs/N/investigation.env`, `RESUME=1`), in a fresh Claude session.
- **Claude usage limit on a feature:** nothing was asked, yet `stop_for_usage_limit` deletes
  the worktree and the branch, local and on origin, and requeues the issue.
- **Hearing about it:** `factory-batch wait` returns only when the whole batch has ended.
- **A batch with `--all`** (what the loop starts) tries a handed-back issue once
  (`tried()`), so an issue answered meanwhile waits for the next batch.
- Already there: the Claude session id of every call is in `run.json`, and `agent_turn`
  resumes a session between rounds, falling back to a fresh one with the same prompt.

## Goals

1. An answer given in an open Claude session is saved on the GitHub issue and the issue
   continues in its worktree; a feature or a fix also resumes its Claude session.
2. An answer given on GitHub (comment, then `factory:ready-to-implement`) does the same.
3. Both go through one path: the issue is the record, `factory-run N` is the only code that
   resumes. The loop has no answer channel of its own.
4. An open session hears about a question when it is asked, not when the batch ends.
5. A feature stopped by a Claude usage limit continues after the reset, without a question.

## Non-goals

- Implementing inside the human's own session, or the human driving the agent's session.
- A run that stays alive waiting for an answer.
- Resuming a run killed without a chance to clean up (power loss, `kill -9`). It stays
  `factory:in-progress` as today.
- Resuming on another machine than the one that ran: worktree and Claude session are local.
- Resuming a handed-back **review round** (`factory:changes-requested`). Later work; it keeps
  today's behavior. What the human answered still reaches it, see *Verifier*.
- Approving a bug's root cause from the session. It stays a label on GitHub.

## Anti-goals

- Weaker guarantees. An answer never widens protected paths, size limits, a bug's locked
  regression tests, the allowlist or `ALLOWED_AUTHORS`. The one thing it can add is a named
  existing test file that may change, see *Existing tests*.
- An agent that asks more often. The bar for stopping stays where the prompts put it.
- Claude answering for the human. Only words the human gave or confirmed are posted.

## Approaches considered

| Approach | Gains | Costs |
|---|---|---|
| **Stop, save, resume (chosen)** | Nothing waits; survives a closed session or a restart while it waits; works for run and loop; extends what investigations do | A new process per answer; an old session is read again, which costs tokens |
| Keep the run alive until the answer | Continues at once | Holds the batch's only slot; lost with the process, so it needs the first one anyway |
| The human opens the agent's session (`claude --resume`) | Direct talk | Another terminal; loses guard and allowlist unless settings are passed again; the runner must still take over |

Before that, running the whole workflow inside the open session was considered and dropped:
it loses the per-role allowlist and guard, or needs most of `factory-run` split up.

## Design

### The flow

```text
answer in a session ──> factory-batch answer 12 ──┐
                        comment, label ready,     │
                        queue first in the batch  ├─> factory-run 12
answer on GitHub ─────> comment, label ready ─────┘     saved state found:
                        picked up by the loop,          same worktree, resumed session
                        or by /factory:run 12
```

### The question

The implementer, fixer and investigator prompts, `revise.md` and the new resume prompt ask
an agent that stops to put what it needs in a block, above its final status line:

```text
FACTORY_QUESTION: begin
Should the CSV use a comma or a semicolon? The spec does not say.
- comma (recommended): what the import page reads
- semicolon: what Excel expects in a French locale
FACTORY_QUESTION: end
```

- Everything it needs is asked at once, readable without the code, options when there are.
- The runner takes the last complete block, sanitized and scrubbed like other agent text.
  Without one, the `reason=` line is the question.
- Other hand-backs get a runner-written text: what stopped it, and that the human may give
  guidance or just say to continue.
- It goes into the hand-back comment, the saved state and `run.json`.
- The thresholds in the prompts for stopping do not change.

### Saved state

On a hand-back in the feature or fix phase the runner writes `parked/N/` in the
repository's data folder: the phase; run id, time and time of the **first** hand-back; HEAD;
a fingerprint of uncommitted changes; `BASE`, `BASE_SHA`, `IMPL_BASE`, `TRUNK`,
`STACKED_ON`; the approved content hash; the working agent's Claude session id; the reason
category; the question. `IMPL_BASE` matters most: measured from anywhere else, the size
limits and the proof of the tests are wrong.

Investigations keep `bugs/N/investigation.env` and resume in a fresh Claude session, as
today. They gain the question and the fingerprint, so leftovers of the investigator itself no
longer block a resume; changes made after the hand-back still do. A fix keeps using
`bugs/N/state.env` for the approved root cause and locked tests.

The state is removed when a PR opens and by `factory release`, and earlier answers end with
it: a run after a release starts without them. A new hand-back replaces the state, keeping
the first hand-back's time.

| Stopped by | What continues it |
|---|---|
| `agent_blocked`, `agent_blocked_architecture` | The answer |
| `rounds_exhausted`, `check:*`, `verifier_no_verdict`, `claude_call_failed` | Guidance, or "continue" |
| `budget_exceeded`, `stopped_by_user`, `runner_crashed` | "Continue"; a resumed run has its own per-run budget |
| `usage_limit`, feature | Nothing: back to ready, resumes after the reset |
| `usage_limit`, bug | `ready` put back after the reset, as today; the fix now keeps its commits |
| `investigation_*` | The answer, as today |
| `verifier_changed_branch`, `check:prove_restore_failed` | Nothing: the worktree cannot be trusted, release only |

A run stopped after the claim but before `IMPL_BASE` is known saves nothing: nothing was
built, and release is right. Issues handed back by an older version have no state and
behave as today.

### Resuming

`factory-run N` with saved state for an issue labeled ready:

1. Author, editor, handoff and content hash are checked as for any run. A hash other than
   the saved one is refused: the approved work changed, so start over.
2. The worktree must be as the hand-back left it: same commit, same uncommitted changes.
   Otherwise it is refused (`worktree_changed`). A missing worktree is made again from the
   branch, dependencies installed; uncommitted changes are then lost, and the log and the
   prompt say so. A missing local branch is refused and points to `factory release`.
3. The issue lock (`bugs/N.lock`, today bugs and reviews only) is taken, so a session and
   the loop cannot resume the same issue twice.
4. No claim commit, no baseline gates, no spec commit: they were done. Label to
   `factory:in-progress`.
5. Guidance: comments by `ALLOWED_AUTHORS` that the factory did not write, since the first
   hand-back, with the questions they answer, in `guidance.md`.
6. The first agent turn uses a new prompt, `prompts/resume.md`, in the saved Claude session
   with the same settings and environment as any turn. The prompt stands on its own (inputs,
   rules, commits so far, question, guidance), because a session that no longer opens falls
   back to a fresh one with that prompt.
7. Then the usual loop: checks, verifier, up to `MAX_ROUNDS` new rounds.

**`ready` without an answer.** For `agent_blocked*` the run is refused when no comment by
`ALLOWED_AUTHORS` followed the last hand-back: it would only ask again. For every other
reason `ready` alone means "continue". Investigations resume either way, as today.

**A refused resume is said on the issue.** It claims nothing, keeps the saved state, comments
why and how to go on, and puts the issue back to `factory:needs-info`. Left ready, the loop
would try it again at every check, with a Claude preflight call each time, and whoever
answered on GitHub would not hear about it.

An answer is binding on what it answers and wins over the plan and the spec there. It cannot
change the hard rules. If it changes most of the work, the agent stops and says the issue
needs a new spec.

**Stacked issues** resume on the base they were built on. If that PR merged meanwhile and its
branch is gone, the PR opens against the trunk with the same marker, and `factory restack`
moves it as it does when GitHub retargets one.

### Usage limit on a feature

`stop_for_usage_limit` saves the state and keeps worktree and branch, local and on origin,
then requeues as today. The loop's pause until the reset is unchanged. Consequence: another
machine can no longer take that issue; `factory release` frees it. So that another machine's
loop does not try it at every check, the list of runnable issues leaves out a ready issue
whose branch is on origin when this machine has no saved state for it.

### Existing tests

An agent often stops because an existing test pins behavior the spec changes, and the issue
does not list that test under "Tests that may change". The list is part of the approved hash,
so today the only way on is a new issue. The answer can therefore allow it, in the format the
issue uses:

```text
- `test/export.test.ts`: update the expected separator
```

- Such a line counts in a comment by `ALLOWED_AUTHORS` after the first hand-back, at the
  start of a line (so a quoted one does not). `factory-batch answer 12 --test-change "PATH:
  REASON"` writes it, with the checks `factory-feature --test-change` has.
- It joins the issue's own list for this run: the guard, the checks, the verifier's note and
  the PR's table of changed tests already work from that list.
- Only named existing test files, only for the implementer and the fixer. Never a bug's
  locked regression test, protected paths or size limits: those need a new issue or a
  config change, and the hand-back says so instead of inviting an answer that cannot help.
- The question names the file and why, and the hand-back comment has the line ready to copy.

### Verifier

The verifier gets the questions and the human's answers as binding input, through the
existing `{{REVIEW_NOTE}}` placeholder, so per-repository prompt overrides keep working. It
still gets none of the author's reasoning. Without this it would reject code that follows an
answer the spec does not contain.

The PR description gets a short section "Answered during the run" with each question and
answer. Later review rounds on that PR give the same answers (and allowed test changes) to
the agent and the verifier. The saved state is gone by then, so the PR's factory marker keeps
the time range they came from, first hand-back to PR, and they are read again from the issue.

### `factory-batch answer N`

Follows `factory-batch review`:

1. Accepts an issue or PR number, and the answer as text, a file or standard input.
2. Refuses, changing nothing, when the issue is not handed back, has no saved state on this
   machine, the answer is empty or holds a factory marker, or this `gh` account is not in
   `ALLOWED_AUTHORS` (its comment would be ignored).
3. Posts one comment: the question quoted, then the human's words exactly. The quote is
   scrubbed; the human's words are not altered.
4. Then the label, `needs-info` to `ready-to-implement`. In this order, so the loop cannot
   start before the answer is there.
5. Puts the issue **first** in the running batch's queue, or starts a batch for it. If Claude
   Code does not start, the answer stays on the issue and the message says so.

With another issue running, this one is next: one at a time stays the default.

### Hearing about questions

- `factory-batch wait --question [--seen RUN_ID ...]` returns when an issue waits for the
  human whose run is not in `--seen`, or when the batch ends, and prints what it found. Plain
  `wait` is unchanged.
- `factory-loop wait [--seen RUN_ID ...]` does the same across batches, until the loop is off
  in this repository.
- `factory-status` shows the question under "Handed back to you", with how to answer. Issues
  without saved state look as today.
- Notifications still carry titles and links only, never the question.

### Skills

- **`/factory:run`**: waits with `--question` in the background. On a question: show issue,
  question, options, commits so far and the agent's summary; ask the human; run `answer` with
  their words; wait again. Bare `/factory:run` shows open questions first, whoever started
  the run. "12: semicolon" is an answer too. The skill may explain or look at the code, but
  never answers by itself, and confirms any wording that is not the human's own.
- **`/factory:loop start`**: after starting, the session keeps listening with `factory-loop
  wait`, the same way. Closing it changes nothing for the loop.
- **`/factory:status`**: shows questions, stays read-only, points to `/factory:run`.

### Loop, batch and back-pressure

- An issue that was handed back and is ready again runs again in the same `--all` batch.
- Order: review changes, then answered or requeued issues, then new work. `factory-run`
  without a number picks the same way.
- **Questions count toward `MAX_REVIEW`**, with draft PRs and root causes: issues in
  `needs-info` with saved state on this machine. One shared count serves the runner, batch,
  loop, status and stats.
- Resumes are never held by the limit, like review changes: they finish work in flight.
- `MAX_REVIEW` defaults to 8 (was 3). Done with this design, separately.
- Tasks that depend on a waiting issue keep waiting; others run.

## Constraints

- bash 3.2, `jq` and `perl` as in the rest; state files are read back safely quoted, as
  `investigation.env` is.
- The guarantees in CONTRIBUTING.md hold. Nothing is written into the served repository.
- Docs, prompts, skills and messages in English. Behavior changes come with tests in
  `tests/run.sh`, docs and a line under `## Unreleased`.
- The existing investigation-resume tests keep passing, with one change on purpose: a refused
  resume now leaves the issue in `needs-info`, not `ready`. The test that a usage limit
  removes the branch and worktree changes on purpose too.

## What must be shown to work

With the fake `claude` and `gh`:

- A blocked feature answered by command, and by comment and label, resumes: same worktree,
  `--resume` with the saved session, no second claim, diff and proof measured from the first
  `IMPL_BASE`, PR opened, state gone.
- A session that does not open: a fresh one with the same prompt finishes.
- A fix that had commits resumes, regression test still locked.
- Uncommitted changes survive; a worktree changed by someone else is refused, with a comment
  and `needs-info`, and the loop does not try it again.
- `agent_blocked` with `ready` but no answer is refused the same way.
- An existing test allowed in an answer may change, and shows in the PR; one that was not
  named, a quoted line, or one from someone not allowed does not count.
- A ready issue whose branch is on origin and has no state here starts no batch.
- Comments by people not allowed, and the factory's own, do not count as answers.
- The verifier gets question and answer, also in a later review round. Answers do not relax
  protected paths, size limits or locked regression tests.
- Stopped twice: the second resume still has the first answer. After a release, none.
- Usage limit: worktree and branch kept, resumed after the pause.
- `answer`: each refusal changes nothing; comment before label; first in the queue.
- `wait --question` returns while the batch still runs, and not twice for one run.
- In an `--all` batch: an answered issue runs in the same batch, before new work, also at the
  limit; unanswered questions stop new work at `MAX_REVIEW`.
- `release` removes the state and says what is lost.

## Docs to update

`how-it-works` (labels, hand-back, usage limit), `running` (answering, waiting, the loop),
`troubleshooting` (the reasons table and "Run it again"), `configuration` (data folder,
`MAX_REVIEW`), `history-and-improvement`, `development`, `security` (who can answer), README.

## Left to the builder

File and field names inside the state, the fingerprint method, how the queue is edited
without losing entries, how `wait` polls, message wording, and the split into commits. A
sensible order: the runner's resume with the GitHub path, then the usage limit, then
`answer` and `wait`, then the skills and docs.
