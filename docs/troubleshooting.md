# Troubleshooting

## Contents

- [An issue was handed back](#an-issue-was-handed-back)
- [Run it again](#run-it-again)
- [Denied tool calls](#denied-tool-calls)
- [Claude Code did not start](#claude-code-did-not-start)
- [The run refused to start](#the-run-refused-to-start)
- [Creating the issue was refused](#creating-the-issue-was-refused)
- [Skills are not this kit's version](#skills-are-not-this-kits-version)
- [Tests or lint in your main checkout see the worktrees](#tests-or-lint-in-your-main-checkout-see-the-worktrees)
- [A syntax error on macOS](#a-syntax-error-on-macos)

## An issue was handed back

The issue is labeled `factory:needs-info` and has a comment from the factory saying why.
The worktree is kept at `.factory/local/worktrees/feat-N` or `fix-N`.

```bash
.factory/bin/factory-history list                 # run id, outcome and reason of each run
.factory/bin/factory-batch log N                  # the end of the issue's log
.factory/bin/factory-history show <run-id>        # run.json and the run's files
```

The run folder `.factory/local/runs/<run-id>/` has the prompts, the transcript of each
Claude call, the gates and prove-test logs, the regression test result, the feedback
between rounds, and for bugs the guidance taken from your comments. The reason categories
are listed in [history-and-improvement.md](history-and-improvement.md#what-each-run-records).

Common reasons:

| Reason | What to do |
|---|---|
| `check:protected_path` | The work needs a protected file: do that part yourself, or narrow the plan |
| `check:diff_too_large` | Too much code for one run: split the plan into smaller issues (`/factory-new` proposes a split when its estimate is high), or raise `MAX_CHANGED_LINES` |
| `check:test_diff_too_large` | The tests alone are over `MAX_TEST_LINES`: split the issue, or raise the limit if such tests are normal in this repository |
| `rounds_exhausted` | Read the last findings in the comment; the plan may be ambiguous or the task too large |
| `agent_blocked`, `agent_blocked_architecture` | The agent needs a decision; answer it in the plan or the issue and create a new issue |
| `investigation_not_reproduced` | Add reproduction steps or data to the report, then put `ready-to-implement` back |
| `hash_mismatch` | The issue was edited after approval: create it again with `/factory-new` |
| `stopped_by_user` | You stopped it; release and run again when ready |
| `branch_moved` | Someone pushed to the PR while the factory revised it. Release (the PR is kept) and put `factory:changes-requested` back |

## Run it again

```bash
.factory/bin/factory-release 42             # remove worktree, branch and bug state; back to ready
.factory/bin/factory-release 42 --to info   # or leave it in needs-info
```

If the issue has an open PR (a review run was handed back), release keeps the branch and
the PR, removes only the local worktree, and puts the issue back to
`factory:awaiting-review`.

Then `/factory-run 42`.

## Denied tool calls

A log line `denied tool calls` means an agent needed a command it is not allowed to run.
For read access to a production system, use `/factory-setup`
([read-only tools](read-only-tools.md)). For an ordinary working command (a build tool,
for example), copy `.factory/settings/implementer.json` to `.factory/local/settings/` and
widen it there. `/factory-review` points these out from the history.

## Claude Code did not start

The run, or `factory-batch start`, says `Claude Code did not start: <reason>` and nothing
is claimed: the issue stays ready.

- **Sign-in or usage limit:** run `claude` in a terminal, sign in again or wait for the
  limit, then retry.
- **"Cannot be launched inside another Claude Code session":** start the batch from a
  terminal with the same `factory-batch start ...` command and keep using the Claude
  session for status and results. See [running.md](running.md#starting-from-inside-a-claude-session).

To skip this check, set `CLAUDE_PREFLIGHT=false`.

## The run refused to start

| Message | Meaning |
|---|---|
| Decisions waiting reached the limit (exit 3) | Review PRs or approve root causes first, or raise `MAX_REVIEW` |
| Not in `ALLOWED_AUTHORS` | The issue was written or edited by someone else. Add them to `ALLOWED_AUTHORS` if you trust them |
| Gates not green on the base branch (exit 5) | Fix the main branch first; `.factory/gates.sh full` shows what fails |
| Setup left files behind (exit 5) | Commit the lockfile, ignore build output |
| Preflight failed (exit 5) | A read-only tool's login expired, for example `aws sso login` |
| Already claimed (exit 4) | Another run or machine holds the issue; `factory-release` if that is stale |
| `factory:changes-requested` not applied by someone in `ALLOWED_AUTHORS` | Only allowed people can ask the factory to revise; apply the label yourself |
| No open pull request | The PR was merged or closed; nothing to revise |
| No review comments to address | Comment on the PR first; only comments after the last handover count, from the reviewers `REVIEW_COMMENTS_FROM` allows. The label goes back to `awaiting-review` |
| A pull request the factory did not open | The number given is a PR whose branch is not `factory/feat-N` or `factory/fix-N` |

## Creating the issue was refused

`factory-feature` or `factory-bug` stops before creating anything:

| Message | Fix |
|---|---|
| `the report needs a filled-in '<section>' section` | Fill in that section of the bug report. Sections whose guidance comment starts with `required:` in `bug-report.md` must have content |
| `... must contain the line {{SPEC}} exactly once` (or `HANDOFF`, `PLAN`, `BUG_REPORT`) | A template override in `.factory/local/templates/` lost a placeholder. Copy the kit's file again and redo your change |
| `... contains a factory marker comment` | Remove `<!-- factory-... -->` lines from the spec, plan, report or template; the scripts add the markers |
| `issue body is N bytes` | GitHub allows about 65 KB. Split the work into smaller issues |

## Skills are not this kit's version

`factory-status` or the runner says the installed factory skills
are not this kit's version. That happens after `git -C .factory pull`. Run:

```bash
.factory/install.sh --skills-only
```

## Tests or lint in your main checkout see the worktrees

Worktrees live under `.factory/local/worktrees/`. Tools that scan every folder without
reading `.gitignore` (bare `node --test`, default jest, a `tsconfig` without `include`) pick
them up. Exclude `.factory`: `testPathIgnorePatterns: ["/.factory/"]` for jest,
`"exclude": [".factory"]` for TypeScript, `ignores: [".factory/**"]` for ESLint. Factory
runs are not affected.

## A syntax error on macOS

The scripts are written for bash 3.2, the bash that ships with macOS, but the test suite
runs on bash 5 (Linux). If you hit a syntax error on a Mac, please report it.
