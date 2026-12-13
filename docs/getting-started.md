# Getting started

Add the factory to an existing repository, make it trust your test setup, and run a
first issue. Every step has a command to check the result.

```mermaid
flowchart LR
    A["1. Clone into<br/>.factory"] --> B["2. install.sh<br/>choose how to ignore"]
    B --> C["3. Gates<br/>GREEN"]
    C --> D["4. Choose what<br/>stays local"]
    D --> E["5. Read-only tools<br/>optional"]
    E --> F["6. Protect the<br/>main branch"]
    F --> G["7. First run"]
```

## Contents

- [1. Clone the kit into `.factory`](#1-clone-the-kit-into-factory)
- [2. Run the installer](#2-run-the-installer)
- [3. Make the gates green](#3-make-the-gates-green)
- [4. Choose what stays local](#4-choose-what-stays-local)
- [5. Read-only tools (optional)](#5-read-only-tools-optional)
- [6. Protect the main branch](#6-protect-the-main-branch)
- [7. First run](#7-first-run)
- [Several machines](#several-machines)
- [Update and uninstall](#update-and-uninstall)

## 1. Clone the kit into `.factory`

You need `git`, `gh` (signed in with `gh auth login`), `jq`, `node`, `perl` (part of
macOS), Claude Code signed in, and the superpowers plugin enabled at **user scope**.

```bash
brew install gh jq
cd /path/to/your-repo
git status                    # start from a clean tree
git clone https://github.com/tuanquanghpvn/factory-template.git .factory
```

## 2. Run the installer

```bash
.factory/install.sh
```

It asks three questions:

**How should the repository ignore `.factory/`?**

| Choice | Does | Pick it when |
|---|---|---|
| `1` `.gitignore` (default) | Adds `/.factory/` to `.gitignore` | You are fine committing that one line |
| `2` `.git/info/exclude` | Ignores it on this machine only | You want no change to any file in the repository |
| `3` leave it | `.factory/` shows as untracked | You will add it as a submodule ([team setup](configuration.md#team-setup)) |

**Install the skills (`/factory-new`, `/factory-run`, `/factory-stats`, `/factory-review`,
`/factory-setup`) into `~/.claude/skills/`?**
Default yes. Skills from an older kit (`/factory-feature`, `/factory-bug`, ...) are
removed; a skill of the same name that this kit did not install is left alone.

**Create the `factory:*` labels on GitHub?** Default yes; needed once per GitHub
repository.

To answer up front, for scripts: `--gitignore | --exclude | --no-ignore`, `--no-skills`,
`--labels | --no-labels`, `--yes`. Re-running is safe: your config and data are kept.

The installer creates `.factory/local/` with a `config.conf` whose lines are all commented
out. It does not touch `CLAUDE.md`, `.claude/settings.json` or any other existing file.

Check:

```bash
git status                           # only .gitignore with choice 1; clean with choice 2
git -C .factory status               # always clean: the kit ignores local/
ls ~/.claude/skills | grep factory   # factory-new, factory-run
```

## 3. Make the gates green

The factory only trusts its own checks, so they must pass on your main branch before any
change:

```bash
git switch main && git pull
.factory/gates.sh full
```

The last line must be `FACTORY_GATES: level=full status=GREEN ...`. `gates.sh` detects the
`typecheck`, `lint`, `test` and `build` scripts in `package.json`. If it prints
`MISCONFIGURED`, or your commands differ, set them in `.factory/local/config.conf`:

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

If tools in your main checkout scan every folder without reading `.gitignore` (bare
`node --test`, default jest, a `tsconfig` without `include`), exclude `.factory`:
`testPathIgnorePatterns: ["/.factory/"]` for jest, `"exclude": [".factory"]` for
TypeScript, `ignores: [".factory/**"]` for ESLint. Factory runs are not affected; they work
in their own worktrees.

## 4. Choose what stays local

By default the feature's spec and plan are committed in the PR, and the runner pushes an
empty claim commit so two machines can't build the same issue. For the most local setup:

```bash
# .factory/local/config.conf
SPEC_IN_PR=false
REMOTE_CLAIM=false
```

See [what reaches GitHub](configuration.md#what-reaches-github).

## 5. Read-only tools (optional)

If debugging needs production data (Sentry, CloudWatch Logs, metrics), run
`/factory-setup` in Claude Code, in this repository, on the machine that runs the factory. See
[read-only-tools.md](read-only-tools.md).

## 6. Protect the main branch

On GitHub: Settings → Rules → Rulesets. Require a pull request and block force pushes on
the main branch. This is the strongest layer of protection; the factory's own rules come
on top of it.

## 7. First run

Pick something small, for example "add `formatBytes` with tests", and take it through the
whole feature flow:

1. `/factory-new add formatBytes with tests`. It runs `superpowers:brainstorming` and
   `superpowers:writing-plans` with you; approve the design and the plan.
2. Approve the issue it drafts.
3. `/factory-run`, and agree to run that issue.
4. Review the draft PR.

From a terminal instead: `.factory/bin/factory-run --dry-run 12` (checks the issue,
changes nothing), then `.factory/bin/factory-run 12`.

## Several machines

A common setup: create issues on one machine, run them on another.

- **Machine 1** (planning): install the factory, use superpowers and `/factory-new`.
- **Machine 2** (running): clone the repository, clone the kit into `.factory`, run
  `install.sh`, sign in to `gh` and Claude Code, install superpowers, then `/factory-run`.

The issue carries the whole spec and plan, so machine 2 needs no local copy of them. Keep
in mind:

- **Same GitHub account on both:** nothing to do. **Different accounts:** list both in
  `ALLOWED_AUTHORS` on the running machine, or its runner refuses the issues.
- `.factory/local/` belongs to each machine: set `config.conf`, check
  `.factory/gates.sh full`, and repeat `/factory-setup` if you use read-only tools.
- Do not edit an issue after creating it: the hash no longer matches and the runner
  refuses it. Change the spec or plan on machine 1 and create the issue again.
- The [hub](history-and-improvement.md#the-hub-improving-the-kit-across-repositories) is
  per machine; run kit reviews where the runs happen.

## Update and uninstall

```bash
git -C .factory pull && .factory/install.sh --skills-only   # update the kit and the skills
.factory/install.sh --uninstall                             # remove the skills
rm -rf .factory                                             # remove the factory, then drop the /.factory/ line
```

`.factory/local/` survives updates. If you pull and forget `--skills-only`,
`factory-status` and the runner remind you.
