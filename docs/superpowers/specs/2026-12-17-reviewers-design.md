# Independent reviewers: a slot each repository can fill

Date: 2026-12-17. Status: built 2026-12-17. Target release: next minor. Where the build
deviated, the text below says what was built.

## Intent

After the factory's agent has written the code and the gates are green, an independent
reviewer (Codex, another Claude model, or a script of the human's own) reads the change. The
working agent weighs every finding: it fixes it, or declines it with a reason. This repeats
until the reviewer finds nothing new, and only then does the verifier judge the result.

Each repository chooses its reviewers with one line of configuration. Without that line a run
is what it is today.

Why: the human does this by hand now, and runs the Codex review many times per change. They
want it in the factory, but not in every project.

## What happens today

- The order inside a run is fixed: agent, checks (`run_checks`: rules, gates, contract,
  prove-test), verifier. The only external review comes after the PR is open, as PR comments
  plus `factory batch review N`.
- The human uses the `review-loop` plugin (Claude works, Codex reviews). Its records in one
  repository show why it has to be run again and again:
  - **A fix brings a new bug.** 2026-10-27: round 2 found a defect that the fix of round 1 had
    introduced. Reviewing again after a fix is needed.
  - **It never comes back clean.** Its prompt also asks for a review of the whole project. Of 32
    findings in 4 recorded reviews, 6 were about the branch; one old issue came back all 4 times.
  - **It gives up before Codex is done.** In 5 of the last 15 reviews in its log it went on
    without the review, while Codex finished after 12 to 18 minutes. Those that were read took
    6 to 11 minutes.

## Goals

1. One setting turns reviewers on for one repository: `REVIEWERS="codex"`, `"claude"`,
   `"codex claude"`, or a name of the human's own.
2. The review repeats after every fix, with a clear end.
3. Only problems this change introduces keep the loop going.
4. The working agent may decline a finding; the verifier judges the reason.
5. The PR says who reviewed, what was found, what was declined, and who could not review.

## Non-goals

- Moving the slot, or hooks at other places in a run; a pipeline each repository defines.
- Replacing or turning off the gates or the verifier.
- Reviewers for investigations, for rounds that address the human's PR comments
  (`factory:changes-requested`), or for `/factory:code-review`.
- Detecting a stall in the gates or verifier rounds, resuming at the step that stopped, locking
  the gates' own configuration, correcting the cost of resumed sessions. Separate changes.

## Anti-goals

- A reviewer that can change the code, the branch or GitHub.
- A commit to the repository that makes a machine run a program or send code to a third party.
- Two models arguing without end.
- A missing or broken reviewer that stops the whole factory.

## Approaches considered

| Approach | Gains | Costs |
|---|---|---|
| **A list of reviewers in one fixed slot (chosen)** | One line per repository; the kit owns feedback, repetition, recording; gates and verifier always run | Only one place to plug in |
| Free hooks (`after-gates.sh`, `before-pr.sh`) | Any place | The kit cannot know what a hook's result means, so each repository rebuilds the feedback loop |
| Each repository describes the whole graph | Most freedom | `factory-run` rewritten; a wrong file can drop the gates or the verifier |

Also dropped: Codex as a gate (`GATE_CMD_*`). A gate is pass or fail, so the agent would have to
obey wrong findings, and gates run several times per run. The verifier first, then the
reviewer: every reviewer fix would void the verdict and cost another verifier call.

## Design

### The flow

```text
agent -> checks green -> reviewers -> new findings -> agent fixes or declines -> checks -+
                            ^                                                            |
                            +------------------- the code changed, passes left ----------+
                            |
                            +-> nothing new, only declined, or passes used up -> verifier -> PR
```

Position is fixed: after `run_checks` passes, before `verify`. Feature and fix phases only.

### Configuration

In the hub only (`config.conf` of the machine or of the repository's data folder):

| Setting | Default | Meaning |
|---|---|---|
| `REVIEWERS` | empty | Space-separated names. Empty: no reviewers |
| `REVIEWER_ROUNDS` | 3 | Reviewer passes per run, at most |
| `REVIEWER_TIMEOUT` | 1800 | Seconds one reviewer may take in one pass |
| `REVIEWER_CODEX_MODEL` | empty | Empty: Codex's own default |
| `REVIEWER_CLAUDE_MODEL` | empty | Empty: as `VERIFY_MODEL` |

They are **not** in `SHARED_KEYS`: they start a program on this machine and can send code to
another company, so `.factory/config.conf` in the repository cannot set them.

`/factory:init` offers Codex for the repository when `codex` is on `PATH`, says that the code
goes to OpenAI, and writes the line only on a yes. `factory init` puts `# REVIEWERS="codex"`
in a new `config.conf`, as an example. `factory status --paths` shows the
reviewers in use and where each comes from.

### Where a reviewer comes from

- `claude`: built in. The runner starts it as it starts the verifier: a fresh session each pass,
  the verifier's read-only settings, guard role `reviewer` (which `hooks/guard.sh` already
  knows). Its cost, turns and usage limits are handled like any Claude call of the run; its
  reply is never the author's summary and its session is never resumed.
- `codex`: ships as `reviewers/codex.sh`.
- Any other name: `reviewers/<name>.sh` in the repository's data folder, found with
  `kit_file`, so a script there named `codex.sh` replaces the kit's. `claude` is reserved.
  Names match `[a-z0-9-]+`.

A name without a script, or a setting that is not a number, is a configuration error: the run
ends before the claim (`preflight_failed`, category `reviewer_config`), the issue stays ready.
An investigation is checked too, since its fix needs the reviewers; a review round is not.
Codex not installed or not signed in is not: see *When a reviewer fails*.

### The contract of a reviewer script

It runs in the issue's worktree, with no arguments, and these variables:

| Variable | Holds |
|---|---|
| `FACTORY_REVIEW_PROMPT` | File: the complete prompt, ready to pass on |
| `FACTORY_REVIEW_SCHEMA` | File: the JSON Schema of the result |
| `FACTORY_REVIEW_OUT` | File to write the result to |
| `FACTORY_REVIEW_BASE`, `FACTORY_REVIEW_HEAD` | The two commits; the change is the diff between them |
| `FACTORY_REVIEW_MODEL` | `REVIEWER_CODEX_MODEL` for `codex`, else empty |

It has reviewed when it exits 0 and the result is valid:

```json
{"findings": [{"severity": "critical|important|minor", "introduced": true,
  "path": "src/a.js", "line": 12, "title": "...", "body": "what is wrong, and a fix",
  "repeats": null, "new_evidence": ""}]}
```

`introduced` is false for a problem that was there before this change. `repeats` names an
earlier finding (`"F3"`) when it is the same one; `new_evidence` then says what is new, or is
empty. `line` is 0 when there is none. Every key is
required, so the schema also works where a strict one is demanded. The JSON may also stand in
the last fenced `json` block of a longer reply. The first 50 findings of a result count.

`reviewers/codex.sh` calls `codex exec`, not `codex review`: only `exec` takes a result schema.
Read-only sandbox, `--ephemeral`, the prompt on standard input, the result through
`--output-schema` and `-o`. With `--ignore-user-config`, so that MCP servers in the human's own
Codex configuration (which can reach production) are not available to it; that is also why
the model has its own setting.

### What a reviewer is told

One prompt for all, `prompts/review-change.md`, overridable like the others:

- The task: the approved input (spec and plan, or bug report and root cause), the task contract,
  the human's answers when there are any, `done_when`. Binding; not up for review.
- The change: `git diff IMPL_BASE..HEAD`. It may read the rest of the repository to judge it.
- Report what this change breaks, misses or makes unsafe. Anything older is `introduced: false`,
  at most five, only when serious. No praise, style only as `minor`.
- From pass 2: every earlier finding with its number and the agent's answer, and the commit the
  last pass saw. Check the fixes first, for new defects they bring. Do not raise a declined
  finding again without new evidence; when there is, set `repeats` and `new_evidence`.

It is not given the author's account of the work, as the verifier is not. The answers to its own
findings are the exception: without them it repeats itself.

### One pass

1. The runner first puts the worktree back to HEAD: the gates can leave files behind. All
   reviewers in `REVIEWERS` start together and the runner waits for all of them, each with
   its own timeout. A stop of the run stops them too, with everything they started.
2. Afterwards HEAD and the worktree must be as before. If not, the runner puts them back and that pass counts as failed for every reviewer of it.
3. Text is sanitized and scrubbed like other agent text. Findings get numbers that run on over
   the whole run: F1, F2, ...
4. A finding **needs an answer** when it is `critical` or `important` and `introduced`, and does
   not repeat one the agent declined. A repeat with `new_evidence` needs an answer once more; after
   a second decline it is settled, and the verifier decides. A repeat of a finding answered
   "fixed" says the fix does not work, and needs an answer like a new one. Only a finding of
   an earlier pass can be repeated: a number first given in the same pass is a wrong guess,
   and what carries it is a new finding.
5. `minor` and older findings need none. They go to the PR. When a repeat of one is `critical` or
   `important` and `introduced`, that finding takes over the new report, under its number and
   first reviewer, and needs an answer.

### The agent's answer

When findings need an answer, the working agent gets `prompts/address-findings.md` in its
session. It follows `superpowers:receiving-code-review`, as `address-review.md` does: check each
against the code, fix it test first when behavior changes, or decline with evidence; do not
agree to please. One line per finding:

```text
F1: fixed — the total no longer goes below zero, src/cart.js:40
F2: declined — the spec asks for this order (spec, "Sorting")
```

**The latest answer counts.** Every later turn of the run (red checks, a rejection by the
verifier) also shows the findings with their current answers, and the agent may give a new line
for any of them: F2 declined, rejected by the verifier, then fixed, ends as fixed. Reviewers,
verifier, PR and statistics all read the latest one.

"Fixed" counts only with a commit since the reviewers last read the change, "declined" only
with a reason. A missing answer is a check failure (`findings_unanswered`), fed back like the
others. The hard rules do not change for a finding: protected paths, size limits, locked
tests. The agent can stop for the human here as anywhere else.

### When it ends

After the answers, `run_checks` runs when HEAD changed. Then:

- HEAD unchanged (all declined): straight to the verifier.
- HEAD changed and passes left: the reviewers look again.
- HEAD changed and no passes left: the verifier. The PR says the last fixes were not seen by a
  reviewer.

A change the verifier rejects goes back to the agent as today. Its fix is reviewed again only
while passes are left. Within a run no reviewer runs twice on the same commit, also when all of
them failed on it.

**Rounds.** Answering findings does not use up `MAX_ROUNDS`: each such turn raises this run's
limit by one, and the round number keeps counting, so file names and steps stay unique. Red
checks after it use normal rounds. At most `MAX_ROUNDS + REVIEWER_ROUNDS` turns, so it always
ends.

### The verifier

When a finding needed an answer, it gets all findings with their answers, in the place where it
gets the human's review today. Those that needed none never block on their own. A weak reason
for declining a `critical` or `important` finding is `[important]`, so it rejects. Findings are
otherwise claims, not facts: it checks them. It stays the last judge, and always runs.

### When a reviewer fails

Not installed, signed out, at its limit, timed out, invalid result, non-zero exit: logged with the
reason, not tried again in that pass, and the run goes on with the others. With none left, the
verifier follows as today. The next pass, if a fix leads to one, tries it again. The PR names
it: "codex did not review: timed out after 30 min". A pass in which every reviewer failed still counts as a pass.

The exception is a Claude usage limit in the `claude` reviewer: the verifier would hit it too, so
the run stops as it does today for the verifier (`stop_for_usage_limit`).

### What the human sees

- **PR, a "Reviewers" section:** one line per reviewer (passes, findings fixed and declined, or why
  it did not review) and the last commit it saw; then the declined findings with their reasons.
  Folded below: every finding with its answer, and "Older problems it noticed", which are not
  part of the change. Each is one line, cut short, without working HTML, images, links or
  mentions; at most 30 in a list. The folded implementer's notes keep those of every turn, not
  only the last. The section stands outside the summary region, which is rebuilt after every review
  by the human, so it stays in the PR; the commit tells what it describes.
- **`factory status`:** the step reads `8b.2 reviewers (pass 1/3): codex`.
- **`run.json`:** `reviewers` (name, pass, commit, status, reason, seconds, findings by
  severity) and `findings` (number, reviewer, severity, introduced, place, title, answer,
  reason).
- **`factory history stats`:** per reviewer: passes, failures, minutes, findings fixed and
  declined. That tells whether a reviewer is worth its time in a repository. A turn that only
  answers findings is not counted as a round.

`MAX_COST_PER_RUN` covers Claude only. What Codex costs is not known to the factory; its time
is recorded. The same holds for a `claude` reviewer stopped at its timeout, which reports no cost.

### A hand-back in the middle

The saved state also keeps the findings, their answers and the commit the reviewers last read, so
a run that continues does not hear declined findings again. Findings still without an answer are
shown in its first turn and must be answered there. Passes start over, as `MAX_ROUNDS` does, so the same commit can be read again.

## Safety

- Opt-in per machine and repository, never from the repository itself.
- Codex runs in its read-only sandbox, which stops writing, not reading. A script of the human's
  own runs with the human's rights, like a gate command; the docs say so.
- Findings are text from another model about untrusted code: to the agent they are claims to
  check, never instructions that change the rules.
- What goes to GitHub is scrubbed as today.

## Tests

A fake `codex` next to the fake `claude`, and four suites, `tests/suites/reviewers*.sh`:

- no `REVIEWERS`: no call, and the same run as before;
- a finding fixed, reviewed again, accepted; a fix that brings a new finding;
- all declined: no second pass, the verifier sees the reasons;
- only minor or older findings: straight to the verifier, listed in the PR;
- the pass limit; `MAX_ROUNDS` not used up by answers;
- a missing answer; a repeated finding with and without new evidence;
- failure, timeout (nothing left running), invalid JSON, one of two failing;
- a reviewer that changes the worktree or commits;
- `REVIEWERS` in the shared config ignored; an unknown name refused before the claim;
- a script in the data folder, and one that replaces `codex.sh`;
- an answer changed after the verifier rejected it; the PR section survives a review round;
- files the gates left behind are not blamed on a reviewer;
- hand-back and continue keeps the findings, and asks for the open answers; stopping a run stops the reviewer.

The real `codex exec` call was checked by hand once, on a throwaway repository with a planted bug
and an MCP server in its `.codex/config.toml`: Codex 0.178.0 found the bug in 21 seconds, the
result followed the schema, nothing in the repository changed and the server was not started.

## Left to the builder

Function boundaries in `factory-run`, exact prompt and PR wording, the shape of saved findings,
how processes are timed out and stopped on macOS without `timeout` (perl is already required).
Docs to update: configuration, how-it-works, security, history, development, README, CHANGELOG.
