# Everyday work

What you do and what the factory does, step by step: for a feature, a bug, a larger feature,
and for letting it work by itself. New here? Open the visual [guide](guide.html) in a browser
first, or read [how it works](how-it-works.md).

## Contents

- [Start with one sentence](#start-with-one-sentence)
- [A feature](#a-feature)
- [A bug, root cause unknown](#a-bug-root-cause-unknown)
- [A larger feature](#a-larger-feature)
- [Letting it work by itself](#letting-it-work-by-itself)
- [Keeping an eye on it](#keeping-an-eye-on-it)
- [Labels, from anywhere](#labels-from-anywhere)

## Start with one sentence

Every piece of work starts the same way: **`/factory:new` and one sentence about what you
want**. You don't pick a superpowers skill; `/factory:new` reads the sentence, says
whether it is a feature or a bug, and takes you to the issue:

```text
/factory:new add CSV export to the reports page             -> feature: brainstorm, plan, issue
/factory:new checkout returns 500 when the cart is empty    -> bug: evidence, expected behavior, issue
/factory:new https://sentry.io/organizations/acme/issues/1  -> bug
```

Planning and building can happen on the same machine or on two (for example a laptop for
planning and a Mac mini that builds). GitHub is the only link between them: the issue
carries everything, and every issue follows the same template
([`templates/`](../templates/)). Specs and plans are saved in the hub and never committed
while you plan: the issue carries them, and the factory commits them in its PR.

## A feature

| Step | Where | You do | The factory does |
|---|---|---|---|
| 1 | Planning | `/factory:new add CSV export to the reports page`. Answer the brainstorming questions, approve the design, approve the plan, pick the execution method | Runs `superpowers:brainstorming` and `writing-plans` with you, estimates the size (proposes a split if too large) |
| 2 | Planning | Approve the issue it drafts | Creates the issue from the template, labelled `factory:ready-to-implement` |
| 3 | Building | `/factory:run 12`, or nothing with the loop on | Implements in its own worktree, runs the gates, proves the tests, verifies with a fresh session, opens a draft PR |
| 4 | GitHub | Review the draft PR. Happy: **merge**. Not yet: comment, then step 5 | |
| 5 | Building | `/factory:run` "address the comments on 57" (PR or issue number), or the `factory:changes-requested` label with the loop on | Works through every comment, pushes to the same PR, answers each one on the PR |

## A bug, root cause unknown

| Step | Where | You do | The factory does |
|---|---|---|---|
| 1 | Planning | `/factory:new checkout returns 500 when the cart is empty` (or a Sentry, log or issue link). Confirm the **expected behavior**, approve the issue | Gathers evidence the `systematic-debugging` way (errors, reproduction, recent changes; no fixing), fills in the bug report template, creates the issue |
| 2 | Building | `/factory:run 15` | Writes a failing regression test, finds the root cause, posts it on the issue (`factory:fix-review`) and stops |
| 3 | GitHub | Read the root cause (even on your phone); comment to steer, put `factory:ready-to-implement` back to approve | |
| 4 | Building | `/factory:run 15` again | Fixes the bug with the regression test locked, checks, verifies, opens a draft PR |
| 5 | GitHub | Review and merge, or comment and address as for a feature | |

## A larger feature

A larger feature is split into parts at planning time, each with its own task contract
that depends on the one before. All parts are queued at once: the factory builds part 2
on top of part 1's open PR (a stacked PR that shows only part 2's changes), and so on, up
to `MAX_REVIEW` PRs waiting for you. You review and merge from the bottom up; `factory
restack` moves the rest onto `main` after each merge, squash or merge commit
([stacked PRs](running.md#dependent-tasks-and-stacked-pull-requests)).

## Letting it work by itself

On the machine that builds, `/factory:loop start`. It runs
what is ready right away, then checks every few minutes: ready issues, the review changes
you asked for, the code reviews you requested, stacked PRs to move after a merge. It stops
starting work while too many PRs wait for you, past its daily budget, or at a Claude usage
limit. You label from anywhere and review the PRs that come back. `/factory:loop stop`
stops it (running issues finish, or `--now`).

## Keeping an eye on it

`/factory:status` shows what waits for you (PRs to review, root
causes to approve, issues handed back with the reason) and what runs now.
`/factory:improve` shows the numbers over time; when the status suggests it (every 10 runs
or so), run it and approve the changes you agree with.

## Labels, from anywhere

You can steer the factory from GitHub, even on a phone. With the loop on, the machine that
builds picks these up by itself:

| Label | On | Asks the factory to |
|---|---|---|
| `factory:ready-to-implement` | an issue | Build it, fix a bug whose root cause you approve, or continue an issue you answered |
| `factory:changes-requested` | an issue | Address your comments on its pull request |
| `factory:review-requested` | any pull request | Review it |
