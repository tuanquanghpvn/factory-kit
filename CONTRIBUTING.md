# Contributing

Issues and pull requests are welcome. For anything bigger than a fix, open an issue first so
we can agree on the approach.

## Set up

```bash
git clone https://github.com/tuanquanghpvn/factory-kit.git
cd factory-kit
claude plugin install superpowers@claude-plugins-official   # the plugin's dependency
claude --plugin-dir .                           # a Claude Code session that loads this copy
FACTORY_KIT_DIR="$PWD" factory status --paths   # the terminal command on this copy
```

Edits apply after `/reload-plugins`. Runs record the version as `<version>+<commit>`, so history
tells them apart from a release.

## Where things are

The repository is the plugin, and its own marketplace.

| Path | What it holds |
|---|---|
| `bin/factory-*` | Starts a command, three lines each. Line 2 says what it does; `factory` lists them |
| `src/commands/` | One file per command. The comment at its top is its `--help` |
| `src/commands/run.ts`, `src/run/` | **The core:** takes one issue from claim to draft pull request. Start at `work()` in `run.ts`: it calls the steps in order |
| `src/batch/`, `src/loop/`, `src/watch/` | The queue and its worker; the loop in a session or terminal, and in the background |
| `src/desk/` | What needs the human in every repository, in which order: `factory status --all`, for `/factory:desk` |
| `src/container/` | A run in a container (`RUN_IN=container`): `container.ts` makes and uses it, `git.ts` brings its commits back, the `.cjs` files run in it or beside it |
| `src/code-review/`, `src/restack/`, `src/history/` | The parts of those commands. In `src/code-review/`, `ai.ts` has the markers, rounds and result of the AI review, and `finish-round.ts` posts it and moves the label |
| `src/watch/mirror.ts`, `src/lib/verified.ts` | The state label of an issue on its pull request, and the reverse; the label `factory:verified`, which only this file changes |
| `src/steward/` | What the steward finds on an open pull request (`factory steward`). Its round is a review round: `src/run/steward.ts`, and `src/run/merge.ts` for the base merged in |
| `src/qa/` | QA on DEV after the merge (`factory qa`): `select.ts` and `inputs.ts` find the pull requests, `plan.ts` checks the plan, `test.ts` starts the sessions, `result.ts` decides what came of it, `post.ts` writes to GitHub. What its agent may reach is in `src/lib/qa-guard.ts` |
| `src/routines/`, `routines/` | How a routine is read, run and turned into issues; the templates, one Markdown file each. A template's `collect` works in any repository, or says with `needs` what is missing |
| `src/lib/` | Shared by all, one file per subject; line 1 of each says which |
| `src/boot.cjs`, `src/limited.cjs` | Checks the Node version and starts a command; runs a program with a time limit |
| `scripts/gates.sh`, `scripts/prove-test.sh`, `hooks/guard.sh` | The project's checks, the proof that new tests fail without the change, and what an agent may do. Each only starts its file in `src/commands/`: settings and overrides call them by these paths |
| `settings/` | What an agent may do, per role |
| `prompts/`, `templates/` | What agents are told; what issues look like. A line `{{> name}}` in a prompt puts in `prompts/partials/name.md`, for text that several prompts share |
| `reviewers/` | The reviewer `codex`, and the format of a reviewer's result |
| `skills/` | The `/factory:*` commands: a short `SKILL.md`, and the files it reads when needed in `references/` |
| `tests/` | `run.sh`, one file per subject in `suites/`, unit tests of `src/lib/` in `unit/`, stand-ins for `gh`, `claude` and `codex` in `fake/` |
| `docker/` | The image of the factory, and its compose files. `tests/docker/run.sh` builds it and kills it at work |
| `docs/` | `guide.html`, published as the [online guide](https://tuanquanghpvn.github.io/factory-kit/guide.html), and the pages to look things up |

Nothing is ever written inside the plugin, since an update replaces it. Data goes to the
[hub](docs/configuration.md#where-everything-lives).

The diagrams in `guide.html` are ready-made SVG, so the page needs no script to draw them and
nothing from outside. The Mermaid source is next to each: change both. The only script on the page
folds the table of contents on a narrow screen and marks the chapter you are in; the page reads the
same without it.

## Tests

```bash
bash tests/run.sh --changed        # what your change needs, in less than five minutes
bash tests/run.sh                  # everything, several suites at a time: only before a release
bash tests/run.sh bugs reviews     # only these suites (--list names them all)
bash tests/suites/bugs.sh          # one suite, shown while it runs
bash tests/run.sh unit             # only the unit tests, in seconds
```

The suites need `jq`. They use real git, node and worktrees in a throwaway repository, and fake `gh`, `claude` and
`codex`. When you write a suite:

- What it makes goes into `$SUITE_TMP` (`setup` does that): it is deleted when the suite passed. A suite that failed
  keeps it, and says where.
- Its second line, `# weight: N`, is about how many seconds it takes. `--changed` and `--shard` count with it. Over
  240, split the suite: what its parts share goes into `tests/suites/lib/`.
- Its third line, `# covers: GLOB...`, names the files that it tests, by its subject and not by all that it happens to
  load. `--changed` picks suites by it, those that cover the most changed files first, and `unit` and `smoke` always.
  A unit test fails for a file of the factory that no suite covers.
- Its last line is `finish`. Without its totals `tests/run.sh` fails.
- `setup` makes a new world, and no suite depends on another: what two need goes into `tests/lib.sh`.
- A lock is a file that the shell makes with `set -C` (see `tests/fake/gh`), not a folder: the `mkdir` of
  Ubuntu 26.04 can tell two callers at once that it made it.
- Do not wait a fixed time. `next_second` waits until GitHub's times differ. To act while an agent
  works, start the run with `FAKE_SLEEP=60` (at most that long), then call `agents_go`.

Also run, before you open a pull request:

```bash
npm install --no-save --no-package-lock typescript@5.9.3 @types/node@22 && npx tsc -p .   # types
shellcheck -x -S warning bin/factory scripts/*.sh reviewers/*.sh hooks/guard.sh tests/*.sh tests/suites/*.sh tests/suites/lib/*.sh tests/unit/ask tests/fake/* tests/evals/run.sh tests/evals/claude docker/*.sh tests/docker/*.sh tests/docker/fkrun/claude tests/docker/fkrun/escape.sh
claude plugin validate --strict .
python3 tests/release/release.py check
python3 tests/docs/check-links.py
```

**A changed prompt or model is measured, not guessed.** `bash tests/evals/run.sh` gives the real
verifier 24 changes that pass every deterministic check, 12 with a known defect and 12 sound, and
counts what it catches and what it rejects wrongly. A run that stops with a question about the spec is
`asked`: neither caught nor accepted, since every spec there decides enough. It calls Claude on your account, at most about $5
unless `--max-usd` says otherwise, so run it by hand: before and after a change to
`prompts/verify-feature.md`, with `--trials 3` before you trust a difference. A case is a folder in
`tests/evals/verifier/`; when the verifier misses something in real work, add it there in a small,
made-up form, never with code or data of a private repository. When the folder's name would tell the verifier the answer,
give another one with `file` in `task.json`. The suite `evals` checks the cases with a stand-in and
never calls Claude; by hand: `--stand-in expected`, `accept` or `ask` (always a question; for the verifier only). `--role tester` does the same for the tester, after a change to
`prompts/try-app.md`: 5 cases in `tests/evals/tester/`, 3 with a defect that only shows in use. `--role triage` measures
`prompts/triage.md`: 6 findings of a routine in `tests/evals/triage/`, 3 that should start and 3 that should wait, each for a reason that its reply has
to name. `finding` in a `task.json` is what the routine would say, `collect` the command that it begins with. The aim is that none of the 3 starts: one
that waits without need costs a person a minute.

**After a change to `docker/`, or to how a restart is noticed:** `bash tests/docker/run.sh`, with Docker
running. It removes what it made.

**After a change to `src/container/`, or to what the runner does with a worktree:** `bash tests/docker/container.sh`, and
for the engine of its own `bash tests/docker/engine.sh`. A program or git command with its folder (`cwd`) in the worktree goes into
the container by itself (`src/lib/proc.ts`). A file in the worktree does not: use `src/lib/worktree-files.ts`, never `fs`.

**There is no CI: nothing runs on GitHub.** Run `npx tsc -p .`, `bash tests/run.sh --changed` and `python3 tests/docs/check-links.py`
yourself before you ask for a review. `--changed` names the suites that cover the change and did not fit into its time:
say in the pull request that they did not run. Everything runs once before a release, not for every change, also when the
change is to test code that all suites share. Of two whole runs on one machine the second waits for the first. Run the tests
on Linux as well as on a Mac when you change how processes, signals or locks work, above all before a release.

## Conventions

- **TypeScript that Node runs as it is:** no build and no packages, so only types that Node can strip
  (no `enum`, no parameter properties) and imports that end in `.ts`. Node 22.18 is the oldest one.
- **The few shell files run on bash 3.2** (the one macOS ships): `bin/factory`, the tests, and the
  starters in `scripts/`, `hooks/` and `reviewers/`.
- **Behavior changes come with tests** in `tests/suites/` and with the docs that describe
  them. Docs, prompts, skills and messages are in English.
- **The guarantees do not get weaker:** never merge, only `ALLOWED_AUTHORS`, read-only
  tools, nothing written into the served repository except what the human asks
  `/factory:init` and `/factory:qa setup` to write, no force push except `factory restack`'s leased push to an open
  stacked PR's own branch (the factory's own `refs/factory/` are no branches: they are pushed
  without force and deleted with a lease), and the shared `.factory/config.conf` never widens trust. A
  change that touches them says so in the pull request.
- **Every comment that the factory posts says that an AI wrote it:** build it with `byAi` (`src/lib/ai-comment.ts`). The hidden marker stays its
  first line. A unit test finds code that posts without it.
- **Changelog:** add a line under `## Unreleased` at the top of
  [CHANGELOG.md](CHANGELOG.md) for anything users notice. Do not change `version` in
  `.claude-plugin/plugin.json`; that happens when a release is cut
  ([Releasing](#releasing)).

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

   `python3 tests/release/release.py check` refuses a version without a dated
   section, versions out of order, or a version older than the last tag.
3. When all tests pass on that commit of `main`, on your machine (`bash tests/run.sh`, the whole of it):
   - `claude plugin tag --push` from the repository root validates the plugin and the marketplace entry
     and pushes the tag `factory--vX.Y.Z`;
   - `gh release create factory--vX.Y.Z --title "factory X.Y.Z" --notes "$(python3 tests/release/release.py notes X.Y.Z)"`
     creates the GitHub Release with that CHANGELOG section as its notes.
4. Users update with `claude plugin update factory@factory-kit`, or automatically if
   they turned on auto-update for the marketplace. `/factory:run` and batches keep the
   version they started with.

## Security

Report vulnerabilities privately, as [SECURITY.md](SECURITY.md) explains, not in an issue.

## License

By contributing, you agree that your contributions are licensed under the
[MIT License](LICENSE).
