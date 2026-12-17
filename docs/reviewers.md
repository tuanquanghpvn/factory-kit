# Independent reviewers

A second opinion on every change, if you want one: who can give it, what it costs, and how the
agent has to answer.

## Contents

- [Turn it on](#turn-it-on)
- [What a reviewer is told](#what-a-reviewer-is-told)
- [Which findings need an answer](#which-findings-need-an-answer)
- [When it ends](#when-it-ends)
- [When a reviewer fails](#when-a-reviewer-fails)
- [A reviewer of your own](#a-reviewer-of-your-own)

## Turn it on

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
[round on your PR comments](pull-requests.md#review-loop-you-request-changes-on-the-pr) or
`/factory:code-review`.

## What a reviewer is told

Every reviewer gets the same prompt (`prompts/review-change.md`, which a repository can
[override](configuration.md#per-repository-overrides)): the approved task, your answers on
the issue, the commits to compare, and from the second pass on the earlier findings with the
agent's answers. Like the verifier it does not get the author's account of the work. It only
reports. A pass in which the branch or the worktree changed is void: the runner puts them
back and uses no finding of it.

## Which findings need an answer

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

## When it ends

The verifier is next as soon as one of these is true:

- The reviewers found nothing that needs an answer, or none of them could review.
- The agent declined everything, so there is no new commit to read.
- `REVIEWER_ROUNDS` passes are used (default 3). The PR then says when no reviewer saw the
  last fixes.

A change that the verifier rejects is read again after the next fix, while passes are left.
When the issue is [handed back](running.md#when-an-issue-needs-you-answering), the findings
and their answers are saved with the work: the next run begins with the open ones, knows what
was declined, and has all its passes again.

## When a reviewer fails

Not installed, not signed in, out of quota, over `REVIEWER_TIMEOUT` (30 minutes), or a result
that cannot be read: the run goes on without it, the next pass (if there is one) tries it
again, and the PR says why, for example "did not review: timed out after 30 min".

Two things do stop a run:

- **A wrong setting**, such as a name without a script: nothing is claimed and the issue stays
  ready (`reviewer_config`).
- **A Claude usage limit** in the `claude` reviewer, since the verifier would hit it too. The
  run ends [as at any usage limit](running.md#budgets-and-claude-usage-limits).

## A reviewer of your own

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
