# factory-kit

[![test](https://github.com/tuanquanghpvn/factory-kit/actions/workflows/test.yml/badge.svg)](https://github.com/tuanquanghpvn/factory-kit/actions/workflows/test.yml)
[![release](https://img.shields.io/github/v/release/tuanquanghpvn/factory-kit?label=release)](https://github.com/tuanquanghpvn/factory-kit/releases)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

A software factory that runs entirely on your Mac, as a Claude Code plugin. You make the
judgment calls; the machine does the execution, checks its own work, and hands you a
draft PR.

- **Features:** you brainstorm, approve the design and approve the plan
  ([superpowers](https://github.com/obra/superpowers)). The factory implements, checks,
  verifies and opens a draft PR.
- **Bugs:** you say what correct behavior is. The factory reproduces the bug, finds the
  root cause and **stops for your approval**. Only then does it fix, check, verify and open
  a draft PR.
- **Merging is always yours.** The factory never merges.

No server, no cloud, no orchestrator: the queue is GitHub Issues and labels, the workspace
is `git worktree`, the agents are `claude -p`. Nothing of the factory lives in your
repository: its code is the plugin, its data is in `~/.factory-hub`, its worktrees in
`~/factory-worktrees`. Inspired by
[addyosmani/factory](https://github.com/addyosmani/factory).

```mermaid
flowchart LR
    subgraph YOU["You, in Claude Code"]
        NEW["/factory:new + one sentence<br/>feature: design and plan<br/>bug: evidence"]
    end
    subgraph GH["GitHub"]
        ISS["Issue<br/>ready-to-implement"]
        RC["Root cause comment<br/>fix-review"]
        PR["Draft PR<br/>with evidence"]
    end
    subgraph MAC["The machine that builds, /factory:run"]
        WORK["Implement or fix<br/>in its own worktree"]
        INV["Bug: investigate<br/>failing regression test"]
        CHK["Deterministic checks<br/>+ fresh verifier"]
    end
    NEW --> ISS
    ISS -->|feature| WORK
    ISS -->|bug| INV --> RC
    RC -->|"you approve"| WORK
    WORK --> CHK -->|pass| PR
    CHK -->|"serious problem<br/>or out of rounds"| BACK["needs-info<br/>with the reason"]
    PR -->|"you review and merge"| SHIP["Ship"]
```

The runner **does not take the agent's word for it**: it runs the gates (types, lint,
tests, build) itself, proves that the new tests fail without the change, and asks a
separate Claude session, which never saw the author's reasoning, to verify the diff.

## Install

Requirements: macOS (Linux works too), `git`, `gh` (signed in), `jq`, `node` and Claude Code
(signed in). The [superpowers](https://github.com/obra/superpowers) plugin is a dependency:
installing the factory installs it from Anthropic's official marketplace
(`superpowers@claude-plugins-official`).

Once per machine, in a terminal:

```bash
claude plugin marketplace add tuanquanghpvn/factory-kit
claude plugin install factory@factory-kit
# installed as factory@factory-template before 2.0.0? see docs/migrating.md
```

(or, in Claude Code 2.1.275 and later, `/plugin install factory --marketplace tuanquanghpvn/factory-kit`)

On a machine where Claude Code has never run interactively, add the official marketplace
first: `claude plugin marketplace add anthropics/claude-plugins-official`.

Then, in Claude Code, in each repository: **`/factory:setup`**. It checks the tools,
registers the repository, creates the GitHub labels, offers read-only production access
and the `factory` terminal command, and moves an install from before the plugin
(`<repo>/.factory`) for you. Make the gates green on your main branch before the first run.

Where things live:

| What | Where |
|---|---|
| The code (skills, scripts, prompts, templates) | The plugin, updated with `claude plugin update factory@factory-kit` |
| Each repository's config, runs, history, overrides | `~/.factory-hub/repos/<owner__repo>/` |
| One worktree per issue | `~/factory-worktrees/<owner__repo>/` (`WORKTREE_ROOT`) |
| In your repository | Nothing: no folder, no ignore line, nothing in `.git` |

Step by step, including gate setup and several machines:
[docs/getting-started.md](docs/getting-started.md). Coming from an install in
`<repo>/.factory`: [docs/migrating.md](docs/migrating.md).

## Commands

| Command | Where | What it does |
|---|---|---|
| **`/factory:new`** | Where you plan | Starts **any** work from one sentence: runs brainstorming and planning for a feature, gathers evidence for a bug, and ends with a GitHub issue after your approval |
| **`/factory:run`** | The machine that builds | Runs issues in the background, addresses your PR review comments, shows progress, stops work |
| **`/factory:stats`** | Anywhere | Dashboard: what runs, what waits for you, results on GitHub, cost, what to do next |
| **`/factory:review`** | Now and then | Proposes improvements from the history: this repository, or `kit` for every repository |
| **`/factory:setup`** | Once per repository, on each machine | Sets the repository and the machine up; read-only access to Sentry, logs, metrics, ... |

```text
/factory:run 12 14        run these issues            /factory:stats            dashboard
/factory:run all          every ready issue           /factory:stats needs      what waits for you
/factory:run progress     what the runs are doing     /factory:stats history    past runs
/factory:run stop         finish current, start none  /factory:review kit       improve the kit
```

You can also talk normally: "address the comments on 57", "how is it going?",
"stop after this one", "how are we doing this week?". From a terminal, the same scripts
run as `factory <command>`: `factory batch status`, `factory run --dry-run 12`,
`factory stats --days 7`.

## Basic workflow

Every piece of work starts the same way: **`/factory:new` and one sentence about what you
want**. You don't pick a superpowers skill; `/factory:new` reads the sentence, says
whether it is a feature or a bug, and takes you to the issue:

```text
/factory:new add CSV export to the reports page             -> feature: brainstorm, plan, issue
/factory:new checkout returns 500 when the cart is empty    -> bug: evidence, expected behavior, issue
/factory:new https://sentry.io/organizations/acme/issues/1  -> bug
```

Planning and building can happen on the same machine or on two (for example a laptop for
planning and a Mac mini that builds). GitHub is the only link between them: the issue
carries everything, and every issue follows the same template
([`templates/`](templates/)). Specs and plans are saved in the hub and never committed
while you plan: the issue carries them, and the factory commits them in its PR.

**Once per machine:** install the plugin (above). **Once per repository, on each
machine:** `/factory:setup`.

**A feature**

| Step | Where | You do | The factory does |
|---|---|---|---|
| 1 | Planning | `/factory:new add CSV export to the reports page`. Answer the brainstorming questions, approve the design, approve the plan, pick the execution method | Runs `superpowers:brainstorming` and `writing-plans` with you, estimates the size (proposes a split if too large) |
| 2 | Planning | Approve the issue it drafts | Creates the issue from the template, labelled `factory:ready-to-implement` |
| 3 | Building | `/factory:run 12` (or `all`) | Implements in its own worktree, runs the gates, proves the tests, verifies with a fresh session, opens a draft PR |
| 4 | GitHub | Review the draft PR. Happy: **merge**. Not yet: comment, then step 5 | |
| 5 | Building | `/factory:run` "address the comments on 57" (PR or issue number) | Works through every comment, pushes to the same PR, answers each one on the PR |

**A bug, root cause unknown**

| Step | Where | You do | The factory does |
|---|---|---|---|
| 1 | Planning | `/factory:new checkout returns 500 when the cart is empty` (or a Sentry, log or issue link). Confirm the **expected behavior**, approve the issue | Gathers evidence the `systematic-debugging` way (errors, reproduction, recent changes; no fixing), fills in the bug report template, creates the issue |
| 2 | Building | `/factory:run 15` | Writes a failing regression test, finds the root cause, posts it on the issue (`factory:fix-review`) and stops |
| 3 | GitHub | Read the root cause (even on your phone); comment to steer, put `factory:ready-to-implement` back to approve | |
| 4 | Building | `/factory:run 15` again | Fixes the bug with the regression test locked, checks, verifies, opens a draft PR |
| 5 | GitHub | Review and merge, or comment and address as for a feature | |

**Keeping an eye on it:** `/factory:stats` shows what waits for you (PRs to review, root
causes to approve, issues handed back with the reason) and how the factory is doing. When
it suggests a review (every 10 runs or so), run `/factory:review` and approve the changes
you agree with.

## Guarantees

- **Never merges.** Agents work in an allowlist: no `git push`, no `gh`, no `curl` or web
  tools. Only the runner pushes the branch and opens the draft PR.
- **Only your issues run:** issues written or edited by anyone outside `ALLOWED_AUTHORS`
  are refused before anything is written.
- **What you approved is what runs:** the spec and plan are pinned by a SHA-256 hash.
- **No unattended pile-up:** when the PRs and root causes waiting for you reach
  `MAX_REVIEW` (3), the factory stops starting work.
- **Protected paths** (migrations, CI, `.env*`, `.claude/`) are never changed; such work is handed back to you.
- **Secrets are scrubbed** from everything posted to GitHub, and production access is
  read-only and opt-in.

Details and limits: [docs/security.md](docs/security.md).

## Documentation

| Read | To learn |
|---|---|
| [Getting started](docs/getting-started.md) | Install the plugin, set a repository up, make gates green, first run, update, several machines |
| [Migrating](docs/migrating.md) | From `factory@factory-template` to `factory@factory-kit` (2.0.0); from `<repo>/.factory` to the plugin, and rolling back |
| [How it works](docs/how-it-works.md) | Issue labels, the feature flow, the two-phase bug flow, the checks and the verifier |
| [Running the factory](docs/running.md) | `/factory:run` and `factory batch`: background runs, parallel runs, progress, stopping |
| [Configuration](docs/configuration.md) | Every setting, where data lives, per-repository overrides, team setup |
| [Read-only tools](docs/read-only-tools.md) | `/factory:setup`: letting agents read Sentry, logs and metrics while debugging |
| [History and improvement](docs/history-and-improvement.md) | `/factory:stats`, run logs, `/factory:review`, and improving the kit across repositories |
| [Security](docs/security.md) | The layers of protection and their limits |
| [Troubleshooting](docs/troubleshooting.md) | Issues handed back, denied tools, Claude Code not starting, set-up problems |
| [Development](docs/development.md) | Plugin layout, the skills, the test suite, releasing |
| [Changelog](CHANGELOG.md) | What changed in each release |

## Contributing and security

Issues and pull requests are welcome: [CONTRIBUTING.md](CONTRIBUTING.md). Report
vulnerabilities privately, as [SECURITY.md](SECURITY.md) explains.

## License

[MIT](LICENSE)
