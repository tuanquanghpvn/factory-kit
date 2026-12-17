# Development

How the plugin is laid out, how its skills are built, how to test changes, and how to
release them.

## Layout

The repository root is the plugin, and the repository is also its own marketplace.

```
factory-kit/
  .claude-plugin/plugin.json      the plugin: name "factory", version
  .claude-plugin/marketplace.json the marketplace "factory-kit": one entry, the root ("./")
  defaults.conf              defaults (don't edit in an install; values go in the hub's config.conf)
  bin/factory                the terminal command: `factory <command>` runs bin/factory-<command>
  bin/factory-init           set a repository up; --migrate moves an install from before the plugin
  bin/factory-feature        spec + plan (+ task contract) -> feature issue, hash-pinned
  bin/factory-plan           task contracts: validate, list, show
  bin/factory-restack        stacked PRs: replay or retarget after their base moved or merged
  bin/factory-test-files     run a few test files where the runner takes packages (go, cargo)
  bin/factory-bug            bug report -> bug issue, hash-pinned
  bin/factory-run            the runner: feature, bug investigation, bug fix, review changes
  bin/factory-batch          background runs (one at a time or parallel), status, wait, stop;
                             questions of handed-back issues, and your answers to them
  bin/factory-loop           the loop: start (schedule on + a first check now), stop, status,
                             wait (for a question), pause
  bin/factory-watch          the loop's schedule (LaunchAgent or cron) and its tick
  bin/factory-stop           stop every batch and review on this machine, pause the loop
  bin/factory-code-review    review any PR: trusted (gates) or read-only, post as a Comment review
  bin/factory-status         the control room; --check and --paths for the skills
  bin/factory-stats          the dashboard: now, delivered, GitHub results, cost, next steps
  bin/factory-history        history, GitHub outcomes, statistics, share, prune
  bin/factory-tools          read-only MCP/CLI access for every session
  bin/factory-gates          the gates on your own checkout
  bin/factory-release        release a claim
  bin/factory-labels         create the labels
  gates.sh                   deterministic verdict (Node scripts, or the language's commands)
  prove-test.sh              the new tests must fail without the change
  reviewers/                 codex.sh, the reviewer "codex"; findings.schema.json, the result
                             every reviewer gives
  hooks/guard.sh             role-aware PreToolUse hook (passed with --settings, not a plugin hook)
  settings/*.json            base permissions: implementer (working roles), verifier (also the
                             reviewer "claude" and a trusted code review), reader (a read-only
                             code review: no shell)
  prompts/                   feature-implement, bug-investigate, bug-fix, address-review,
                             resume (first turn of a handed-back feature or fix), revise,
                             verify-feature, verify-bug, pr-body-feature, pr-body-bug,
                             code-review, review-change (what independent reviewers are told),
                             address-findings (the agent's turn to answer them)
  templates/                 issue-feature, issue-bug, bug-report: the layout of factory issues;
                             plans-readme, agents-section: what `factory init --shared` writes
  skills/new/                SKILL.md + feature.md, bug.md          -> /factory:new
  skills/run/                SKILL.md + run.md, questions.md        -> /factory:run
  skills/status/             SKILL.md                               -> /factory:status
  skills/code-review/        SKILL.md                               -> /factory:code-review
  skills/improve/            SKILL.md + repo.md, kit.md             -> /factory:improve
  skills/init/               SKILL.md + tools.md                    -> /factory:init
  skills/loop/               SKILL.md                               -> /factory:loop
  lib/common.sh              shared functions: paths, config (shared settings, language
                             presets), GitHub, rendering
  lib/parked.sh              what a hand-back saves, questions and answers read from an
                             issue, what waits and what can continue (sourced by common.sh)
  lib/reviewers.sh           independent reviewers: their settings, the findings with their
                             answers, their texts for agents and the PR (sourced by common.sh)
  lib/limited.pl             runs one command with a time limit and stops its process group
                             (macOS has no timeout)
  lib/contracts.mjs          task contracts: a safe YAML subset, validation (node, no deps)
  lib/migrate.sh             moving an install from before the plugin
  install.sh                 only prints the plugin install steps
  tests/run.sh               runs the end-to-end tests, several suites at a time
  tests/suites/              the tests, one file per subject
  tests/lib.sh               what the suites share: the throwaway repository, helpers
  tests/fake/                stand-ins for gh, claude and codex
  tests/docs/                link, anchor and Mermaid checks for the documentation
  tests/release/release.py   version and changelog checks, release notes
  docs/                      this documentation; guide.html is the visual guide, one file
                             without outside resources: keep it in step with the pages.
                             index.html and .nojekyll are for GitHub Pages
  .github/workflows/         test, secrets, release (CI and CD)
  CHANGELOG.md               releases
  CONTRIBUTING.md, SECURITY.md, LICENSE (MIT)
```

