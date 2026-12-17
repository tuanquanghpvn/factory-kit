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
- **A second opinion, if you want one.** Codex, another Claude session or a script of yours
  reads every change before the final check, and the agent fixes or answers what it finds
  ([independent reviewers](docs/how-it-works.md#independent-reviewers), off by default).
- **When it needs you, it asks.** An issue it cannot finish comes back with a question. You
  answer in the open Claude session, in a terminal or on GitHub, and
  [the same work continues](docs/running.md#when-an-issue-needs-you-answering).
- **Merging is always yours.** The factory never merges.

No server, no cloud, no orchestrator: the queue is GitHub Issues and labels, the workspace
is `git worktree`, the agents are `claude -p`. The factory's code is the plugin, its data
is in `~/.factory-hub`, its worktrees in `~/factory-worktrees`. In your repository there
is only what your team chooses to share (`/factory:init`): the gates and the task
contracts, in the format of [software-factory](https://github.com/PaddyMc/software-factory).
Inspired by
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
    subgraph MAC["The machine that builds<br/>/factory:run N, or /factory:loop start"]
        WORK["Implement or fix<br/>in its own worktree"]
        INV["Bug: investigate<br/>failing regression test"]
        CHK["Deterministic checks<br/>+ fresh verifier"]
    end
    NEW --> ISS
    ISS -->|feature| WORK
    ISS -->|bug| INV --> RC
    RC -->|"you approve"| WORK
    WORK --> CHK -->|pass| PR
    CHK -->|"needs a decision, serious problem<br/>or out of rounds"| BACK["needs-info<br/>with a question"]
    BACK -->|"you answer"| WORK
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

Then, in Claude Code, in each repository: **`/factory:init`**. It checks the tools,
registers the repository on this machine, creates the GitHub labels, writes the team's
factory files when the repository has none yet (for you to commit), gets the gates green,
offers read-only production access and the `factory` terminal command, and moves an
install from before the plugin (`<repo>/.factory`) for you. It is safe to run again.

Where things live:

| What | Where |
|---|---|
| The code (skills, scripts, prompts, templates) | The plugin, updated with `claude plugin update factory@factory-kit` |
| Each repository's config, runs, history, overrides | `~/.factory-hub/repos/<owner__repo>/` |
| One worktree per issue | `~/factory-worktrees/<owner__repo>/` (`WORKTREE_ROOT`) |
| In your repository | Only the team's files, when you agree in `/factory:init` and commit them: `.factory/config.conf`, `docs/plans/`, a section in `AGENTS.md` |

Step by step, including gate setup and several machines:
[docs/getting-started.md](docs/getting-started.md). Coming from an install in
`<repo>/.factory`: [docs/migrating.md](docs/migrating.md).

## Commands

Seven commands, one job each. Every action is a verb; looking at the present is `status`:

| Command | Your job | What it does |
|---|---|---|
| **`/factory:new <sentence>`** | Create work (where you plan) | Runs brainstorming and planning for a feature and writes its task contracts, gathers evidence for a bug, and ends with a GitHub issue after your approval |
| **`/factory:run <N...>`** | Run these issues, once (the machine that builds) | Runs the issues you name into draft PRs in the background, including the review comments you left on its PRs. Asks you what a handed-back issue needs, and continues it with your answer |
| **`/factory:loop start \| stop`** | Let it work by itself, or stop it | Checks GitHub every few minutes and runs what is ready (in dependency order, as stacked PRs), your review changes and requested code reviews; budgets and phone notifications; stops when too much waits for you |
| **`/factory:status [N]`** | Look, now | What needs you, what runs and at which step, the loop, stacked PRs, waiting issues; one issue: where and why |
| **`/factory:code-review <PR>`** | Review a pull request | A fresh reviewer reads any PR, against its approved spec if it has one, and shows or posts its findings as comments. Never approves |
| **`/factory:init`** | Prepare the repository on this machine | Tools, registration, labels, the team's shared files (gates and test layout for Node, Go, Rust or Python, the task contract format), green gates, read-only production tools, Codex as a reviewer. Safe to run again |
| **`/factory:improve`** | Look back, improve | The numbers over a period (delivered PRs, merge rate, hand-back reasons, cost), and changes proposed from them: this repository, or `kit` for every repository |

```text
/factory:init                     once per repository, per machine
/factory:new add CSV export       a feature, a bug, anything   /factory:status            what needs you, what runs
/factory:run 12 14                run these issues, once       /factory:status 12         one issue: where, why
/factory:loop start               work by itself               /factory:loop stop         stop (finish or --now)
/factory:code-review 57           review PR 57                 /factory:improve 7 days    the numbers, what to change
```

You can also talk normally: "address the comments on 57", "12: semicolon", "how is it
going?", "why was 12 handed back?". From a terminal, the same scripts run as `factory
<command>`: `factory loop start|stop|status`, `factory batch status`, `factory batch
answer 12 "semicolon"`, `factory code-review 57`, `factory plan
validate` (task contracts), `factory restack` (stacked PRs after a merge), `factory stats`
(the numbers).

**Labels do the small things**, from GitHub, even on a phone: `factory:ready-to-implement`
queues an issue (approves a bug's root cause, continues an issue you answered),
`factory:changes-requested` asks the factory to address your comments on its PR,
`factory:review-requested` asks for a code review of any PR. With the loop on, the machine
that builds picks them up by itself.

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
machine:** `/factory:init`.

**A feature**

| Step | Where | You do | The factory does |
|---|---|---|---|
| 1 | Planning | `/factory:new add CSV export to the reports page`. Answer the brainstorming questions, approve the design, approve the plan, pick the execution method | Runs `superpowers:brainstorming` and `writing-plans` with you, estimates the size (proposes a split if too large) |
| 2 | Planning | Approve the issue it drafts | Creates the issue from the template, labelled `factory:ready-to-implement` |
| 3 | Building | `/factory:run 12`, or nothing with the loop on | Implements in its own worktree, runs the gates, proves the tests, verifies with a fresh session, opens a draft PR |
| 4 | GitHub | Review the draft PR. Happy: **merge**. Not yet: comment, then step 5 | |
| 5 | Building | `/factory:run` "address the comments on 57" (PR or issue number), or the `factory:changes-requested` label with the loop on | Works through every comment, pushes to the same PR, answers each one on the PR |

**A bug, root cause unknown**

| Step | Where | You do | The factory does |
|---|---|---|---|
| 1 | Planning | `/factory:new checkout returns 500 when the cart is empty` (or a Sentry, log or issue link). Confirm the **expected behavior**, approve the issue | Gathers evidence the `systematic-debugging` way (errors, reproduction, recent changes; no fixing), fills in the bug report template, creates the issue |
| 2 | Building | `/factory:run 15` | Writes a failing regression test, finds the root cause, posts it on the issue (`factory:fix-review`) and stops |
| 3 | GitHub | Read the root cause (even on your phone); comment to steer, put `factory:ready-to-implement` back to approve | |
| 4 | Building | `/factory:run 15` again | Fixes the bug with the regression test locked, checks, verifies, opens a draft PR |
| 5 | GitHub | Review and merge, or comment and address as for a feature | |

**A larger feature** is split into parts at planning time, each with its own task contract
that depends on the one before. All parts are queued at once: the factory builds part 2
on top of part 1's open PR (a stacked PR that shows only part 2's changes), and so on, up
to `MAX_REVIEW` PRs waiting for you. You review and merge from the bottom up; `factory
restack` moves the rest onto `main` after each merge, squash or merge commit
([stacked PRs](docs/running.md#dependent-tasks-and-stacked-pull-requests)).

**Letting it work by itself:** on the machine that builds, `/factory:loop start`. It runs
what is ready right away, then checks every few minutes: ready issues, the review changes
you asked for, the code reviews you requested, stacked PRs to move after a merge. It stops
starting work while too many PRs wait for you, past its daily budget, or at a Claude usage
limit. You label from anywhere and review the PRs that come back. `/factory:loop stop`
stops it (running issues finish, or `--now`).

**Keeping an eye on it:** `/factory:status` shows what waits for you (PRs to review, root
causes to approve, issues handed back with the reason) and what runs now.
`/factory:improve` shows the numbers over time; when the status suggests it (every 10 runs
or so), run it and approve the changes you agree with.

## Guarantees

- **Never merges.** Agents work in an allowlist: no `git push`, no `gh`, no `curl` or web
  tools. Only the runner pushes the branch and opens the draft PR.
- **Only your issues run:** issues written or edited by anyone outside `ALLOWED_AUTHORS`
  are refused before anything is written.
- **What you approved is what runs:** the spec, plan and task contract are pinned by a
  SHA-256 hash, and the runner runs the contract's verification commands itself.
- **No force push** except `factory restack` moving an open stacked PR onto what it builds
  on, always with a lease on the commit it read.
- **No unattended pile-up:** when the PRs, root causes and questions waiting for you reach
  `MAX_REVIEW` (8), the factory stops starting new work.
- **Protected paths** (migrations, CI, `.env*`, `.claude/`) are never changed; such work is handed back to you.
- **Secrets are scrubbed** from everything posted to GitHub, and production access is
  read-only and opt-in.
- **Code reviews only comment:** `/factory:code-review` never approves, requests changes
  or pushes, and runs a PR's code only for your `ALLOWED_AUTHORS` on a branch of this
  repository; anyone else's PR is read, never run.
- **Budgets:** optional limits per run and per day stop the factory from spending more
  than you allow on Claude. What a Codex reviewer uses is not counted.
- **No file in a repository can turn a reviewer on**, and so send your code to another
  company. You name reviewers, on your own machine.

Details and limits: [docs/security.md](docs/security.md).

## Documentation

| Read | To learn |
|---|---|
| [Getting started](docs/getting-started.md) | Install the plugin, set a repository up, make gates green, first run, update, several machines |
| [Migrating](docs/migrating.md) | From `factory@factory-template` to `factory@factory-kit` (2.0.0); from `<repo>/.factory` to the plugin, and rolling back |
| [How it works](docs/how-it-works.md) | Issue labels, the feature flow, the two-phase bug flow, the checks, independent reviewers and the verifier |
| [Running the factory](docs/running.md) | `/factory:run`, `/factory:loop`, answering questions, stacked PRs, `/factory:code-review`, progress, stopping, budgets |
| [Configuration](docs/configuration.md) | Every setting, where data lives, per-repository overrides, team setup |
| [Read-only tools](docs/read-only-tools.md) | `/factory:init`: letting agents read Sentry, logs and metrics while debugging |
| [History and improvement](docs/history-and-improvement.md) | The numbers and run logs, `/factory:improve`, and improving the kit across repositories |
| [Security](docs/security.md) | The layers of protection and their limits |
| [Troubleshooting](docs/troubleshooting.md) | Issues handed back, denied tools, Claude Code not starting, set-up problems |
| [Development](docs/development.md) | Plugin layout, the skills, the test suite, releasing |
| [Changelog](CHANGELOG.md) | What changed in each release |

## Contributing and security

Issues and pull requests are welcome: [CONTRIBUTING.md](CONTRIBUTING.md). Report
vulnerabilities privately, as [SECURITY.md](SECURITY.md) explains.

## License

[MIT](LICENSE)
