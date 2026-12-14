# Migrating

## To 4.0.0: init, loop, and a status of the present

Nothing to move: update the plugin (`claude plugin update factory@factory-kit`, then
`/reload-plugins`). The commands now follow what you want to do; your data in
`~/.factory-hub`, the schedule and every setting keep working.

| Before | From 4.0.0 |
|---|---|
| `/factory:setup` | `/factory:init` (it also writes the team's shared files when the repository has none, and gets the gates green) |
| `/factory:setup tools` | `/factory:init tools` |
| `/factory:init` (shared files only) | Part of `/factory:init` |
| `/factory:setup watch`, budgets, notifications | `/factory:loop start` |
| `factory stop` in a terminal | `/factory:loop stop` (this repository; asks finish or `--now`), or `factory loop stop --all` (`factory stop` still works) |
| `factory watch on\|off\|status\|pause\|resume` | `factory loop start\|stop\|status\|pause\|resume` (`factory watch` still works) |
| `/factory:run all` | `/factory:loop start` (keeps going), or `factory batch start --all` for one pass |
| `/factory:status 7 days`, history | `/factory:improve` (the numbers, then what to change) |

The settings keep their names (`WATCH`, `WATCH_INTERVAL`, `WATCH_MAX_ACTIVE`): they are the
loop's. A schedule installed before keeps running; `factory loop start` in a repository
installs it again with the current `PATH`.

## To 3.0.0: new command names

Nothing to move: update the plugin (`claude plugin update factory@factory-kit`, then
`/reload-plugins`). Two commands have new names, and two jobs moved:

| Before | From 3.0.0 |
|---|---|
| `/factory:stats` | `/factory:status` (now and over time) |
| `/factory:review` | `/factory:improve` (improving the factory; `/factory:code-review` reviews PRs) |
| `/factory:run progress` | `/factory:status` |
| `/factory:run stop` | `factory stop` in a terminal (it also pauses the watch); from 4.0.0 `/factory:loop stop` |

## From factory-template to factory-kit (2.0.0)

In 2.0.0 the repository and its marketplace are renamed from `factory-template` to
`factory-kit`. The plugin is still `factory` and the commands are still `/factory:new`,
`/factory:run`, ...; only its install id changes, from `factory@factory-template` to
`factory@factory-kit`. Claude Code keys plugins by marketplace name, so each machine
reinstalls once. Your data in `~/.factory-hub` (config, history, worktrees, specs) is not
touched: it is keyed by the repositories the factory serves.

On each machine, when no run or batch is in progress (`factory batch status`):

```bash
claude plugin uninstall factory@factory-template
claude plugin marketplace remove factory-template
claude plugin marketplace add tuanquanghpvn/factory-kit
claude plugin install factory@factory-kit
```

After the uninstall, Claude Code says superpowers is no longer needed and suggests
`claude plugin prune`: skip that, since the new install uses the same superpowers.

Then, in a Claude Code session in any repository, run `/factory:setup` once (or
`/reload-plugins` first in a session that was already open). It refreshes the terminal
command in `~/.factory-hub/bin/factory`: the copy from 1.x looks for the old install id. A
copy from 2.0.0 finds either id.

`claude plugin list` should then show `factory@factory-kit` and
`superpowers@claude-plugins-official`. The old URL `github.com/tuanquanghpvn/factory-template`
redirects to the new one, but the marketplace inside it is now named `factory-kit`, so
re-adding it under the old name does not work.

## From a kit in each repository to the plugin (1.0.0)

Version 1.0.0 turns the factory from a kit cloned into each repository (`<repo>/.factory`)
into a Claude Code plugin installed once per machine. `/factory:setup` moves each
repository over, keeps all of its history, config and overrides, and deletes nothing.

## Contents

- [To 3.0.0: new command names](#to-300-new-command-names)
- [From factory-template to factory-kit (2.0.0)](#from-factory-template-to-factory-kit-200)
- [From a kit in each repository to the plugin (1.0.0)](#from-a-kit-in-each-repository-to-the-plugin-100)
- [What changes](#what-changes)
- [Before you start](#before-you-start)
- [Move a machine over](#move-a-machine-over)
- [What the migration does](#what-the-migration-does)
- [Check the result](#check-the-result)
- [Clean up](#clean-up)
- [Roll back](#roll-back)

## What changes

| | Before (0.x) | 1.0.0 |
|---|---|---|
| Install | `git clone ... .factory && .factory/install.sh` in each repository | `claude plugin install factory@factory-kit` once per machine, then `/factory:setup` in each repository |
| Commands in Claude Code | `/factory-new`, `/factory-run`, `/factory-stats`, `/factory-review`, `/factory-setup` | `/factory:new`, `/factory:run`, `/factory:stats`, `/factory:review`, `/factory:setup` |
| Commands in a terminal | `.factory/bin/factory-run 12` | `factory run 12` (`factory` lives in `~/.factory-hub/bin`) |
| Config, runs, history, overrides | `<repo>/.factory/local/` | `~/.factory-hub/repos/<owner__repo>/` |
| Worktrees | `<repo>/.factory/local/worktrees/` | `~/factory-worktrees/<owner__repo>/` (`WORKTREE_ROOT`) |
| In the repository | `.factory/` and an ignore line | nothing |
| Hub | a copy, exported after each run | the data itself; `export` is gone, `share` makes a copy to send |
| Specs and plans written by `/factory:new` | committed by superpowers, or kept in `.factory/local/docs` | in the hub, never committed while planning |
| Update | `git -C .factory pull && .factory/install.sh --skills-only` | `claude plugin update factory@factory-kit` |
| Settings renamed | `AUTO_EXPORT`, `HUB_INCLUDE_TEXT`, `HUB_DIR` | `AUTO_SYNC`; `share --with-text`; `FACTORY_HUB_DIR` only |

Issues, labels, branches and PRs on GitHub do not change: issues made before the
migration run as they are.

## Before you start

On each machine, for each repository:

- Let running batches finish (`/factory-run progress` with the old commands) and start
  nothing new. The migration refuses while the old install runs, while an issue is marked
  as running on this machine, or while a bug investigation holds a lock.
- An issue waiting for you (a draft PR, a root cause) is fine: nothing about it lives
  only on the machine.

## Move a machine over

1. Install the plugin, once:

   ```bash
   claude plugin marketplace add tuanquanghpvn/factory-kit
   claude plugin install factory@factory-kit
   ```

2. In Claude Code, in each repository: `/factory:setup`. It finds `<repo>/.factory`,
   shows the plan (`factory init --migrate --dry-run`), and migrates once you agree, then
   finishes the set-up (terminal command, labels, tools).
3. Add the `PATH` line it prints to your shell profile, for the `factory` command.

From a terminal instead: `~/.claude/plugins/cache/factory-kit/factory/<version>/bin/factory
init --migrate --dry-run`, then the same without `--dry-run`, in each repository.

Do the planning machine first, then the machine that builds, once it is idle.

Installing the plugin also installs `superpowers@claude-plugins-official`, its dependency.
If you installed superpowers from its own marketplace before, keep one copy:
`claude plugin uninstall superpowers@superpowers-marketplace`.

## What the migration does

1. **Sets the old hub export aside**: `~/.factory-hub/repos/<owner__repo>/` becomes
   `<owner__repo>.v0-export/`, because the live data takes its place.
2. **Copies the data** from `.factory/local/` into `~/.factory-hub/repos/<owner__repo>/`:
   `config.conf`, `decisions.md`, `tools.json`, `runs/`, `history/`, `bugs/`, `batch/`,
   `docs/`, `prompts/`, `settings/`, `templates/`. `hub-id` and `skills-dir` are no longer
   needed.
3. **Moves kept worktrees** (failed runs left for inspection) with `git worktree move` to
   `~/factory-worktrees/<owner__repo>/`, and updates their path in the runs that refer to
   them.
4. **Removes the ignore line** `/.factory/` from `.git/info/exclude`, only when it is
   exactly the line the old installer wrote. A `/.factory/` line in your `.gitignore` is
   left alone; remove it and commit when convenient.
5. **Moves the old kit out of the repository** to
   `~/.factory-hub/old-installs/<owner__repo>/`, kept for a rollback.
6. **Removes the old skills** from `~/.claude/skills` that the old installer marked
   (`factory-new`, `factory-run`, ... and older names), so `/factory-new` and `/factory:new`
   do not both appear. A skill of the same name it did not install is kept.
7. **Checks** that the history has as many runs as before and that `config.conf` is
   there, then registers the checkout and finishes the set-up.

Running it again does nothing: the repository no longer has `.factory/`.

## Check the result

```bash
git status                       # clean: no .factory/, nothing untracked
factory status --check           # set up: <owner__repo> (...), data in ~/.factory-hub/...
factory history list             # your earlier runs
factory status                   # PRs and root causes waiting for you, as before
```

Then one small issue end to end with `/factory:run`.

## Clean up

After a week or so of normal runs, delete what the migration kept:

```bash
factory history prune --orphans          # lists the old kit and the old export
factory history prune --orphans --yes    # deletes the old exports
rm -rf ~/.factory-hub/old-installs/<owner__repo>
```

## Roll back

To go back to the last version before the plugin (tag `v0-final`) for one repository:

```bash
claude plugin uninstall factory@factory-kit      # once per machine, if you roll back everywhere
mv ~/.factory-hub/old-installs/<owner__repo> <repo>/.factory
git -C <repo>/.factory fetch --tags && git -C <repo>/.factory checkout v0-final
<repo>/.factory/install.sh --skills-only --exclude
mv ~/.factory-hub/repos/<owner__repo> ~/.factory-hub/repos/<owner__repo>.v1
mv ~/.factory-hub/repos/<owner__repo>.v0-export ~/.factory-hub/repos/<owner__repo>
```

The old install's data is as it was at the migration; runs made on 1.0.0 stay in the
`.v1` folder and are not in the old history. Worktrees moved by the migration stay under
`~/factory-worktrees`; `git worktree list` shows where.
