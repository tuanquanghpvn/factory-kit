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
| `bin/factory-run` | **The core:** takes one issue from claim to draft pull request. Read it top to bottom: its steps are numbered |
| `lib/run/` | The functions of `factory-run`: `agent.sh` (calls Claude), `checks.sh`, `review.sh` (verifier, reviewers, summary), `handback.sh` |
| `bin/factory-*` | The other commands. Line 2 of each says what it does; `factory` lists them |
| `lib/common.sh` | Shared by all: constants, paths, locks. It loads the other `lib/*.sh`, one per subject; line 3 of most says which |
| `lib/config.sh`, `lib/text.sh`, `lib/issues.sh` | Settings; rendering and scrubbing; what an issue body holds |
| `lib/github.sh`, `lib/queue.sh`, `lib/loop.sh`, `lib/news.sh` | GitHub reads; which issues can run; budgets and the loop; news and notifications |
| `lib/tools.sh`, `lib/superpowers.sh` | Granted read-only tools; the superpowers copy in use |
| `lib/parked.sh`, `lib/reviewers.sh` | Handed-back work and answers; independent reviewers |
| `lib/checks.sh` | What decides the checks (configuration, scripts), and whether a change touches it |
| `lib/mcp.sh` | Which MCP servers an agent's session loads |
| `lib/contracts.mjs`, `lib/limited.pl` | Task contracts; a command with a time limit |
| `scripts/gates.sh`, `scripts/prove-test.sh` | The project's checks; the proof that new tests fail without the change |
| `hooks/guard.sh`, `settings/` | What an agent may do, per role |
| `prompts/`, `templates/` | What agents are told; what issues look like. A line `{{> name}}` in a prompt puts in `prompts/partials/name.md`, for text that several prompts share |
| `reviewers/` | The reviewer `codex`, and the format of a reviewer's result |
| `skills/` | The `/factory:*` commands: a short `SKILL.md`, and the files it reads when needed in `references/` |
| `tests/` | `run.sh`, one file per subject in `suites/`, stand-ins for `gh`, `claude` and `codex` in `fake/` |
| `docs/` | `guide.html`, published as the [online guide](https://tuanquanghpvn.github.io/factory-kit/guide.html), and four pages to look things up |

Nothing is ever written inside the plugin, since an update replaces it. Data goes to the
[hub](docs/configuration.md#where-everything-lives).

The diagrams in `guide.html` are ready-made SVG, so the page needs no script and nothing from
outside. The Mermaid source is next to each: change both.

## Tests

```bash
bash tests/run.sh                  # everything, several suites at a time
bash tests/run.sh bugs reviews     # only these suites (--list names them all)
bash tests/suites/bugs.sh          # one suite, shown while it runs
```

They use real git, node and worktrees in a throwaway repository, and fake `gh`, `claude` and
`codex`. When you write a suite:

- Its second line, `# weight: N`, is about how many seconds it takes. CI's four parts come from it.
- Its last line is `finish`. Without its totals `tests/run.sh` fails.
- `setup` makes a new world, and no suite depends on another: what two need goes into `tests/lib.sh`.
- Do not wait a fixed time. `next_second` waits until GitHub's times differ. To act while an agent
  works, start the run with `FAKE_SLEEP=60` (at most that long), then call `agents_go`.

Also run, before you open a pull request:

```bash
shellcheck -x -S warning bin/* lib/*.sh lib/run/*.sh scripts/*.sh reviewers/*.sh hooks/guard.sh tests/*.sh tests/suites/*.sh tests/fake/* tests/evals/run.sh tests/evals/claude
claude plugin validate --strict .
python3 tests/release/release.py check
python3 tests/docs/check-links.py
```

**A changed prompt or model is measured, not guessed.** `bash tests/evals/run.sh` gives the real
verifier 16 changes that pass every deterministic check, 9 with a known defect and 7 sound, and
counts what it catches and what it rejects wrongly. It calls Claude on your account, at most about $5
unless `--max-usd` says otherwise, so run it by hand: before and after a change to
`prompts/verify-feature.md`, with `--trials 3` before you trust a difference. A case is a folder in
`tests/evals/verifier/`; when the verifier misses something in real work, add it there in a small,
made-up form, never with code or data of a private repository. CI checks the cases with a stand-in and
never calls Claude.

**CI runs on Linux only**, with a newer bash than the 3.2 of macOS. Run the suites on a Mac as
well when you change a script, above all before a release.

## Conventions

- **Scripts run on bash 3.2** (the one macOS ships): no associative arrays, no `${var,,}`,
  guard empty arrays under `set -u`.
- **Behavior changes come with tests** in `tests/suites/` and with the docs that describe
  them. Docs, prompts, skills and messages are in English.
- **The guarantees do not get weaker:** never merge, only `ALLOWED_AUTHORS`, read-only
  tools, nothing written into the served repository except what the human asks
  `/factory:init` to write, no force push except `factory restack`'s leased push to an open
  stacked PR's own branch, and the shared `.factory/config.conf` never widens trust. A
  change that touches them says so in the pull request.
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

## Security

Report vulnerabilities privately, as [SECURITY.md](SECURITY.md) explains, not in an issue.

## License

By contributing, you agree that your contributions are licensed under the
[MIT License](LICENSE).
