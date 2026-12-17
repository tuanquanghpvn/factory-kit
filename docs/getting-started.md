# Getting started

New to the idea? Open the visual [guide](guide.html) in a browser first.

Install the factory plugin, set a repository up, make it trust your test setup, and run a
first issue. Every step has a command to check the result. Coming from an install in
`<repo>/.factory`: read [migrating.md](migrating.md) first; `/factory:init` does the move.

```mermaid
flowchart LR
    A["1. Install<br/>the plugin"] --> B["2. /factory:init<br/>in the repository"]
    B --> C["3. Gates<br/>GREEN"]
    C --> D["4. Choose what<br/>reaches GitHub"]
    D --> E["5. Read-only tools<br/>optional"]
    E --> F["6. Protect the<br/>main branch"]
    F --> G["7. First run"]
```

## Contents

- [1. Install the plugin](#1-install-the-plugin)
- [2. Set the repository up](#2-set-the-repository-up)
- [3. Make the gates green](#3-make-the-gates-green)
- [4. Choose what reaches GitHub](#4-choose-what-reaches-github)
- [5. Read-only tools (optional)](#5-read-only-tools-optional)
- [6. Protect the main branch](#6-protect-the-main-branch)
- [7. First run](#7-first-run)
- [Several machines](#several-machines)
- [Update and uninstall](#update-and-uninstall)

## 1. Install the plugin

You need `git`, `gh` (signed in with `gh auth login`), `jq`, `node`, `perl` (part of
macOS) and Claude Code signed in. Superpowers comes with the plugin: the factory declares
`superpowers@claude-plugins-official` as a dependency, so the install below installs and
enables it too, at the same scope. Once per machine:

```bash
brew install gh jq
claude plugin marketplace add tuanquanghpvn/factory-kit
claude plugin install factory@factory-kit
```

In Claude Code 2.1.275 and later, `/plugin install factory --marketplace
tuanquanghpvn/factory-kit` does both in one step.

Claude Code adds the official marketplace (`claude-plugins-official`) the first time you
start an interactive session. On a machine where that never happened, a scripted install
adds it first: `claude plugin marketplace add anthropics/claude-plugins-official`.

**Superpowers already installed from its own marketplace** (`superpowers@superpowers-marketplace`)?
The factory still installs the official copy, and every superpowers skill then loads twice.
Keep one: `claude plugin uninstall superpowers@superpowers-marketplace`. `/factory:init`
points this out.

Check: `claude plugin list` shows `factory@factory-kit` and
`superpowers@claude-plugins-official`, and a new Claude Code session
lists `/factory:init`, `/factory:new`, `/factory:run`, `/factory:loop`, `/factory:status`,
`/factory:code-review` and `/factory:improve`.

## 2. Set the repository up

In Claude Code, in the repository (any checkout or linked worktree of it):

```
/factory:init
```

It asks before each step that writes:

| Step | What it does |
|---|---|
| Check the machine | `git`, `jq`, `node`, `claude`, `gh` signed in; the superpowers version, and a warning if it is missing or installed from two marketplaces |
| Find the repository | The main checkout, named `owner__repo` after its `origin` remote. One checkout per repository is registered on a machine |
| Move an old install | Only if `<repo>/.factory` holds an install from before the plugin ([migrating.md](migrating.md)) |
| Register the repository on this machine | `~/.factory-hub/repos/<owner__repo>/` with a `config.conf` whose lines are all commented out; the `factory:*` labels on GitHub, if you agree (once per GitHub repository) |
| The team's files | If the repository has no `.factory/config.conf` yet, and you agree: it, `docs/plans/README.md` and a section in `AGENTS.md`, for you to commit (step 3). If a teammate committed them already, they are used as they are |
| Gates | Run on the base branch until green (step 3) |
| Read-only tools | Optional, see step 5 |
| This machine, first time | The `factory` terminal command in `~/.factory-hub/bin` (it prints the `PATH` line for your shell profile); on macOS, keeping the worktrees out of Time Machine and Spotlight |

Apart from the team's files you agree to, it writes nothing inside the repository: no
ignore line, nothing in `.git`.

From a terminal, without Claude Code, the same set-up is the plugin's own copy of the
command: `~/.claude/plugins/cache/factory-kit/factory/<version>/bin/factory init --labels`.
After that, `factory` is in `~/.factory-hub/bin`.

Check:

```bash
git status                  # unchanged, or only the team's files you agreed to
factory status --check      # set up: me__my-repo (/path/to/my-repo), data in ~/.factory-hub/...
factory status --paths      # where the kit, the data and the worktrees are
```

## 3. Make the gates green

The factory only trusts its own checks, so they must pass on your main branch before any
change:

```bash
git switch main && git pull
factory gates full
```

The last line must be `FACTORY_GATES: level=full status=GREEN ...`. For Node, the gates
detect the `typecheck`, `lint`, `test` and `build` scripts in `package.json`. Go, Rust and
Python repositories get their language's commands ([languages](configuration.md#languages)).

`/factory:init` runs them for you and, when it wrote the team's files, helps you fit the
commands in `.factory/config.conf` to what your CI runs. Commit those files: every machine
that builds then uses the same gates ([shared settings](configuration.md#shared-settings)).

If it prints `MISCONFIGURED`, or your commands differ, set them in `.factory/config.conf`
(shared) or, for this machine only, in the repository's `config.conf` in the hub
(`factory status --paths` prints the data folder):

```bash
# Example: pnpm + vitest + tsc
GATE_CMD_TYPES="pnpm tsc --noEmit"
GATE_CMD_LINT="pnpm eslint ."
GATE_CMD_TEST="pnpm vitest run"
TEST_FILES_CMD="pnpm vitest run"   # must run a few given test files
# REQUIRED_FAST="types"            # a repository without lint
# REQUIRED_FULL="types test"
```

Two things to check: the **lockfile is committed**, and **build output is in
`.gitignore`**. Otherwise the setup step leaves files behind and the runner stops.

Worktrees live outside the repository (`~/factory-worktrees`), so your own lint and test
runs never see them.

## 4. Choose what reaches GitHub

By default the feature's spec and plan are committed in the PR, and the runner pushes an
empty claim commit so two machines can't build the same issue. For the most local setup,
in the repository's `config.conf`:

```bash
SPEC_IN_PR=false
REMOTE_CLAIM=false
```

See [what reaches GitHub](configuration.md#what-reaches-github).

## 5. Read-only tools (optional)

If debugging needs production data (Sentry, CloudWatch Logs, metrics), say so during
`/factory:init`, or later run `/factory:init tools`, on the machine that runs the
factory. See [read-only-tools.md](read-only-tools.md).

## 6. Protect the main branch

On GitHub: Settings → Rules → Rulesets. Require a pull request and block force pushes on
the main branch. This is the strongest layer of protection; the factory's own rules come
on top of it.

## 7. First run

Pick something small, for example "add `formatBytes` with tests", and take it through the
whole feature flow:

1. `/factory:new add formatBytes with tests`. It runs `superpowers:brainstorming` and
   `superpowers:writing-plans` with you; approve the design and the plan.
2. Approve the issue it drafts.
3. `/factory:run 12` (its number).
4. Review the draft PR.

From a terminal instead: `factory run --dry-run 12` (checks the issue, changes nothing),
then `factory run 12`.

## Several machines

A common setup: create issues on one machine, run them on another.

- **Machine 1** (planning): install the plugin, `/factory:init`, then `/factory:new`.
- **Machine 2** (running): clone the repository, install the plugin, sign in to `gh` and
  Claude Code, `/factory:init`, then `/factory:run`. Superpowers comes with the plugin.

The issue carries the whole spec and plan, so machine 2 needs no local copy of them. Keep
in mind:

- **Same GitHub account on both:** nothing to do. **Different accounts:** list both in
  `ALLOWED_AUTHORS` on the running machine, or its runner refuses the issues.
- Each machine has its own hub: check `factory gates full`, and repeat the read-only tools
  on the machine that runs the factory. Gates and limits that `/factory:init` put in
  `.factory/config.conf` come with the repository; pull before the first run.
- **Let machine 2 work by itself:** `/factory:loop start` there, in each repository it
  should work on ([the loop](running.md#the-loop-working-by-itself)). Then labeling an
  issue `factory:ready-to-implement` on GitHub, from any device, is all it takes.
- Do not edit an issue after creating it: the hash no longer matches and the runner
  refuses it. Change the spec or plan on machine 1 and create the issue again.
- Run `/factory:improve kit` where the runs happen: the
  [hub](history-and-improvement.md#the-hub-improving-the-kit-across-repositories) holds
  that machine's history.

## Update and uninstall

```bash
claude plugin update factory@factory-kit     # a new release (then /reload-plugins)
claude plugin uninstall factory@factory-kit  # remove the plugin
```

To follow releases automatically, turn on auto-update for the `factory-kit`
marketplace in `/plugin` (marketplaces outside Anthropic's own are off by default).

The hub and the worktrees survive updates and uninstalls. To remove the factory's data
too, delete `~/.factory-hub` and `~/factory-worktrees` (after `factory history prune
--orphans` has shown nothing you still need); a repository needs no clean-up.
