# Development

How the kit is laid out, how its two skills are built, and how to test changes.

## Layout

```
factory-template/            cloned into <repo>/.factory
  install.sh                 asks how to ignore .factory/, creates local/, installs skills, creates labels
  defaults.conf              defaults (don't edit; your values go in local/config.conf)
  .gitignore                 ignores local/
  bin/factory-feature        spec + plan -> feature issue, hash-pinned
  bin/factory-bug            bug report -> bug issue, hash-pinned
  bin/factory-run            the runner: feature, bug investigation, bug fix
  bin/factory-batch          background runs (one at a time or parallel), status, wait, stop
  bin/factory-status         the control room
  bin/factory-stats          the dashboard: now, delivered, GitHub results, cost, next steps
  bin/factory-history        history, GitHub outcomes, statistics, hub export, retention
  bin/factory-tools          read-only MCP/CLI access for every session
  bin/factory-release        release a claim
  bin/factory-labels         create the labels
  gates.sh                   deterministic verdict for Node/TypeScript
  prove-test.sh              the new tests must fail without the change
  hooks/guard.sh             role-aware PreToolUse hook
  settings/*.json            base permissions for the working roles and the verifier
  prompts/                   feature-implement, bug-investigate, bug-fix, address-review,
                             revise, verify-feature, verify-bug, pr-body-feature, pr-body-bug
  templates/                 issue-feature, issue-bug, bug-report: the layout of factory issues
  skills/factory-new/        SKILL.md + feature.md, bug.md
  skills/factory-run/        SKILL.md + run.md
  skills/factory-stats/      SKILL.md
  skills/factory-review/     SKILL.md + review.md, kit-review.md
  skills/factory-setup/      SKILL.md
  lib/common.sh              shared functions
  tests/run.sh               end-to-end tests
  tests/fake/                stand-ins for gh and claude
  docs/                      this documentation
  local/                     (created at install, never committed) this machine's data
```

## The skills

The five commands are Claude Code skills in the standard layout: a folder with a short
`SKILL.md` (frontmatter, what and when, a routing table) and supporting files in the same
folder, linked one level deep and read only when needed.

- `factory-new` is the single entry for new work: it reads the description and routes to
  `feature.md` (brainstorming and writing-plans first) or `bug.md` (Phase 1 evidence).
  Claude may suggest it on its own.
- `factory-run` routes to `run.md` (run, review changes, progress, stop). It sets
  `disable-model-invocation: true`: only the human starts it, since it spends usage and
  claims issues.
- `factory-stats` is read-only (dashboard, what needs you, history). Claude may suggest it.
- `factory-review` routes to `review.md` (this repository) or `kit-review.md` (the kit).
- `factory-setup` grants read-only tools. Review and setup also set
  `disable-model-invocation: true`: they change the factory's own setup.

`install.sh` copies the skill folders to `~/.claude/skills/` (personal skills, so the
repository gains no files), marks them as installed by this kit, and records a fingerprint
of the kit's skill files. `--skills-only` updates them. Skills call `.factory/bin/...` of
whatever repository is open, so one installed copy serves every repository.

The test suite checks the format: frontmatter on line 1, `name` equal to the folder,
a description with what and when under 1,024 characters, `SKILL.md` under 500 lines,
every link resolving, every supporting file linked, and a contents list in files over 100
lines.

## Scripts

- **bash 3.2** (macOS) compatible: no associative arrays, no `${var,,}`, guard empty
  arrays under `set -u`.
- `jq` renders templates and parses `gh` output; `perl` scrubs secrets and provides
  timeouts and `setsid` on macOS.
- Every command resolves the repository as the parent of the kit folder (not the current
  directory), so it works from anywhere inside the repository.

## Tests

```bash
bash tests/run.sh
```

The suite uses fake `gh` and `claude` (`tests/fake/`) with real git, node, gates and
worktrees, against a throwaway repository with a local bare origin. The fake `claude`
refuses to start inside a Claude Code session like the real CLI, emits `stream-json`, and
plays scenarios chosen by `FAKE_SCENARIO`. It covers:

- **Features:** success, edited existing tests, weak tests, verifier rejection, protected
  paths, oversized diffs, edited issues, untrusted authors, a full review queue, two runs
  racing for one issue, a red base, Claude Code failures.
- **Bugs:** both phases, approval by someone not allowed, guidance from comments, `auto`
  mode, not reproduced, product code changed during investigation, a test that does not
  reproduce, a fix in a protected path, edits to the locked test.
- **Read-only tools and security:** tools for every session, failed preflight, public
  repositories, secret scrubbing.
- **History:** `run.json` and reason categories, compressed transcripts, `runs.jsonl`,
  `sync` (merges, added commits, change requests, reverts, root cause decisions), `stats`,
  `prune`.
- **Claude Code check:** nothing claimed when Claude Code does not start; works from
  inside a Claude session.
- **Batches:** started from a Claude session, status by step, one at a time and parallel,
  refused issues not retried, `stop` and `stop --now`, halting on a red base or a full
  queue.
- **Review loop:** changes requested by someone not allowed, only allowed reviewers'
  comments, the queue limit not holding it back, a fast-forward push to the same PR, one
  answer per item posted on the PR, an unanswered item costing a round, nothing new since
  the last handover, a batch taking review changes first, a bug PR keeping its test
  locked, release keeping the PR, every reviewer's comments by default, collaborators only
  on a public repository, bots only with `REVIEW_BOTS`, `allowed` mode, PR numbers accepted
  (`factory-run 100`, `factory-batch review 100`), a PR the factory did not open refused.
  Also the verifier's severities and checklist and the TDD prompts.
- **Hub:** export after each run, overrides with diffs, numbers-only mode, `AUTO_EXPORT`
  off, settled PRs not fetched again, two repositories and their shared failures.
- **Install:** the three ignore modes, safe re-runs, nothing written in `.git`, a clean kit
  clone, running from any folder, upgrading from the old six skills, the stale-skill note,
  the skill format, uninstall, prompt overrides, the superpowers allowlist, the role-aware
  hook.

Also run `shellcheck -x -S warning bin/* lib/common.sh install.sh tests/run.sh tests/fake/*`
before committing.

CI (`.github/workflows/test.yml`) runs the suite on macOS, with the system bash 3.2 put
first on `PATH`, and on Linux, plus shellcheck, on every push to `main` and every pull
request.
