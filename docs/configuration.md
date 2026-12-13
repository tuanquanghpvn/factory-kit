# Configuration

Every setting, what stays on your machine, what reaches GitHub, and how to adapt the
factory to one repository.

## Contents

- [Settings](#settings)
- [Where everything lives](#where-everything-lives)
- [What reaches GitHub](#what-reaches-github)
- [Local-only documents](#local-only-documents)
- [Per-repository overrides](#per-repository-overrides)
- [Load order](#load-order)
- [Team setup](#team-setup)
- [Permissions for superpowers scripts](#permissions-for-superpowers-scripts)

## Settings

The full list, with comments, is in `.factory/defaults.conf` (part of the kit; don't edit
it). Put your values in `.factory/local/config.conf`.

| Setting | Default | Meaning |
|---|---|---|
| `MAX_REVIEW` | 3 | Decisions waiting for you (PRs + root causes) before nothing new starts |
| `MAX_CHANGED_LINES` | 400 | Changed lines of code (added + removed, tests not counted); more is handed back with a suggestion to split |
| `MAX_TEST_LINES` | 800 | Changed lines of tests; looser, since tests are easier to review and every feature must add them |
| `GENERATED_GLOBS` | `**/__snapshots__/** **/*.snap` | Generated files not counted in either limit (lockfiles and binary files never are) |
| `MAX_ROUNDS` | 3 | Rounds per phase |
| `BUG_FIX_REVIEW` | `human` | `human`: stop for root cause approval. `auto`: fix right away |
| `ALLOWED_AUTHORS` | your `gh` account | Who may write and edit issues, approve root causes and steer fixes |
| `PROTECTED_GLOBS` | `.factory/** .claude/** .github/workflows/** **/migrations/** **/*.sql .env*` | Paths never changed unattended |
| `TEST_FILES_CMD` | `npm test --` | Command that runs a few given test files |
| `REQUIRED_FAST` / `REQUIRED_FULL` | `types lint` / `types lint test` | Gates that must pass |
| `GATE_CMD_TYPES`, `_LINT`, `_TEST`, `_BUILD` | empty (detected) | Override a detected gate command |
| `SPEC_IN_PR` / `REMOTE_CLAIM` | `true` / `true` | See [what reaches GitHub](#what-reaches-github) |
| `ALLOW_TOOLS_ON_PUBLIC_REPO` | `false` | Allow read-only production tools on a public repository |
| `FEATURE_BRANCH_PREFIX` / `BUG_BRANCH_PREFIX` | `factory/feat-` / `factory/fix-` | Branch names |
| `IMPLEMENT_MODEL` / `VERIFY_MODEL` | empty | For example, the strongest model for the verifier |
| `CLAUDE_PREFLIGHT` / `CLAUDE_PREFLIGHT_MODEL` | `true` / `haiku` | A tiny `claude -p` call before claiming, so a sign-in or limit problem never leaves an issue stuck |
| `SUPERPOWERS_SCRIPT_DIRS` | empty (found automatically) | Folders of superpowers helper scripts |
| `RUN_RETENTION_DAYS` | 90 | After this, a run folder keeps only `run.json` |
| `REVIEW_COMMENTS_FROM` | `everyone` | Whose PR comments the review loop addresses: `everyone` (collaborators only on a public repository), `collaborators` (owners, organization members, collaborators) or `allowed` (`ALLOWED_AUTHORS`). Starting the loop is always `ALLOWED_AUTHORS`' decision |
| `REVIEW_BOTS` | `false` | Also address comments by bots (GitHub Apps such as AI reviewers or CI, which only repository admins install), whatever `REVIEW_COMMENTS_FROM` says |
| `REVIEW_REMINDER_RUNS` | 10 | The dashboard suggests `/factory-review` after this many runs since the last recorded decision |
| `AUTO_EXPORT` | `true` | After each run: fetch GitHub outcomes and copy the history to the hub |
| `HUB_DIR` | `~/.factory-hub` | The hub folder; the `FACTORY_HUB_DIR` environment variable overrides it |
| `HUB_INCLUDE_TEXT` | `true` | `false`: the hub gets numbers and categories only |
| `SYNC_SETTLE_DAYS` | 30 | A PR merged or closed longer ago is not fetched again |

| Branch and worktree | Feature | Bug |
|---|---|---|
| Branch | `factory/feat-N` | `factory/fix-N` |
| Worktree | `.factory/local/worktrees/feat-N` | `.factory/local/worktrees/fix-N` |
| PR title | `feat: ...` | `fix: ...` |

## Where everything lives

```mermaid
flowchart LR
    subgraph REPO["Your repository"]
        subgraph KIT[".factory/  (a clone of factory-template)"]
            CODE["bin/ lib/ hooks/ prompts/<br/>settings/ skills/ defaults.conf<br/>updated with git -C .factory pull"]
            subgraph LOCAL[".factory/local/  (ignored by the kit, never committed)"]
                CFG["config.conf, tools.json"]
                OVR["prompts/, settings/ overrides"]
                DATA["runs/ logs + transcripts<br/>history/<br/>bugs/ investigation state"]
                WTS["worktrees/feat-N, fix-N"]
                DOCS["docs/specs, plans, bugs"]
            end
        end
        IGN[".gitignore or .git/info/exclude<br/>one line: /.factory/<br/>(chosen at install)"]
    end
    subgraph REMOTE["GitHub"]
        I2["Issues + labels<br/>(always: the queue)"]
        B2["Branch + draft PR<br/>(always: the result)"]
        C2["Empty claim commit"]
        D2["Spec + plan in the PR"]
    end
    DOCS -.->|"content goes in the issue body"| I2
    WTS -->|"code changes"| B2
    WTS -.->|"only with REMOTE_CLAIM=true"| C2
    WTS -.->|"only with SPEC_IN_PR=true, features"| D2
```

Your repository gains one folder, `.factory/`, plus the ignore line you chose. Inside it:

- **The kit** (`bin/`, `prompts/`, ...): identical to the `factory-template` repository,
  updated with `git -C .factory pull`. Don't edit it directly.
- **`.factory/local/`**: everything belonging to this machine. The kit's own `.gitignore`
  excludes `local/`, so the clone stays clean and `git pull` always works.

The factory writes nothing to your repository's `.git/`, except the exclude line if you
chose that option. The `.factory-context/` folder in each worktree contains a `.gitignore`
of `*`, so it hides itself without any other ignore rule.

| What | Where |
|---|---|
| Your config for this repository | `.factory/local/config.conf` |
| Read-only MCP/CLI access | `.factory/local/tools.json` |
| Each run's logs, full transcripts and `run.json` | `.factory/local/runs/<run-id>/` |
| History of every run, GitHub outcomes | `.factory/local/history/` |
| Approved improvement decisions | `.factory/local/decisions.md` |
| Bug investigation state between the two phases | `.factory/local/bugs/N/` |
| Background batches | `.factory/local/batch/` |
| Worktrees | `.factory/local/worktrees/feat-N`, `fix-N` |
| Specs, plans and bug reports you don't want to commit | `.factory/local/docs/specs`, `plans`, `bugs` |
| Prompt, permission and template overrides for this repository | `.factory/local/prompts/`, `.factory/local/settings/`, `.factory/local/templates/` |

## What reaches GitHub

| Setting | `true` (default) | `false` |
|---|---|---|
| `SPEC_IN_PR` | The feature's spec and plan are committed in the PR | They stay out of git; the agent reads them from `.factory-context/` |
| `REMOTE_CLAIM` | An empty claim commit is pushed first, so two machines can't build one issue | Only the local branch locks; nothing is pushed until the draft PR |

For bugs, the report and the root cause are **never committed**: they live on the issue
and in the PR body.

## Local-only documents

- `/factory-new` saves bug reports to `.factory/local/docs/bugs/`.
- When `/factory-new` runs brainstorming, tell Claude: "Save the design to
  `.factory/local/docs/specs/` and the plan to `.factory/local/docs/plans/`; don't commit
  them." `/factory-new` looks there too. With `SPEC_IN_PR=true`, the two files are placed
  in the PR under `docs/superpowers/specs|plans/`.

## Per-repository overrides

A file with the same name in `.factory/local/` replaces the kit's:

```
.factory/local/templates/issue-feature.md   # the layout of feature issues
.factory/local/templates/issue-bug.md       # the layout of bug issues
.factory/local/templates/bug-report.md      # the bug report's sections (add required ones)
.factory/local/prompts/feature-implement.md   # conventions for the implementer
.factory/local/prompts/bug-investigate.md     # this repository's debugging hints
.factory/local/prompts/verify-bug.md          # extra review criteria for bugs
.factory/local/settings/implementer.json      # a wider allowlist, e.g. Bash(make:*)
```

Start a template override from a copy of the kit's file, so it keeps the placeholders the
scripts need ([the issue: templates](how-it-works.md#the-issue-templates)); the scripts
refuse a template without them. `/factory-review` proposes prompt and permission
overrides when the history shows the agents keep missing the same rule; see [history-and-improvement.md](history-and-improvement.md).

## Load order

```mermaid
flowchart LR
    A["Defaults<br/>in the code"] --> B[".factory/defaults.conf<br/>part of the kit"]
    B --> C[".factory/local/config.conf<br/>yours, this repository"]
    C --> D["Environment<br/>FACTORY_CLAUDE_BIN, FACTORY_HUB_DIR"]
    D --> E(["Final value"])
```

## Team setup

For everyone on a team to use the same factory version, add it as a submodule instead of
a plain clone:

```bash
git submodule add https://github.com/tuanquanghpvn/factory-template.git .factory
.factory/install.sh --no-ignore
```

`.factory/local/` still belongs to each machine, because the kit ignores it.

## Permissions for superpowers scripts

Superpowers skills run helper scripts by absolute path: `subagent-driven-development`
uses `sdd-workspace`, `task-brief`, `review-package` and `sdd-repo`; `executing-plans` uses
`task-start` and `task-done`; `systematic-debugging` uses `find-polluter.sh`. The runner
finds their folders under `~/.claude/plugins` and `~/.claude/skills` and allows exactly
those files, for the working roles only (not the verifier).
