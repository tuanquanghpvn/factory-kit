# Configuration

Every setting, where the factory keeps its data, and how to fit it to one project.

## Contents

- [Settings](#settings)
- [Shared settings](#shared-settings)
- [Languages](#languages)
- [Principles documents](#principles-documents)
- [The checks on the current base](#the-checks-on-the-current-base)
- [How often a change is sent back](#how-often-a-change-is-sent-back)
- [Independent reviewers](#independent-reviewers)
- [A reviewer of your own](#a-reviewer-of-your-own)
- [The tester](#the-tester)
- [Read-only tools](#read-only-tools)
- [Where everything lives](#where-everything-lives)
- [What reaches GitHub](#what-reaches-github)
- [Per-repository overrides](#per-repository-overrides)
- [Load order](#load-order)
- [Permissions for superpowers scripts](#permissions-for-superpowers-scripts)

## Settings

The full list, with comments, is in the plugin's `defaults.conf` (don't edit it: it is
replaced on every update). Put your values in the repository's `config.conf` in the hub,
`~/.factory-hub/repos/<owner__repo>/config.conf` (`factory status --paths` prints it), or,
for machine settings such as `WORKTREE_ROOT`, in `~/.factory-hub/config.conf`.

| Setting | Default | Meaning |
|---|---|---|
| `MAX_REVIEW` | 8 | Decisions waiting for you (draft PRs in `factory:human-review`, root causes, and open questions of issues handed back on this machine) before nothing new starts. Review changes and answered issues still run |
| `MAX_CHANGED_LINES` | 400 | Changed lines of code in files that are added or changed (added + removed; tests and files deleted whole not counted); more is handed back with a suggestion to split |
| `MAX_TEST_LINES` | 800 | Changed lines of tests in files that are added or changed; looser, since tests are easier to review and every feature must add them |
| `MAX_DELETED_LINES` | 2000 | Lines in files deleted whole, code and tests together. Reviewing a deleted file is checking that nothing still uses it, which the gates do, so removals get their own, larger limit |
| `GENERATED_GLOBS` | `**/__snapshots__/** **/*.snap` | Generated files not counted in either limit (lockfiles and binary files never are) |
| `MAX_ROUNDS` | 3 | How often the checks of one run may fail, also those on the current base and the tester's; the last failure hands the issue back ([the three limits](#how-often-a-change-is-sent-back)). A bug's investigation gets as many rounds of its own |
| `VERIFIER_ROUNDS` | 3 | How often the verifier may send a change back in one run; `0`: never. What it rejects after that is listed in the draft PR. Only in the hub |
| `BUG_FIX_REVIEW` | `human` | `human`: stop for root cause approval. `auto`: fix right away |
| `ALLOWED_AUTHORS` | your `gh` account | Who may write and edit issues, approve root causes, steer fixes and [answer](running.md#when-an-issue-needs-you-answering). `FACTORY_ACCOUNT` is never one of them |
| `FACTORY_ACCOUNT` | empty | The login of the GitHub account that only the factory uses ([an account of its own](running.md#a-github-account-for-the-factory)). It decides nothing; `ALLOWED_AUTHORS` must then name the people. A user account, not a GitHub App. Empty: the factory runs as you |
| `AGENT_ANSWERS` | `off` | `sourced`: the agent of your conversation may answer a question of the factory by itself, only when the answer is written already, with its source ([what it may answer](running.md#answers-by-the-agent)). `off`: only people answer |
| `PROTECTED_GLOBS` | `.factory/** .claude/** .github/workflows/** **/migrations/** **/*.sql .env*` | Paths never changed unattended |
| `CHECK_GLOBS` | lint, type and test configuration (`tsconfig*.json`, `eslint.config.*`, `vitest.config.*`, `pytest.ini`...) | Files that decide the checks: a run may not change them, nor add one to a folder that existed, unless its issue or your answer [allows it](running.md#issues-and-task-contracts). The scripts and check settings in `package.json`, `pyproject.toml` and `Cargo.toml` are always covered, dependencies are not. Name the script that a `package.json` script calls here too, such as `scripts/check.sh` |
| `PRINCIPLES` | `product:docs/PRODUCT.md design:docs/DESIGN.md threats:docs/THREAT_MODEL.md` | The [principles documents](#principles-documents), as words of `role:path`. A missing one is skipped. No run may change or add these files. `""`: none |
| `TESTS_ARE_LOAD_BEARING` | `true` | A run may add tests, never modify, rename or delete an existing one, except those its issue lists under [Tests that may change](running.md#issues-and-task-contracts) or your answer allows. `false` lets the agents change existing tests where the approved input changes the behavior they pin |
| `LANGUAGE` | detected | `node`, `go`, `rust` or `python`: picks the defaults of the next four rows ([languages](#languages)) |
| `TEST_FILE_REGEX` | the language's | Which files are tests (Node: `test/`, `*.test.ts`...; Go: `*_test.go`; Rust: `tests/*.rs`; Python: `test_*.py`, `*_test.py`, `tests/`) |
| `TEST_FILES_CMD` | the language's | Command that runs a few given test files (Node: `npm test --`) |
| `REQUIRED_FAST` / `REQUIRED_FULL` | `types lint` / `types lint test` | Gates that must pass (`lint` / `lint test` for Python without mypy) |
| `GATE_CMD_TYPES`, `_LINT`, `_TEST`, `_BUILD` | the language's (Node: detected from `package.json`) | Override a gate command |
| `GATES_PARALLEL` | `false` | `true`: types, lint and tests run at the same time, and the build after them, so a round of checks takes about as long as the tests alone. Only when they can run side by side |
| `BASELINE_GATES` | `full` | The gates that must be green on the base branch before a run starts (`fast`, `full` or `none`): otherwise every verdict would be measured against a broken base |
| `BASELINE_REUSE` | 86400 | Seconds a green baseline counts for the next runs from the same commit with the same checks, so the runs of a batch check it once. 0: before every run |
| `PUSH_HOOKS` | `true` | `false`: a push of the factory runs no git hook of the repository. For a `pre-push` hook that only repeats the checks, which the gates made on that very commit. Keep `true` when a hook does something the push needs, such as Git LFS. Only in the hub |
| `CHECK_TIMEOUT` | 900 | Seconds one check may take: each gate, each verification command of a task contract, and the run of the new tests without the change. Then it is stopped, with all it started, and counts as failed. Raise it when a healthy test suite takes longer |
| `CONTRACT_GLOBS` | `docs/plans/*.md` | The plans that hold [task contracts](running.md#issues-and-task-contracts) |
| `STACKING` | `true` | A task whose dependency has an open PR builds on top of it ([stacked PRs](running.md#dependent-tasks-and-stacked-pull-requests)); `false`: it waits for the merge |
| `SPEC_IN_PR` / `REMOTE_CLAIM` | `true` / `true` | See [what reaches GitHub](#what-reaches-github) |
| `SAVED_WORK` | `local` | `remote`: handed-back and paused work, uncommitted files included, also goes to a ref of the factory's own on origin, and any machine with this setting can [continue it](running.md#continuing-on-another-machine). Only in the hub |
| `ALLOW_SAVED_WORK_ON_PUBLIC_REPO` | `false` | Allow that on a public repository, where everyone can read it, and through an [SSH host alias](security.md#saved-work-on-origin) |
| `ALLOW_TOOLS_ON_PUBLIC_REPO` | `false` | Allow read-only production tools on a public repository |
| `FEATURE_BRANCH_PREFIX` / `BUG_BRANCH_PREFIX` | `factory/feat-` / `factory/fix-` | Branch names |
| `IMPLEMENT_MODEL` / `VERIFY_MODEL` | empty | For example, the strongest model for the verifier |
| `IMPLEMENT_EFFORT` / `VERIFY_EFFORT` | empty | How hard the agents think: `low`, `medium`, `high`, `xhigh` or `max`; empty: Claude Code's default. The reviewer `claude`, code reviews and routines use `VERIFY_EFFORT` |
| `IMPLEMENT_PERMISSION_MODE` | `dontAsk` | How the agents that write code (investigator, implementer, fixer) get permission. `dontAsk`: only what the allowlist names runs. `auto`: Claude Code's [auto mode](security.md#auto-mode) decides about the rest; **use it only inside a container**. The verifier, the tester and the reviewers always keep `dontAsk`. Only in the hub |
| `REVIEWERS` | empty (none) | [Independent reviewers](#independent-reviewers) that read every change last, once the verifier has judged it: `codex` (your code goes to OpenAI), `claude`, or the name of your own script; several separated by spaces. Only in the hub: the repository's shared settings cannot turn one on |
| `REVIEWER_ROUNDS` | 3 | How often the reviewers may send a change back in one run. Then they read it once more, and what they find is listed in the PR. So at most one pass more than this number, each one call per reviewer |
| `REVIEWER_TIMEOUT` | 1800 | Seconds one reviewer may take in one pass; then it is stopped and the run goes on without it |
| `REVIEWER_CODEX_MODEL` | empty | Model for `codex`; empty: Codex's own default, since your Codex settings are not read |
| `REVIEWER_CODEX_EFFORT` | `high` | How much `codex` thinks, also in a code review: `low`, `medium`, `high`, `xhigh` or what your model knows. Lower is faster and cheaper, and overlooks more. Empty: the model's own default |
| `REVIEWER_CLAUDE_MODEL` | empty | Model for `claude`; empty: as `VERIFY_MODEL` |
| `REVIEWER_CLAUDE_LEVEL` | `high` | How deep `claude` looks: the level of Claude Code's `code-review` skill, which it uses in every pass. `low`, `medium`, `high` or `xhigh`; lower is faster and cheaper, and overlooks more. Not used with `RUN_IN=container`. Only in the hub |
| `BASE_CHECK` | `true` | Before the verifier judges a change, its gates also run on the change [together with the base branch as it is now](#the-checks-on-the-current-base). `false`: never. Only in the hub |
| `TESTER` | `auto` | [The tester](#the-tester), a session that uses the running app before the verifier. `auto`: on when the base commit has `.claude/skills/verify/SKILL.md`; `off`: never |
| `APP_START_CMD` / `APP_READY_CMD` | empty | How the tester's app starts, in the foreground and on `$PORT`, and a command that gives 0 once it is ready. Without the second: ready once something listens on that port. Never a deploy |
| `APP_READY_TIMEOUT` | 120 | Seconds until the app must be ready |
| `TESTER_MODEL` / `TESTER_EFFORT` | empty | For the tester; empty: as `VERIFY_MODEL` and `VERIFY_EFFORT` |
| `TESTER_TIMEOUT` | 1800 | Seconds the tester's session may take; then it is stopped, and what it was to try counts as not checked |
| `TESTER_TOOLS` | empty | What the tester may use besides reading files: Claude Code permission rules, separated by spaces, such as `"Bash(curl:*) mcp__playwright"`. Never edits or web search. Only in the hub, like every row about the tester but the two commands |
| `QA_HOSTS` | empty | The hosts that [QA on DEV](running.md#qa-on-dev-factoryqa) may reach, separated by spaces: `dev.example.com`, `dev.example.com:8443`, `*.dev.example.com`. Never one of production. Only in the hub, like every `QA_` row |
| `QA_TOOLS` | empty | What QA may use besides reading files, written as `TESTER_TOOLS`. Never edits or web search |
| `QA_CHECK_CMD` | empty | A command that gives 0 when DEV can be used. It runs before each pull request, and after a failure; otherwise QA stops, and nothing counts as failed |
| `QA_AWS_PROFILE` | empty | A profile that can only read, for logs and tables. Empty: no `aws` |
| `QA_MODEL` / `QA_EFFORT` / `QA_TIMEOUT` | empty / empty / 1800 | For the sessions of QA; empty: as `VERIFY_MODEL` and `VERIFY_EFFORT`. Seconds for one pull request |
| `BEFORE_PICTURES` | `false` | `true`: when the tester took pictures of what people see now, a second short session takes the same ones in the app of the base commit ([pictures](#pictures)). One more start of the app, and one more call. Only in the hub |
| `PR_PICTURES` | `false` | `true`: the pull request shows the tester's pictures, as long as GitHub says that the repository is private. Never in a public or internal one. Only in the hub |
| `CLAUDE_PREFLIGHT` / `CLAUDE_PREFLIGHT_MODEL` | `true` / `haiku` | A tiny `claude -p` call before claiming, so a sign-in or limit problem never leaves an issue stuck |
| `SUPERPOWERS_SCRIPT_DIRS` | empty (from the installed superpowers) | Folders of superpowers helper scripts, to override the ones found |
| `RUN_RETENTION_DAYS` | 90 | After this, a run folder keeps only `run.json` |
| `REVIEW_COMMENTS_FROM` | `everyone` | Whose PR comments the review loop addresses: `everyone` (collaborators only on a public repository), `collaborators` (owners, organization members, collaborators) or `allowed` (`ALLOWED_AUTHORS`). Starting the loop is always `ALLOWED_AUTHORS`' decision |
| `REVIEW_BOTS` | `false` | Also address comments by bots (GitHub Apps such as AI reviewers or CI, which only repository admins install), whatever `REVIEW_COMMENTS_FROM` says |
| `REVIEW_REMINDER_RUNS` | 10 | The dashboard suggests `/factory:improve` after this many runs since the last recorded decision |
| `AUTO_SYNC` | `true` | After each run: fetch GitHub outcomes into the history |
| `WORKTREE_ROOT` | `~/factory-worktrees` | Where worktrees go, as `<WORKTREE_ROOT>/<owner__repo>/feat-N`; a machine setting. `FACTORY_WORKTREE_ROOT` overrides it |
| `RUN_IN` | `host` | Where the code of the repository and the agents run. `container`: [each run in a container of its own](linux-docker.md#each-run-in-a-container), without your GitHub token. Only in the hub, like the four rows below. Another word stops every command: it never falls back to `host` |
| `RUN_IMAGE` | `factory-kit` | The image of these containers. It must be on the machine already: a run pulls none |
| `RUN_CPUS` / `RUN_MEMORY` | `2` / `8g` | What one run may use at most, its app and tests included |
| `NETWORK_ALLOW` | empty | More hosts that a run in a container may reach: `name`, `*.name` for everything under it, `name:port` for another port than 443. [Allowed already](linux-docker.md#its-network): Claude's API and the usual package registries |
| `SYNC_SETTLE_DAYS` | 30 | A PR merged or closed longer ago is not fetched again |
| `WATCH` | `false` | The loop works in this repository: it runs its ready issues and [AI reviews](running.md#the-ai-review) by itself. Set by `factory loop start` / `stop` ([the loop](running.md#the-loop-working-by-itself)) |
| `WATCH_MAX_ACTIVE` | 1 | Batches and code reviews the loop lets run at once on this machine, every repository together; a machine setting. When all places are taken, one [AI review](running.md#the-ai-review) may run beside them. `0`: nothing starts |
| `WATCH_INTERVAL` | 300 | Seconds between the loop's checks; a machine setting |
| `WATCH_LOOK` | 3 | Seconds between the loop's short looks at GitHub between two checks: one call that asks whether an issue or a pull request changed, and a check at once when one did. While nothing changed, GitHub does not count it against the rate limit. So work that you approve, here or on another machine, starts within seconds. 0: it waits for the next check; a machine setting |
| `WATCH_STALE_AFTER` | 1800 | Seconds after which a check that was due and has not ended counts as stopped ([is it still working?](linux-docker.md#is-it-still-working)); a machine setting |
| `STEWARD` | `false` | `true`: the loop keeps open PRs of the factory ready: it repairs conflicts with the base and checks that fail because of the change, and GitHub's "Request changes" starts a review round ([the steward](running.md#the-steward-a-pull-request-stays-ready)). Only in your own config |
| `STEWARD_ROUNDS` | 3 | Repairs of the steward for one PR, at most; review rounds do not count. Only in your own config |
| `ROUTINES_MAX_WEEKLY` | 5 | Issues that all [routines](running.md#routines-looking-for-work) of a repository together may create in seven days; the rest is kept in a digest. 0: every proposal goes there |
| `ROUTINE_TIMEOUT` | 1800 | Seconds that a routine's command, its Claude session, and each session that checks a finding ([`--auto`](running.md#without-asking---auto)) may each take. What one session may cost is in the routine (`max_cost`), and `MAX_COST_PER_RUN` holds as well |
| `MAX_COST_PER_RUN` | empty (no limit) | US dollars of Claude cost after which a run is handed back (`budget_exceeded`). What a `codex` reviewer uses is not counted, nor a `claude` reviewer that was stopped at `REVIEWER_TIMEOUT` |
| `MAX_COST_PER_DAY` | empty (no limit) | The loop starts nothing new while the last 24 hours cost more, every repository on this machine; a machine setting ([budgets](running.md#budgets-and-claude-usage-limits)) |
| `NOTIFY_WEBHOOK` | empty | Also post notifications to an ntfy topic URL or a Slack incoming webhook, for a phone; a machine setting. Telegram has [its own setup](running.md#telegram) |
| `REX_TABS` | `false` | Start your session in the [Rex](https://www.superlogical.com/rex) terminal, and each issue of the loop or a batch opens a tab there (next to the session that runs the loop, else where the batch was started) that shows its log and what its agents do. Only to look at: closing it does not stop the run. Without Rex nothing changes |
| `AI_REVIEW` | `true` | With the loop on, the drafts of the factory get [an AI review](running.md#the-ai-review) before they come to you. `false`: they come straight to you; the label `factory:ai-review` that you put on a PR still counts. Only in the hub |
| `AI_REVIEW_ROUNDS` | 3 | How many AI reviews a PR gets before what is left comes to you. The count starts again when you ask for changes. Only in the hub |
| `AI_REVIEW_LEVEL` | `high` | How deep the AI review looks, and `factory code-review` in a terminal: the level of Claude Code's `code-review` skill, `low`, `medium`, `high` or `xhigh`. Not used where the PR is only read. Only in the hub |
| `CODE_REVIEW_RUN_CODE` | `allowed` | `allowed`: a code review installs and runs the gates of a PR by someone in `ALLOWED_AUTHORS` from a branch of this repository, and only reads every other PR. `never`: every review only reads |
| `CODE_REVIEW_CODEX` | `false` | `true`: `/factory:code-review` has Codex read the pull request too, beside Claude (the Codex CLI and your OpenAI account; `REVIEWER_CODEX_MODEL`, `REVIEWER_CODEX_EFFORT` and `REVIEWER_TIMEOUT` apply). Code of the repository goes to OpenAI: the whole repository at the PR's commit when it is private, for a fork or a public one it is handed only the diff. Only in your own config; a repository's shared config cannot turn it on ([code review](running.md#code-review-factorycode-review)) |
| `CODE_REVIEW_MAX_LINES` | 3000 | A larger PR is still reviewed, riskiest parts first, and the review says what it did not cover |

| Branch and worktree | Feature | Bug |
|---|---|---|
| Branch | `factory/feat-N` | `factory/fix-N` |
| Worktree | `~/factory-worktrees/<owner__repo>/feat-N` | `~/factory-worktrees/<owner__repo>/fix-N` |
| PR title | `feat: ...` | `fix: ...` |

## Shared settings

The repository can carry settings that everyone who builds it shares, committed with the
code: `.factory/config.conf` at its root. `/factory:init` (or `factory init --shared`)
writes it from the detected language, with the plan format in `docs/plans/README.md` and a
short section in `AGENTS.md`, for you to review and commit.

It is **read, never run as a script**: only `KEY=VALUE` lines, values taken as written
(`"double"` with `\"`, `'single'` or bare up to a `#` comment), no `$(...)` or variable
expansion. And only these keys, which describe the repository rather than a person or a
machine:

`LANGUAGE`, `BASE_BRANCH`, `MAX_REVIEW`, `MAX_CHANGED_LINES`, `MAX_TEST_LINES`,
`MAX_DELETED_LINES`, `GENERATED_GLOBS`, `MAX_ROUNDS`, `PROTECTED_GLOBS`, `CHECK_GLOBS`, `TEST_FILE_REGEX`,
`TEST_FILES_CMD`, `REQUIRED_FAST`, `REQUIRED_FULL`, `GATE_CMD_TYPES`, `GATE_CMD_LINT`,
`GATE_CMD_TEST`, `GATE_CMD_BUILD`, `GATES_PARALLEL`, `BASELINE_GATES`, `BASELINE_REUSE`, `SETUP_CMD`, `CHECK_TIMEOUT`, `SPEC_IN_PR`,
`CONTRACT_GLOBS`, `STACKING`, `PRINCIPLES`, `APP_START_CMD`, `APP_READY_CMD`.

Any other key is ignored with a note: who may queue work (`ALLOWED_AUTHORS`),
which account is the factory's and whether an agent may answer (`FACTORY_ACCOUNT`, `AGENT_ANSWERS`), whose review
comments count, tools, reviewers, how often the verifier may send a change back (`VERIFIER_ROUNDS`), what the tester may do, budgets, models, the permission mode, where a run works and what it may reach (`RUN_IN`, `NETWORK_ALLOW`), the loop, the AI review, the steward and which routines are on stay in
each person's hub, so a commit to the repository cannot widen what the factory trusts. `PROTECTED_GLOBS` there
**adds** paths to the kit's protected list; it cannot remove one. The agents never change
`.factory/**` (a protected path): a person does, in a normal pull request. The file is read
from the checkout the factory is registered with, so pull before a run picks up a change.

## Languages

`LANGUAGE` (empty = detected from the repository's root: `package.json`, then `go.mod`,
`Cargo.toml`, `pyproject.toml`/`setup.py`/`requirements.txt`) fills in each of these that
no config file sets:

| | Node | Go | Rust | Python |
|---|---|---|---|---|
| types | `typecheck` script, or `tsc --noEmit` | `go build ./...` | `cargo check --all-targets` | `mypy .` when `[tool.mypy]` or `mypy.ini` exists |
| lint | `lint` script | `go vet ./...` | `cargo clippy --all-targets -- -D warnings` | `ruff check .` |
| test | `test` script | `go test ./...` | `cargo test` | `python -m pytest -q` |
| test files | `test/`, `tests/`, `__tests__/`, `*.test.*`, `*.spec.*` | `*_test.go` | `tests/**/*.rs` | `tests/`, `test_*.py`, `*_test.py` |
| `TEST_FILES_CMD` | `npm test --` | `factory-test-files go` (its packages) | `factory-test-files cargo` (`--test` per file) | pytest |

With `uv.lock` or `poetry.lock`, Python commands run through `uv run` or `poetry run`. A
repository with both `package.json` and another language is Node unless `LANGUAGE` says
otherwise. These are starting points: set the commands your CI really runs (`go test -race
./...`, a clippy ratchet) in `.factory/config.conf`, for example:

```bash
GATE_CMD_TYPES="pnpm tsc --noEmit"
GATE_CMD_LINT="pnpm eslint ."
GATE_CMD_TEST="pnpm vitest run"
TEST_FILES_CMD="pnpm vitest run"   # must run a few given test files
# REQUIRED_FAST="types"            # a repository without lint
# REQUIRED_FULL="types test"
```

## Principles documents

A page each on what the team wants, for the agents and for people. `/factory:init principles` drafts the
missing ones with you, from the code, the docs and earlier review comments. Without the files nothing
changes.

| Role | File by default | Says | Who is pointed to it |
|---|---|---|---|
| `product` | `docs/PRODUCT.md` | What the product is, for whom, and what it is not | `/factory:new`, implementer, fixer |
| `design` | `docs/DESIGN.md` | How it is built, looks and behaves | implementer, fixer, [independent reviewers](#independent-reviewers), [the tester](#the-tester) |
| `threats` | `docs/THREAT_MODEL.md` | What it defends against, and which risks you accept | implementer, fixer, independent reviewers, verifier |

- **The version on the base commit counts**, for everyone. A document counts once it is merged.
- **No run changes them.** They are protected like `PROTECTED_GLOBS`, a missing one too: work that
  needs a change to one is handed back, and you make that change in a pull request of your own.
- **The approved spec wins.** `/factory:new` compares the design with all of them and points out a
  conflict while you plan. When the verifier finds one, it lists it for you in the PR under "What to
  check" and does not reject for it.
- **The verifier rejects for a principle only with the sentence that is broken**, so write sentences that
  can be quoted: "Every query filters by account", not "Security matters".
- **A risk that the threat model accepts is no finding**, unless the spec asks for protection
  against it.

Other files, or several for one role, in `.factory/config.conf` or your own `config.conf`:

```bash
PRINCIPLES="product:docs/PRODUCT.md design:docs/architecture.md design:docs/ui.md threats:docs/THREAT_MODEL.md"
```

A path is relative to the repository's root, with letters, digits and `. _ + @ -` only. A word that is not
`role:path` is ignored with a note. A symbolic link does not count as a document. These rules are
in the kit's prompts: an override of your own needs the line `{{PRINCIPLES_NOTE}}` to have them.
Not `docs/SECURITY.md`: GitHub shows that file as the page for reporting vulnerabilities. What a code
review of any PR (`/factory:code-review`) reads does not change.

## The checks on the current base

While the factory works on a change, other work is merged into the base branch. A change can be green
by itself and still break a test once both are together, also when git merges them without a
conflict. So after the checks of a round are green, the runner gets the base branch as it is now,
merges the two in a second copy of the code, and runs the same gates there. This is step `8a`. It is
on (`BASE_CHECK=true`), and runs in features, bug fixes and rounds on your PR comments.

| What comes out | What happens |
|---|---|
| The base branch has nothing new | Nothing to try: the run goes on |
| Green | The run goes on. The PR says under **How it was checked** with which commit of the base it is green |
| Red, and the base branch alone is green | The change and the base do not fit. The agent gets the output and changes its branch so that both are green. This counts as one of `MAX_ROUNDS`, and the next round tries again |
| Red, and the base branch alone is red too | Not the fault of the change. The run goes on, and the PR says under **What to check** which gates fail on the base |
| A conflict | The run goes on, and **What to check** names the files |
| It cannot be told (the base cannot be fetched, the second copy cannot be made, its setup fails) | The run goes on, and **What to check** gives the reason. A later round tries again |
| `RUN_IN=container` | The step is left out, and **What to check** says so |

- **The branch itself is never merged with the base** in this step, and gets no commit from it.
- **The second copy**, the side worktree, is a git worktree beside that of the run, with `-side` at the end of its name. It
  has its own dependencies, and is gone when the run ends. The reviewer `claude` works in it too.
- **It takes** the time of your gates once more when the base branch has moved. When it is red, the gates also run
  on the base branch alone, once for each commit of it.
- **The dependencies of the second copy** are set up once, and again when a `package.json` or a lockfile differs. With
  `SETUP_CMD`, that command runs again each time the copy moves to a commit with other files. That can be three times
  in one round: for the change merged with the base, for the base alone, and for the reviewer `claude`.
- A [stacked pull request](running.md#dependent-tasks-and-stacked-pull-requests) is not tried:
  `factory restack` brings it up to date.

## How often a change is sent back

A change goes through the same steps every time: the agent builds or fixes, the checks, [the tester](#the-tester)
where there is one, the verifier, and last your [reviewers](#independent-reviewers). Whatever sends it
back starts all of them again. So the commit in the pull request is one that the verifier has judged and that every
reviewer was given to read, with nothing changed after that. Three counters end this:

| Setting | Default | It counts | At the limit |
|---|---|---|---|
| `MAX_ROUNDS` | 3 | Failed checks: gates, limits, the test proof, the current base, a `fail` of the tester, a finding or a review comment that the agent left without an answer | The third failure hands the issue back (`rounds_exhausted`). No pull request opens with red checks |
| `VERIFIER_ROUNDS` | 3 | Times the verifier sent the change back | It sends nothing back any more. The reviewers still read, and what it rejects is listed in the draft pull request. It still judges every later commit, and only its latest verdict counts |
| `REVIEWER_ROUNDS` | 3 | Times the reviewers sent the change back | They read once more. What they find then is listed in the draft pull request, and nothing is changed after that |

- **The round number only goes up:** by one each time the agent is called, whatever the cause. It is no limit. The log and
  `/factory:status` show it with the counters:
  `7.4 implementer (round 4; sent back: checks 0/3, verifier 1/3, reviewers 2/3)`.
- **No counter goes back to 0 during a run.** A run that continues after your answer, and a round on your PR
  comments, start at 0.
- **With the defaults** the agent is called at most 7 times, and up to twice more for failed checks.
- **A bug's investigation** has no verifier and no reviewers. It gets `MAX_ROUNDS` rounds of its own.
- **A round of [the steward](running.md#the-steward-a-pull-request-stays-ready)** pushes nothing while something new is
  open: at any of the three limits it hands back.

What the pull request then says: [still open](running.md#what-is-still-open-in-a-pull-request).

## Independent reviewers

Off by default. Another model, or a script of your own, reads each change last: after the checks are
green and the verifier has judged it. One line in the repository's `config.conf` in the hub
turns it on:

```bash
REVIEWERS="codex"     # or "claude", or "codex claude", or the name of your own script
```

| Name | Who reads the change |
|---|---|
| `codex` | OpenAI's Codex CLI, installed and signed in on this machine. **Your code goes to OpenAI** |
| `claude` | A fresh Claude session for every pass, which uses Claude Code's own `code-review` skill and [may run code](#the-reviewer-claude) |
| any other name | [Your own script](#a-reviewer-of-your-own), `reviewers/<name>.sh` in the repository's data folder |

- **The agent answers every `critical` or `important` finding this change brought:** it fixes it
  with a commit, or declines it with a reason. A requirement of the task that is still not met
  counts as brought by the change, also when older code is the cause. Minor and older problems
  are only listed in the PR. A finding without an answer counts as a failed check.
- **When the approved task itself is wrong, or does not decide what is right, you decide.** The agent does not
  leave the spec for such a finding, and the factory [asks you](running.md#when-the-spec-is-the-cause) when it is
  `critical` or `important`.
- **After every answer the change goes through all steps again:** the checks, the verifier, who also judges the
  answers, and the reviewers, who read the whole change. When the agent declined everything and committed
  nothing, the reviewers do not read the same commit twice. They may send a change back
  [`REVIEWER_ROUNDS` times](#how-often-a-change-is-sent-back) (3). A declined finding comes back once, and only
  with new evidence.
- **Features, bug fixes and rounds on your PR comments are read.** Such a round knows the findings
  and answers of the run before it, and its reply on the PR says what the reviewers found. Not
  read: a bug's investigation, and a round that changed nothing.
- **It costs** one more call per reviewer and pass, and one more turn of the agent when there is
  something to answer. For `claude`, each call is a whole session of the `code-review` skill. What
  Codex uses is not in `MAX_COST_PER_RUN`, nor is a `claude` reviewer stopped at `REVIEWER_TIMEOUT`.
- **A reviewer that fails stops nothing** (not installed, signed out, too slow, no valid
  result): the run goes on with the others, and the PR [says so](#when-a-reviewer-did-not-review).
  Two things do stop a run: a wrong setting, before anything is claimed, and a Claude usage limit in
  the `claude` reviewer.

**Both at once** (`REVIEWERS="codex claude"`) is an option when your own review still finds bugs in the drafts: two models
overlook different things. They read at the same time, so a pass takes as long as the slower one. It costs both, up to 4
times in a run: with `claude` that is up to 4 sessions of [2 to 4 USD each](#the-reviewer-claude) of your Claude plan, and each
finding is one more round of everything before it. `MAX_COST_PER_RUN` limits it.

All of them are told the same facts: the approved task, your answers, the commits to compare, and the
earlier findings with the agent's answers. The prompt is `prompts/review-change.md`; `claude` has its
own, `prompts/review-change-claude.md`, except in a container run. What to look for, and what each severity means, is
the same for all of them and for `/factory:code-review`: `prompts/partials/review-guide.md` and `severities.md`. `factory history stats`
shows for each reviewer how many findings were fixed and declined: many declined and few fixed
are a sign that it is not worth it here.

### The reviewer `claude`

It reads the change the way `/factory:code-review` does: every pass
calls Claude Code's own `code-review` skill at `REVIEWER_CLAUDE_LEVEL` (`high`).

- **Where it works:** in the [second copy of the code](#the-checks-on-the-current-base), at the commit under
  review. Nothing it leaves there reaches the branch.
- **What it may do:** read, and run code to check a suspicion: the gates, the tests, the scripts of the
  project, `node`, `npx tsx`, `sed` and `awk`. Of `npm`, `pnpm`, `yarn` and `bun` it may run only the script and test commands, so it
  cannot install with them. It has no tool to edit files or to use the web, and may not commit or push.
  It gets none of your MCP servers and none of the [read-only tools](#read-only-tools) you granted. What it may run is in `settings/reviewer.json`
  ([Security](security.md#independent-reviewers)).
- **In a project that is not JavaScript** it can run only the gates and a few commands that read, since that file lists
  JavaScript tools, as `settings/implementer.json` does: to widen it, copy the kit's `settings/reviewer.json` to
  `settings/` in the repository's [data folder](#per-repository-overrides) and add your commands, such as `Bash(make:*)`.
- **What it costs:** one session of the skill per pass, from your Claude plan. It counts in
  `MAX_COST_PER_RUN`. A lower level or fewer `REVIEWER_ROUNDS` make it cheaper. Measured, to give
  an idea: a pass at `high` took 3 to 8 minutes and cost 2 to 4 USD (3.87 USD over a change of about 1,100 lines).
- **When the second copy cannot be made, or its setup fails,** `claude` does not review in that pass. It
  does not fall back to only reading.
- **With `RUN_IN=container`** there is no second copy. `claude` then only reads, in the worktree of the
  run, with the verifier's settings, the common prompt and without the skill. When it did review, the PR says that it
  reviewed without running code.

### When a reviewer did not review

When the latest pass of a reviewer failed, the PR says so at the top, under
[**Still open**](running.md#what-is-still-open-in-a-pull-request), with the reason:

| What happened | The line says |
|---|---|
| It never read the change in this run | `codex` did not review this change, and who did |
| It read an earlier commit, and failed after that | The commit that `codex` last read, and that it did not read what came after it |
| No reviewer read the change | No reviewer read this change, with the reason of each |

The pull request still opens. The line goes away when the reviewer reads the change in a later round of the same run. It is
no finding: it does not count as one that is open, and alone does not take the label `factory:verified` away. What to do
about a reason: [A reviewer did not review](troubleshooting.md#a-reviewer-did-not-review).

## A reviewer of your own

Put a script in `~/.factory-hub/repos/<owner__repo>/reviewers/<name>.sh` and its name in
`REVIEWERS`. A name has small letters, digits and `-` only. `claude` and `verifier` are taken; a script named
`codex.sh` replaces the kit's. For a command-line tool that reads a prompt and prints its
answer, this is the whole script:

```bash
#!/usr/bin/env bash
set -euo pipefail
my-model-cli < "$FACTORY_REVIEW_PROMPT" > "$FACTORY_REVIEW_OUT"
```

It runs with bash in the issue's worktree, without arguments, **with your rights and outside
any sandbox**, and gets:

| Variable | Holds |
|---|---|
| `FACTORY_REVIEW_PROMPT` | File with the complete prompt, which also describes the result |
| `FACTORY_REVIEW_SCHEMA` | File with the JSON Schema of the result, for tools that can enforce one |
| `FACTORY_REVIEW_OUT` | File to write the result to |
| `FACTORY_REVIEW_BASE`, `FACTORY_REVIEW_HEAD` | The two commits; the change is `git diff` between them |
| `FACTORY_REVIEW_MODEL`, `FACTORY_REVIEW_EFFORT` | `REVIEWER_CODEX_MODEL` and `REVIEWER_CODEX_EFFORT` for `codex`, else empty |

It has reviewed when it exits with 0 and the result is valid: the JSON below, alone or in the
last fenced `json` block of a longer text. Every key is required, except `in_task` (left out: `false`), and no other is allowed; the first 50
findings count.

```json
{"findings": [{"severity": "important", "introduced": true, "in_task": false,
  "path": "src/a.js", "line": 12, "title": "One line",
  "body": "What is wrong, when, and a fix", "repeats": null, "new_evidence": ""}]}
```

- `severity` is `critical`, `important` or `minor`. `introduced` is `false` for a problem that
  is older than this change. `line` is 0 and `path` is `""` when there is none.
- `in_task` is `true` when the approved task itself is the cause, or does not decide what is right. A `critical` or
  `important` one that this change brings is a [question for you](running.md#when-the-spec-is-the-cause) and stops a first
  build. So write the question in `title`, and in `body` what happens now and two or three options on lines of their own,
  the recommended one first, as in `prompts/partials/question-layout.md`.
- `repeats` names an earlier finding (`"F3"`) when it is the same one, and `new_evidence` says
  what is new about it. A problem reported again without its number counts as a new one, so the
  agent has to answer it again.
- It must not change the branch or leave files in the worktree, or the pass is void for every
  reviewer that works there: all but `claude`, which has a copy of its own (not in a container run).
  Write scratch files elsewhere.
- What it prints goes to `runs/<run-id>/reviewers/<pass>/<name>.log`. When it exits with
  another code, the last line is the reason shown in the PR.
- At the time limit, and when it ends, what it started is stopped too, except a process that
  made a session of its own (`setsid`): end such a one yourself.

## The tester

Tests show that the code does what its author thought of. The tester uses the app as a person would:
after green checks, before the verifier, a fresh Claude session tries every
acceptance criterion in the running app. It is off until your base branch has the skill
`.claude/skills/verify/SKILL.md`, which says how to use the app, which test data there is and what
never to do. `/factory:init` drafts it with you, and the start command in `.factory/config.conf`:

```bash
APP_START_CMD='npm run dev'                                # stays in the foreground, listens on $PORT
APP_READY_CMD='curl -fsS "http://localhost:$PORT/health"'  # optional
```

In the hub, on each machine that builds, you say what the tester may use:

```bash
TESTER_TOOLS="Bash(curl:*) mcp__playwright"
```

- **The runner starts the app** with the change in it, on a free port of its own (`PORT`, also
  `FACTORY_APP_PORT`), and always stops it with everything it started, also when the run is stopped
  or killed, except a process that made a session of its own (`setsid`, a daemon): end such a one
  yourself. Runs side by side do not meet, as long as the app listens on `$PORT` and shares no other
  port or database. When it needs a second port or a database of its own, derive them from `$PORT`
  in a script that starts it.
- **No start command** (a command-line tool, a library, serverless handlers): the tester only follows
  the skill.
- **What is right comes from the approved spec and criteria**, never from the code. For each criterion
  it reports `pass`, `fail` with the steps to see it again, or `could_not_check` with the reason.
- **Only a `fail` goes back to the agent**, and counts as one of `MAX_ROUNDS`. The next try is a fresh
  session and tries everything again. `could_not_check` never blocks; neither does a tester that
  fails, or takes too long.
- **An app that does not start** is a `fail` only when it does start on the base commit.
- **When the app ends by itself while it is used**, no pass counts: another program may have answered. The
  runner starts it again, once, for a fresh session. When it ends again, what passed counts as
  `could_not_check`; a `fail` still counts.
- **Each try starts with the same files**: afterwards the worktree is put back, a local database that git
  ignores too ([what is not](security.md#the-tester)).
- **It looks again when the code changed** after it, for example because the verifier or a reviewer sent it back. The
  verifier gets its report, and the PR has it as **Tried in the running app**. Screenshots stay in
  `runs/<run-id>/tester/<n>/`, with what the app printed ([pictures](#pictures)).
- **It costs** one more call per try, which counts in `MAX_COST_PER_RUN`.

`factory app` starts the app of your checkout the same way, waits until it is ready and stops it;
`factory app -- COMMAND` runs a command in between, with its `PORT`. What the tester may do is in
[security](security.md#the-tester).

### Pictures

A picture is made only where it says something faster than words, and each one has the words next to it.

| Picture | When | Where |
|---|---|---|
| **The flow before and after**, as two Mermaid diagrams | The change alters a flow or a structure, in the verifier's judgement. It reads the steps in the code itself, and the runner draws them | The description of the pull request |
| **What people see**, taken by the tester | The change alters it, and `TESTER_TOOLS` has a tool that takes pictures (a browser) | `tester/<n>/screenshots/` in the folder of the run |
| **The same before the change** | With `BEFORE_PICTURES=true` and a start command. The tester's result stands by then, and nothing here can change it | `tester/<n>/before/` there |

GitHub draws Mermaid by itself. Names in a diagram are cut at 40 characters and lose the signs that mean something
to Mermaid; a flow with more than 12 steps is left out.

**Pictures can show private data, so they stay on this machine.** With `PR_PICTURES=true` in the hub, and only
while GitHub says that the repository is private, those of the tester go into the pull request. GitHub takes no picture with a pull
request from a program, so the runner pushes them to `refs/factory/pictures/<run-id>`: no branch, not in the
change, and not in a clone. When that does not work, the pull request opens without them.

- Whoever can read the repository can see them, and git keeps them. **Before you make a repository public**, delete
  them: `git ls-remote origin 'refs/factory/pictures/*'` lists them, `git push origin --delete REF` deletes one. GitHub can
  still serve a deleted commit to who knows its id, until its support removes it.
- They show on github.com to who is signed in, not in e-mails.

"Explain PR 57", or `/factory:explain 57`, makes [a page](running.md#a-page-that-explains-a-pull-request) from all of this
on your machine, and publishes nothing.

## Read-only tools

Finding a cause often means looking at production: Sentry, CloudWatch Logs, metrics. You grant
that read access **once per repository**, and every session of the factory gets it, except
the tester and the [reviewer `claude`](#the-reviewer-claude) where it may run code.
`/factory:init tools` looks at what you have, proposes read-only items and records what you
approve in `tools.json` in the data folder. By hand:

```bash
factory tools add-mcp mcp__sentry__get_issue_details mcp__sentry__search_events
factory tools add-cli "aws logs filter-log-events" "aws logs tail"
factory tools set-env AWS_PROFILE=factory-readonly
factory tools add-preflight "aws sts get-caller-identity"     # fails: the run stops before the claim
factory tools check && factory tools show                     # also: remove, clear
```

- **Read-only credentials are the real boundary:** an AWS profile with `ReadOnlyAccess` or
  narrower, a Sentry token with read scopes only. The list is a second layer: no wildcards for
  MCP servers, and CLI prefixes refuse `gh`, `git push`, `curl`, `wget`, `rm`, `sudo`, shells
  and interpreters.
- **The gates run without that environment**, also when an agent runs them, so a test that
  depends on `AWS_PROFILE` gives the agent and the runner the same answer.
- **On a public repository** the runner refuses to start with tools configured, unless
  `ALLOW_TOOLS_ON_PUBLIC_REPO=true`.
- **An agent loads only the MCP servers of the tools you granted**, and none when you granted no MCP
  tool: every server adds tool definitions that the agent has to read past. This works for
  servers you added yourself (`claude mcp add`, user or local scope). When a granted tool comes from
  a plugin, a claude.ai connector or the project's `.mcp.json`, the sessions of that run load all your
  servers, and the log says why (`MCP servers for the agents`). Those in `.mcp.json` must have been
  approved once in an interactive Claude Code session in that repository.
- An MCP tool that only your own Claude Code settings allow is no longer available to the agents:
  grant it here.
- **What was missing is recorded.** When a run is handed back, `missing` in its `run.json` lists the permissions
  and the information it did not have. `/factory:improve` groups them into tools to grant; you decide.

## Where everything lives

The factory keeps three things apart, and none of them in your repository:

- **The plugin** holds the code. Claude Code replaces it on every update, so nothing is
  ever written there.
- **The hub**, `~/.factory-hub`, holds the data: one folder per repository, named
  `owner__repo` after the `origin` remote, plus the machine's config and the terminal
  command. It is small and worth keeping in backups. `FACTORY_HUB_DIR` moves it.
- **The worktrees**, under `WORKTREE_ROOT`: one per issue, large and disposable. Keep them
  out of backups (`factory init --exclude-from-backup` on macOS).

Commands find the repository from the current folder: any subfolder, and any linked
worktree (an Orca workspace, for example), resolves to the main checkout. One checkout per
repository is registered on a machine; `factory init --relink` moves the registration.

Runs write nothing to your repository or its `.git/` besides git's own worktree records.
The only files the factory puts in the repository are the [shared settings](#shared-settings) and the
[principles documents](#principles-documents) that `/factory:init` writes when you ask, and a routine
that you make with `factory routines new`, for you to commit. The `.factory-context/` folder in each worktree contains a `.gitignore` of `*`, so
it hides itself without any other ignore rule.

| What | Where, in `~/.factory-hub/repos/<owner__repo>/` |
|---|---|
| Your config for this repository | `config.conf` |
| Read-only MCP/CLI access | `tools.json` |
| The checkout registered for this repository | `checkout` |
| Each run's logs, full transcripts and `run.json` | `runs/<run-id>/` |
| History of every run, GitHub outcomes | `history/` |
| Approved improvement decisions | `decisions.md` |
| State of a bug between its two phases, or handed back to resume | `bugs/N/` |
| A feature or a fix that was handed back, or paused by a usage limit: where it stopped, its question, why, and the agent's summary. Gone when its PR opens or with `factory release` | `parked/N/` |
| What this machine shared or took over with `SAVED_WORK=remote` | `saved/N.json` |
| The last green baseline: its commit and checks, for `BASELINE_REUSE` | `baseline.json` |
| Background batches | `batch/` |
| What runs now; when the loop's last good check ended; since when its checks have stopped | `active/`, `loop-beat`, `loop-stopped` |
| Specs, plans and bug reports, out of git | `docs/specs`, `docs/plans`, `docs/bugs` |
| Which model wrote here at the loop's last look, for [what was too hard](running.md#what-was-too-hard) | `model-seen.json` |
| Prompt, permission and template overrides | `prompts/`, `settings/`, `templates/` |
| [The steward](running.md#the-steward-a-pull-request-stays-ready): rounds of each PR, and `evidence.jsonl` (flaky checks, and those that fail on the base branch); its log is `steward.log` | `steward/` |
| [Routines](running.md#routines-looking-for-work): which are on, the digest, and each look with its evidence and transcript | `routines/` |
| Your own [reviewers](#a-reviewer-of-your-own) | `reviewers/<name>.sh` |

What [the desk](running.md#the-desk-every-repository-in-one-conversation) has told you, of all repositories, is in
`~/.factory-hub/desk/`. The [pages that explain a pull request](running.md#a-page-that-explains-a-pull-request) are in
`~/.factory-hub/pages/`; delete them when you like. `~/.factory-hub/cache/` holds what Node compiled of the kit, so that commands start
faster; it is made again when you delete it.

## What reaches GitHub

| Setting | `true` (default) | `false` |
|---|---|---|
| `SPEC_IN_PR` | The feature's spec and plan are committed in the PR | They stay out of git; the agent reads them from `.factory-context/` |
| `REMOTE_CLAIM` | An empty claim commit is pushed first, so two machines can't build one issue | Only the local branch locks; nothing is pushed until the draft PR |

With `SAVED_WORK=remote`, work that stopped also goes to `refs/factory/saved/<branch>` until its pull
request opens ([what it holds](security.md#saved-work-on-origin)).
The tester's pictures go to a ref of the factory's own only with `PR_PICTURES=true` in a private repository ([pictures](#pictures)).

For bugs, the report and the root cause are **never committed**: they live on the issue
and in the PR body.

`/factory:new` saves what it writes in the data folder, out of git, and never commits it
while you plan:

- the superpowers spec and plan of a feature in `docs/specs/` and `docs/plans/`;
- the bug report in `docs/bugs/`.

The issue carries their content, so the machine that builds needs no copy. With
`SPEC_IN_PR=true`, the runner commits the spec and plan in the PR under
`docs/superpowers/specs|plans/`. To keep them in the repository yourself instead, say so to
`/factory:new`; it saves them where superpowers would and leaves committing to you.

## Per-repository overrides

A file with the same name in the repository's data folder replaces the plugin's:

```
templates/issue-feature.md      # the layout of feature issues
templates/issue-bug.md          # the layout of bug issues
templates/bug-report.md         # the bug report's sections (add required ones)
prompts/feature-implement.md    # conventions for the implementer
prompts/bug-investigate.md      # this repository's debugging hints
prompts/verify-bug.md           # extra review criteria for bugs
prompts/review-change.md        # what independent reviewers are told
prompts/review-change-claude.md # what the reviewer claude is told, except in a container run
prompts/routine.md              # what every routine is told, around what it looks for
prompts/triage.md               # what the session is told that checks a routine's finding (--auto)
prompts/try-app.md              # what the tester is told
prompts/before-pictures.md      # what the session is told that takes pictures of the app before the change
prompts/partials/hard-rules.md  # a part that several prompts share
reviewers/codex.sh              # another way to call Codex as reviewer
settings/implementer.json       # a wider allowlist, e.g. Bash(make:*)
settings/reviewer.json          # the same for the reviewer claude
```

A changed or new routine is no override in the data folder: it is a file in the repository,
`.factory/routines/NAME.md` ([your own](running.md#a-routine-of-your-own)).

In the three issue templates, `{{OVERVIEW}}` and `{{AT_A_GLANCE}}` are optional: the scripts fill them in, outside the hash. The overview is never
left out: without a line `{{OVERVIEW}}` it goes to the top of the issue.

Overrides survive plugin updates. After an update, compare them with the new kit files
(`diff -u <kit>/prompts/feature-implement.md <data>/prompts/feature-implement.md`): an
override replaces the whole file, so it does not pick up the kit's improvements.

A line such as `{{> hard-rules}}` in a prompt puts in `prompts/partials/hard-rules.md`. Keep these
lines in your copy: those parts then still follow the plugin, or your override of the part. A copy from before a release can lack
one that the kit's file has now: the [changelog](../CHANGELOG.md) names them.

The same goes for placeholders. Since [triage](running.md#without-asking---auto) can clear work that no person approved, these files say who
did, and your copy needs the new placeholder where it said "approved" or "approved by the human":

| File | New placeholder |
|---|---|
| `prompts/feature-implement.md` | `{{APPROVED_BY}}`, `{{APPROVED_PLAN}}`, `{{WHO_CHOSE}}` |
| `prompts/bug-investigate.md`, `prompts/bug-fix.md` | `{{APPROVED_BY}}` |
| `prompts/review-change.md`, `prompts/review-change-claude.md` | `{{TASK_IS}}`, `{{TASK_DOUBT}}`, `{{APPROVED_TASK}}` |
| `prompts/try-app.md` | `{{TASK_WAS}}`, `{{APPROVED_INPUT}}` |
| `prompts/partials/verifier-findings.md` | `{{APPROVED_TASK}}`, `{{TASK_DOUBT}}` |
| `prompts/partials/review-steps.md`, `prompts/address-review.md` | `{{APPROVED_TASK}}` |
| `prompts/pr-body-feature.md`, `prompts/pr-body-bug.md` | `{{TRIAGE_NOTE}}`, on a line of its own |

A copy without them still works: for work that triage cleared, the factory puts a correction at the top of the prompt and the note into the pull
request.

Start a template override from a copy of the kit's file, so it keeps the placeholders the
scripts need ([the issue: templates](running.md#issues-and-task-contracts)); the scripts
refuse a template without them. `/factory:improve` proposes prompt and permission
overrides when the history shows the agents keep missing the same rule; see
[history and improving](running.md#history-and-improving).

## Load order

Later ones win: the plugin's `defaults.conf`, the repository's `.factory/config.conf` (some keys
only), `~/.factory-hub/config.conf` (this machine), `repos/<owner__repo>/config.conf` (this
repository on this machine), the environment (`FACTORY_CLAUDE_BIN`, `FACTORY_WORKTREE_ROOT`).
Last, the [language](#languages) fills in the test layout and the gates that are still empty.
`FACTORY_HUB_DIR` moves the hub; it is only read from the environment.

## Permissions for superpowers scripts

Superpowers skills run helper scripts by absolute path: `subagent-driven-development`
uses `sdd-workspace`, `task-brief`, `review-package` and `sdd-repo`; `executing-plans` uses
`task-start` and `task-done`; `systematic-debugging` uses `find-polluter.sh`. The runner
allows exactly those files, with or without quotes around the path, for the working roles
only (not the verifier), from the superpowers copy that Claude Code loads:

1. the `installPath` of `superpowers@...` in `~/.claude/plugins/installed_plugins.json`
   (or under `CLAUDE_CONFIG_DIR`): `superpowers@claude-plugins-official`, the factory's
   dependency, first; a local or project-scope install counts only for its own repository;
2. without an install record, the highest version in Claude Code's plugin cache, compared
   as numbers (10.0.0 is newer than 9.9.9);
3. then skills copied by hand into `~/.claude/skills`.

Old version folders that Claude Code keeps in its cache after an update, marketplace
clones and other plugins' skills with the same names are never allowed. The verifier's
code-reviewer checklist comes from the same copy. Each run records the superpowers
version in `run.json` (`superpowers.version`, `.id`, `.skills`); `factory status` shows it,
and `factory history stats` counts runs by superpowers version.
