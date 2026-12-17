# Pull requests

What a factory pull request tells you, and how to have the factory work on your comments.

## Contents

- [The pull request description](#the-pull-request-description)
- [Review loop: you request changes on the PR](#review-loop-you-request-changes-on-the-pr)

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
| **Reviewers** | the runner, from the findings and the answers | Only with [independent reviewers](reviewers.md): for each one its passes, the findings fixed and declined, and the last commit it saw, or why it did not review; the declined findings with the reasons. Folded: all findings, and older problems it noticed. Text from a finding is cut short, and HTML, images, links and mentions in it do not work |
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
