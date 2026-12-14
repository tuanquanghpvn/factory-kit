---
name: init
description: Gives a repository the factory files its team shares, committed with the code - .factory/config.conf (gates, test layout and limits, preset from the detected language - Node, Go, Rust or Python), docs/plans/README.md (the task contract format, compatible with software-factory) and a factory section in AGENTS.md - then gets the gates green and checks existing plans. Use when the human types /factory:init, starts using the factory on a repository a team shares, asks to create the factory's contract or gate files, or when the gates are MISCONFIGURED on a Go, Rust or Python repository.
argument-hint: "[--force]"
disable-model-invocation: true
allowed-tools: Bash(factory-status *) Bash(factory-init --shared*) Bash(factory-gates *) Bash(factory-plan *) Bash(git status *) Bash(git diff *) Bash(git check-ignore *) Read Glob Grep Edit
---

# Factory: the files a repository shares

`/factory:setup` prepares this machine and writes nothing in the repository. This command
is its counterpart for the team: it writes the factory's files **into the repository**,
for the human to review and commit, so that everyone who builds it (on any machine) gets
the same gates, test layout, limits and plan format.

| File | What it holds |
|---|---|
| `.factory/config.conf` | `LANGUAGE` and its preset: the gate commands, `TEST_FILE_REGEX`, `TEST_FILES_CMD`, the required gates; `CONTRACT_GLOBS`; limits, commented out. Read as plain `KEY=VALUE`, only for the shared keys; agents can never change `.factory/**` |
| `docs/plans/README.md` | The task contract format (software-factory's eight keys, plus `scope`, `invariants`, `edge_cases`) |
| `AGENTS.md` | A short section between `<!-- factory-kit:begin -->` and `<!-- factory-kit:end -->`, updated in place |

## Steps

1. **Check.** `factory-status --check`. Exit 3: the repository is not set up on this
   machine; tell the human to run `/factory:setup` first and stop.
2. **Write.** `factory-init --shared` (`--force` only if the human asked to rewrite the
   files it keeps). Show what it wrote with `git status --short` and `git diff`.
3. **Fit the preset to the repository.** Read `.factory/config.conf` with the human. The
   language is detected from the root (`package.json`, `go.mod`, `Cargo.toml`,
   `pyproject.toml`); the commands are defaults, not facts about this repository. Look at
   what the repository already runs (its CI workflow, `Makefile`, `justfile`, README,
   `AGENTS.md` or `CLAUDE.md`) and propose the same commands, for example `go test -race
   ./...` or a clippy rule the team uses. Edit only what the human agrees to.
4. **Make the gates green.** `factory-gates full` on the base branch. Red or
   `MISCONFIGURED`: show the last lines and fix the config (not the code) with the human
   until it reads `status=GREEN`. The factory refuses to start work on a red baseline.
5. **Plans.** If `docs/plans/` already holds plans, run `factory-plan validate` and show
   the errors with their file and line. Plans written for software-factory validate as
   they are.
6. **Commit.** Do not commit yourself. Tell the human the files to commit and suggest a
   pull request so the team reviews them:
   `git add .factory/config.conf docs/plans/README.md AGENTS.md`. If the output said git
   ignores `.factory/config.conf` (an old ignore line for `.factory/`), say which rule.
7. **Next.** `/factory:new` writes task contracts into `docs/plans/` with the human, and
   every machine that builds reads `.factory/config.conf` from its checkout of the
   repository.
