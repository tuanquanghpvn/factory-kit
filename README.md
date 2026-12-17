# factory-kit

[![test](https://github.com/tuanquanghpvn/factory-kit/actions/workflows/test.yml/badge.svg)](https://github.com/tuanquanghpvn/factory-kit/actions/workflows/test.yml)
[![release](https://img.shields.io/github/v/release/tuanquanghpvn/factory-kit?label=release)](https://github.com/tuanquanghpvn/factory-kit/releases)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**You describe a feature or a bug. Claude builds it on your own machine, scripts and a second
Claude check it, and you get a draft pull request to review.**

factory-kit is a Claude Code plugin. It has no server of its own: the queue is your GitHub
issues, and every issue is built in a separate copy of your code.

```mermaid
flowchart LR
    A["<b>You</b><br/>describe the work,<br/>approve the issue"]:::you --> B["<b>Claude</b><br/>writes the code"]:::ai
    B --> C["<b>Scripts</b><br/>types, lint, tests"]:::script
    C -->|red| B
    C -->|green| D["<b>Fresh eyes</b><br/>reviewers (optional)<br/>and a verifier"]:::ai
    D -->|problems| B
    D -->|accepted| E["<b>You</b><br/>review the draft PR<br/>and merge"]:::you
    classDef you fill:#fde68a,stroke:#b45309,color:#111
    classDef ai fill:#bfdbfe,stroke:#1d4ed8,color:#111
    classDef script fill:#e5e7eb,stroke:#4b5563,color:#111
```

- **It does not take the agent's word for it.** Scripts run your checks, and prove that new
  tests fail without the change.
- **It stops for your decisions.** For a bug, it first finds the cause and waits for your
  approval. When it is stuck, it asks, and continues with your answer.
- **You can add a second opinion.** Let Codex, another Claude or your own script
  [review every change](docs/reviewers.md). Off by default, chosen per project.
- **Merging is always yours.** The factory never merges.

New to all this? Download this repository and open **[docs/guide.html](docs/guide.html)** in a
browser: the whole idea on one page, with pictures. (GitHub shows only its source.)

## Quick start

You need macOS or Linux, `git`, `jq`, `node`, `gh` (signed in) and Claude Code (signed in).

**1. Install the plugin**, once per machine, in a terminal:

```bash
claude plugin marketplace add tuanquanghpvn/factory-kit
claude plugin install factory@factory-kit
```

This also installs the [superpowers](https://github.com/obra/superpowers) plugin, which the
factory uses for planning.

**2. Set your project up**, in Claude Code, in the project's folder. It asks before it writes
anything:

```text
/factory:init
```

**3. Build something small:**

```text
/factory:new add formatBytes with tests      plan it together, approve the issue
/factory:run 12                              build issue 12 in the background
/factory:status                              what runs, and what needs you
```

Then review the draft pull request on GitHub. The long version, with a check after every step:
[Getting started](docs/getting-started.md). Installed before 4.0? See
[Migrating](docs/migrating.md).

## Commands

| Command | What it is for |
|---|---|
| **`/factory:new <sentence>`** | Start work: plan a feature or describe a bug, and end with an issue you approve |
| **`/factory:run <N...>`** | Build these issues now, or address your comments on a pull request |
| **`/factory:loop start\|stop`** | Let it work by itself: it checks GitHub every few minutes and builds what is ready |
| **`/factory:status [N]`** | See what needs you and what runs, or where one issue is and why |
| **`/factory:code-review <PR>`** | Review any pull request, and post the findings as comments if you like |
| **`/factory:init`** | Set a project up on this machine. Safe to run again |
| **`/factory:improve`** | Look at the numbers (merged, handed back, cost) and what to change |

You can also just talk: "address the comments on 57", "how is it going?", "why was 12 handed
back?". The same commands work in a terminal, as `factory <command>`.

## Make it fit your project

| To change | Where |
|---|---|
| The checks (types, lint, tests, build), size limits, protected files | `.factory/config.conf` in your repository, shared with your team |
| Reviewers, models, budgets, who may queue work | `config.conf` in `~/.factory-hub/repos/<owner__repo>/`, only on your machine |
| What the agents are told, what issues look like | `prompts/` and `templates/` in that same folder |

For example, to have Codex review every change in one project (your code then goes to OpenAI):

```bash
REVIEWERS="codex"
```

All settings: [Configuration](docs/configuration.md).

## What it will never do

- **Merge, approve a pull request, or push to your main branch.**
- **Run an issue from a stranger:** only issues by people you list are built.
- **Build something else than you approved:** the runner refuses a spec, plan or bug report
  that was edited after your approval.
- **Change protected files** (migrations, CI, `.env*`, `.claude/`): it hands such work back.
- **Pile up work:** it starts nothing new while 8 decisions wait for you (`MAX_REVIEW`).
- **Let a file in a repository send your code to another company:** only you can turn a
  reviewer on.

Secrets are scrubbed from what it posts to GitHub, and you can
[limit what it spends](docs/running.md#budgets-and-claude-usage-limits). How this works, and
its limits: [Security](docs/security.md).

## Documentation

**Start here**

| Read | To learn |
|---|---|
| [Visual guide](docs/guide.html) | The whole idea on one page. Open it in a browser |
| [Getting started](docs/getting-started.md) | Install, set a project up, first run, several machines, updates |
| [Everyday work](docs/workflow.md) | A feature, a bug and a large feature, step by step |

**Use it**

| Read | To learn |
|---|---|
| [Running the factory](docs/running.md) | Runs, the loop, answering questions, stacked pull requests, budgets, stopping |
| [Independent reviewers](docs/reviewers.md) | Codex, Claude or your own script as a second opinion |
| [Configuration](docs/configuration.md) | Every setting, where data lives, changes for one project, teams |
| [Read-only tools](docs/read-only-tools.md) | Let agents read Sentry, logs and metrics while they debug |
| [Troubleshooting](docs/troubleshooting.md) | When an issue comes back or something does not start |

**Understand it**

| Read | To learn |
|---|---|
| [How it works](docs/how-it-works.md) | The basics and the words, then labels, the feature and bug flows, the checks |
| [Issues and task contracts](docs/issues.md) | What an issue holds, how "done" is made checkable, tests that may change |
| [Pull requests](docs/pull-requests.md) | What a factory pull request tells you, and how your comments are handled |
| [History and improvement](docs/history-and-improvement.md) | The numbers, the logs, and improving from them |
| [Security](docs/security.md) | The layers of protection and their limits |

**Work on it:** [Development](docs/development.md), [Migrating](docs/migrating.md),
[Changelog](CHANGELOG.md).

## Contributing and security

Issues and pull requests are welcome: [CONTRIBUTING.md](CONTRIBUTING.md). Report
vulnerabilities privately, as [SECURITY.md](SECURITY.md) explains.

Inspired by [addyosmani/factory](https://github.com/addyosmani/factory). Task contracts use the
format of [software-factory](https://github.com/PaddyMc/software-factory).

## License

[MIT](LICENSE)