Nothing is ever written inside the plugin: Claude Code replaces its directory on every
update. Data goes to the hub, worktrees under `WORKTREE_ROOT`
([configuration](configuration.md#where-everything-lives)).

## Paths

`lib/common.sh` resolves, for every command:

| Variable | From |
|---|---|
| `FACTORY_KIT_DIR` | The folder above the script's `bin/`: the plugin's version directory, or a clone |
| `FACTORY_REPO` | The main checkout of the repository the command runs in (`git rev-parse --git-common-dir`), so subfolders and linked worktrees resolve to it; `FACTORY_REPO` in the environment overrides it |
| `FACTORY_REPO_KEY` | `owner__repo` from `git remote get-url origin` |
| `HUB_DIR` | `~/.factory-hub`, or `FACTORY_HUB_DIR` |
| `FACTORY_STATE_DIR` | `$HUB_DIR/repos/$FACTORY_REPO_KEY` |
| `FACTORY_WORKTREES` | `$WORKTREE_ROOT/$FACTORY_REPO_KEY` |

`main_root` checks that this checkout is the one registered for the repository
(`<state>/checkout`). `factory-batch` writes the resolved kit, repository and data folder
into the batch's `meta.json` and runs its workers with them, so a plugin update during a
batch leaves it on its version. A worktree is found by its branch (`git worktree list`),
so moving `WORKTREE_ROOT` does not lose existing ones.

## Dependencies

`.claude-plugin/plugin.json` declares `"dependencies": ["superpowers@claude-plugins-official"]`,
and `marketplace.json` allows that marketplace in `allowCrossMarketplaceDependenciesOn`, so
installing, re-installing or updating the factory installs superpowers too. There is no
version range: superpowers' repository has no `superpowers--v*` release tags for a range to
resolve against, and a range on a plugin with its own repository fails the install when no
tag matches. Which version runs is recorded per run instead
([configuration](configuration.md#permissions-for-superpowers-scripts)).

## The skills

The seven commands are Claude Code skills in the standard layout: a folder with a short
`SKILL.md` (frontmatter, what and when, a routing table) and supporting files in the same
folder, linked one level deep and read only when needed. The plugin namespaces them, so
the folder `new` is `/factory:new`.

- `new` is the single entry for new work: it reads the description and routes to
  `feature.md` (brainstorming and writing-plans first) or `bug.md` (Phase 1 evidence).
  Claude may suggest it on its own.
- `run` routes to `run.md` (run, review changes) or `questions.md` (ask the human what a
  handed-back issue needs, and send their words). It sets
  `disable-model-invocation: true`: only the human starts it, since it spends usage and
  claims issues.
- `loop` starts and stops the loop, and listens for questions while the session is open.
- `status` is read-only (what needs you, with the open questions, and what runs). Claude may
  suggest it.
- `code-review` reviews one pull request.
- `improve` routes to `repo.md` (this repository) or `kit.md` (the kit).
- `init` sets the repository and the machine up, and grants read-only tools (`tools.md`).
  All but `new` and `status` set `disable-model-invocation: true`.

Skills call the scripts by name (`factory-batch start`): the plugin puts `bin/` on the
Bash tool's `PATH` in Claude Code sessions. They start with `factory-status --check` and
take every path from `factory-status --paths`, never building one themselves.

The test suite checks the format: frontmatter on line 1, `name` equal to the folder,
a description with what and when under 1,024 characters, `SKILL.md` under 500 lines,
every link resolving, every supporting file linked, a contents list in files over 100
lines, no `.factory/bin` calls, and `/factory:<name>` cross-references.

## Scripts

- **bash 3.2** (macOS) compatible: no associative arrays, no `${var,,}`, guard empty
  arrays under `set -u`.
- `jq` renders templates and parses `gh` output; `perl` scrubs secrets and provides
  timeouts and `setsid` on macOS.
- Every command resolves the repository from the current directory, as above, so it
  works from any folder of any checkout or linked worktree.

## Working on the plugin

```bash
git clone https://github.com/tuanquanghpvn/factory-kit.git ~/src/factory-kit
claude --plugin-dir ~/src/factory-kit        # loads the clone in place for this session
FACTORY_KIT_DIR=~/src/factory-kit factory status --paths   # the terminal command on the clone
```

A `--plugin-dir` copy takes precedence over the installed plugin for that session; edits
apply after `/reload-plugins`. The copy needs its dependency installed
(`claude plugin install superpowers@claude-plugins-official`), or it does not load; to work on
superpowers at the same time, pass its clone too: `claude --plugin-dir ~/src/superpowers
--plugin-dir .`. Runs record the kit version as `<version>+<commit>` (and
`-dirty` with uncommitted changes), so history tells development runs apart.

## Tests

```bash
bash tests/run.sh                  # everything, several suites at a time
bash tests/run.sh bugs reviews     # only these suites (--list names them all)
bash tests/suites/bugs.sh          # one suite, shown while it runs
```

All of it takes about 14 minutes on an 8-core Mac that is also used for other things, four
suites at a time. Most of that is starting processes (`git`, `jq`, `node`), not waiting.
CI runs the suites in four parts on macOS and on Linux.

A suite (`tests/suites/*.sh`) runs in its own process and must not depend on another one:
what two of them need goes into `tests/lib.sh`, and a check never looks at the whole machine
(such as at every `claude` process). When you write one:

- Its second line, `# weight: N`, is its length in seconds on CI's macOS runner. The order
  and CI's four parts come from it, so a rough number is enough.
- Its last line is `finish`. Without its totals, `tests/run.sh` reports that the suite did
  not finish, and fails.
- `setup` makes a new world. Runs in it skip the check that the base branch is green
  (`BASELINE_GATES=none`), which would take a fifth of each; `BASELINE=full setup` keeps it.
- Do not wait a fixed time. `next_second` waits until GitHub's times differ. To act while an
  agent works, start the run with `FAKE_SLEEP=60` (at most that long), then call `agents_go`.

The suites use fake `gh`, `claude` and `codex` (`tests/fake/`) with real git, node, gates and
worktrees, against a throwaway repository with a local bare origin whose path ends in
`me/demo.git`, so its data is `me__demo` like a GitHub repository's. Each test world has
its own hub (`FACTORY_HUB_DIR`) and worktree root (`FACTORY_WORKTREE_ROOT`), and runs the
scripts from the source checkout, as the plugin would. The fake `claude` refuses to start
inside a Claude Code session like the real CLI, emits `stream-json`, and plays scenarios
chosen by `FAKE_SCENARIO`. The fake `codex` keeps the prompt and arguments of each call, gives
the result a test has prepared (`codex-result-N`) or no findings, and misbehaves with
`FAKE_CODEX` (`fail`, `hang`, `invalid`, `dirty`, `commit`...). The suites cover:

- **Set-up and layout:** `factory init`, nothing written in the repository, data in the
  hub and worktrees apart, repository identity (remote forms, subfolders, linked
  worktrees, a second clone refused, `--relink`, no remote, not set up), the terminal
  command and the install record, the manifests, `factory gates`.
- **Migration:** dry run, refusals, data, old export, worktree moves, exclude line, old
  kit moved out, marked skills removed, a second run, a run afterwards.
- **Tests that may change:** `--test-change` refuses a missing file, a non-test path and
  an empty reason; the list is in the issue and its hash; an approved test may be
  modified or deleted (prompt, verifier note, PR section, `run.json`); editing the list
  afterwards is refused; without a list, deleting a test is fed back; the hook allows
  listed files for the implementer and the fixer only.
- **Size and scope:** a file deleted whole counts only toward `MAX_DELETED_LINES` (shown
  apart in the diff, recorded in `run.json`), and over it the issue is parked with its own
  category; the implementer and verifier prompts leave code outside the spec in place and
  never reject for it.
- **Features:** success, edited existing tests, weak tests, verifier rejection, protected
  paths, oversized diffs, edited issues, untrusted authors, a full review queue, two runs
  racing for one issue, a red base, Claude Code failures, issues from linked worktrees.
- **Bugs:** both phases, approval by someone not allowed, guidance from comments, `auto`
  mode, not reproduced, product code changed during investigation, a test that does not
  reproduce, a fix in a protected path, edits to the locked test.
- **Answering and continuing** (the sections `answers: ...`): the question and the saved
  state of a hand-back; a feature, a fix and a stacked issue continuing in the same worktree
  and Claude session; what counts as an answer (who, when, quoted, fenced); each refusal
  and its comment; the verifier, the PR and later review rounds; an existing test allowed
  by an answer; the usage limit; the order of the queue and `MAX_REVIEW`; a lock left by a
  killed run; `factory batch answer` (refusals that change nothing, words byte for byte,
  races with a batch that stops or starts); `questions`, `wait --question`, `factory loop
  wait`, `factory status`; a run that ended just after its PR opened; a comment someone else
  edited; answers from a bug's investigation in its fix; a question in the call that reaches
  the budget.
- **Read-only tools and security:** tools for every session, failed preflight, public
  repositories, secret scrubbing, the plugin off in every agent session.
- **History:** `run.json` and reason categories, compressed transcripts, `runs.jsonl`,
  `sync` (merges, added commits, change requests, reverts, root cause decisions), `stats`,
  `prune`, `prune --orphans`, `share`.
- **Claude Code check:** nothing claimed when Claude Code does not start; works from
  inside a Claude session.
- **Batches:** started from a Claude session, status by step, one at a time and parallel,
  refused issues not retried, `stop` and `stop --now`, halting on a red base or a full
  queue, pinned paths and kit.
- **Review loop:** changes requested by someone not allowed, only allowed reviewers'
  comments, the queue limit not holding it back, a fast-forward push to the same PR, one
  answer per item posted on the PR, an unanswered item costing a round, nothing new since
  the last handover, a batch taking review changes first, a bug PR keeping its test
  locked, release keeping the PR, every reviewer's comments by default, collaborators only
  on a public repository, bots only with `REVIEW_BOTS`, `allowed` mode, PR numbers accepted,
  a PR the factory did not open refused. Also the verifier's severities and checklist and
  the TDD prompts.
- **Hub:** live data, settled PRs not fetched again, `AUTO_SYNC` off, two repositories
  and their shared failures.
- **Skills and templates:** the skill format, issue templates and overrides, the bug
  report's required sections.
- **Loop and its schedule:** `factory watch on` installs a LaunchAgent (a fake
  `launchctl`) or prints a cron line, sets `WATCH`; a tick runs ready issues in a batch,
  idles, waits for you at `MAX_REVIEW`, waits for a slot at `WATCH_MAX_ACTIVE`, stops at
  `MAX_COST_PER_DAY`, respects a pause and `WATCH=false`, starts requested code reviews;
  `status`; `off` removes the schedule; `factory stop` pauses it. `factory loop start`
  lifts a pause and runs the first check at once; `stop`, `stop --all`.
- **Budgets and usage limits:** `MAX_COST_PER_RUN` hands a run back after the call that
  crosses it; a usage limit requeues a feature (its work kept), hands a bug
  back, halts the batch and pauses the loop until the reset; webhook notifications.
- **Code review:** trusted PRs in a worktree after the gates, against the approved spec;
  read-only for other authors, forks and `CODE_REVIEW_RUN_CODE=never` (no repository, no
  shell); not posted without `--post`; a Comment review on the PR's commit with inline
  comments only on diff lines, secrets scrubbed, a 422 retried without inline comments;
  a reply without JSON; a closed PR; a usage limit; `--pending` by label actor; the label
  removed; the guard's `reader` and `reviewer` roles.
- **Independent reviewers** (the four suites `reviewers*`): settings, the store of findings,
  the PR section, `limited.pl` and `codex.sh` alone (`reviewers`); passes, answers, the limits,
  reviewers that fail (`reviewers-loop`); the reviewer `claude`, its cost and usage limit
  (`reviewers-claude`); stopping, a hand-back with findings, the PR and the statistics
  (`reviewers-handback`).
- **Superpowers:** the dependency in the manifests; the copy from the install record over
  another marketplace, an old cached version and other plugins' scripts; project scope of
  another repository ignored; the fallback ordering versions as numbers; the version in
  `run.json`, `factory status`, `--paths` and history stats; not installed.
- **Releases:** `tests/release/release.py` refuses a version without a dated changelog
  section, an undated or impossible date, `## Unreleased` below a release, versions out of
  order, and a version older than the last tag; it prints the release notes.

Also run, before committing:

```bash
shellcheck -x -S warning bin/* lib/*.sh reviewers/*.sh install.sh gates.sh prove-test.sh hooks/guard.sh tests/*.sh tests/suites/*.sh tests/fake/*
claude plugin validate --strict .
claude plugin validate --strict .claude-plugin/marketplace.json
python3 tests/release/release.py check
python3 tests/docs/check-links.py
```

## CI

Three workflows in `.github/workflows/`, with every action pinned to a commit (Dependabot
keeps the pins current) and read-only permissions unless a job needs more:

| Workflow | When | What |
|---|---|---|
| `test` | Every push to any branch, pull requests from forks, by hand | The suite on macOS (system bash 3.2 first on `PATH`) and Linux; shellcheck and actionlint; `claude plugin validate --strict` for the plugin and the marketplace; `release.py check` and `claude plugin tag --dry-run`; installing the plugin from the checkout into an empty Claude Code config, which must install superpowers with it; the documentation (links, anchors, Mermaid diagrams) |
| `secrets` | Every push, pull requests, weekly, by hand | gitleaks on the new commits, and on the whole history weekly. `.gitleaks.toml` allows only the fake keys of the scrubbing tests |
| `release` | After `test` passes for a push to `main`, or by hand on `main` | Tags and publishes the version in `plugin.json` if it has no tag yet ([Releasing](#releasing)) |

A pull request from a branch of this repository is tested by its push, so `test` skips the
duplicate `pull_request` run.

## Releasing

The version users get is `version` in `.claude-plugin/plugin.json` on `main`: Claude Code
installs the plugin from this repository's default branch and updates it when that version
changes. So `plugin.json` always holds a released version, and work not released yet waits
under `## Unreleased` in `CHANGELOG.md`.

1. Merge changes to `main` as usual, each with a line under `## Unreleased`.
2. To release, in one change (a pull request, or a commit on `main`):
   - rename `## Unreleased` to `## X.Y.Z - YYYY-MM-DD` (semver: breaking changes bump the
     major version, and are listed under `### Breaking`);
   - set `"version": "X.Y.Z"` in `.claude-plugin/plugin.json`.

   `python3 tests/release/release.py check` (also in CI) refuses a version without a dated
   section, versions out of order, or a version older than the last tag.
3. When `test` passes on `main`, the `release` workflow:
   - runs `claude plugin tag --push`, which validates the plugin and the marketplace entry
     and pushes the tag `factory--vX.Y.Z`;
   - creates the GitHub Release `factory X.Y.Z` with that CHANGELOG section as its notes.

   Pushes that do not change the version do nothing. If the tag was pushed but the release
   failed, the next run (or running the workflow by hand) creates it.
4. Users update with `claude plugin update factory@factory-kit`, or automatically if
   they turned on auto-update for the marketplace. `/factory:run` and batches keep the
   version they started with.

To tag by hand instead (for example while Actions is unavailable), run `claude plugin tag
--push` from the repository root on the release commit; the workflow then only creates the
GitHub Release.
