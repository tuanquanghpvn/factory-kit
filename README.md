# factory-kit

[![test](https://github.com/tuanquanghpvn/factory-kit/actions/workflows/test.yml/badge.svg)](https://github.com/tuanquanghpvn/factory-kit/actions/workflows/test.yml)
[![release](https://img.shields.io/github/v/release/tuanquanghpvn/factory-kit?label=release)](https://github.com/tuanquanghpvn/factory-kit/releases)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**You describe a feature, a bug or a goal. Claude builds it on your own machine, scripts and a second
Claude check it, and you get a draft pull request to review.**

factory-kit is a Claude Code plugin. It has no server of its own: the queue is your GitHub
issues, and every issue is built in a separate copy of your code.

**[Open the visual guide](https://tuanquanghpvn.github.io/factory-kit/guide.html)**: the whole idea on one page, with pictures. Start there if this is
new to you.

## How it works

1. **You describe the work** with `/factory:new` and approve the GitHub issue it writes.
2. **Claude writes the code**, in its own copy of your project.
3. **Scripts check it:** types, lint, tests, and whether the new tests really fail without the change.
4. **Fresh eyes read it:** [reviewers](docs/configuration.md#independent-reviewers) such as Codex if
   you turned them on, [a tester](docs/configuration.md#the-tester) that uses the running app if your
   project says how, then always a verifier, a Claude session that did not write the change.
5. **You review the draft pull request** and merge it, or ask for changes.

Whatever fails goes back to Claude, at most 3 rounds. When Claude is stuck it asks you, and
continues with your answer. For a bug it first finds the cause and waits for your approval.
For a [goal](docs/running.md#goals), such as "make loading 10 times faster", it tries one change after the other, measures each, and
keeps what helps.

The [guide](https://tuanquanghpvn.github.io/factory-kit/guide.html) draws all of this: the graph, the loops and the harness.

## Quick start

You need macOS or Linux, `git`, Node 22.18 or later, `gh` (signed in) and Claude Code (signed in).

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

**3. Make the checks green.** The factory trusts only your project's own checks, so they must pass
on your main branch first. `/factory:init` helps with that; `factory gates full` must end with
`status=GREEN`. Commit the lockfile, and keep build output in `.gitignore`.

**4. Protect your main branch** on GitHub (Settings → Rules): require a pull request and block
force pushes. No rule of the factory is as strong.

**5. Build something small:**

```text
/factory:new add formatBytes with tests      plan it together, approve the issue
/factory:run 12                              build issue 12 in the background
/factory:status                              what runs, and what needs you
```

Then review the draft pull request on GitHub.

**Update** with `claude plugin update factory@factory-kit`, then `/reload-plugins`. Your settings and
history stay: they live in `~/.factory-hub`, not in the plugin.

## Commands

| Command | What it is for |
|---|---|
| **`/factory:new <sentence>`** | Start work: plan a feature, describe a bug or set a goal, and end with an issue you approve. Or bring only an idea: it becomes a [project](docs/running.md#projects-from-an-idea-to-milestones), built one milestone after the other |
| **`/factory:run <N...>`** | Build these issues now, or address your comments on a pull request |
| **`/factory:loop start\|stop`** | Let it work by itself: the open session checks GitHub every few minutes, builds what is ready, and tells you what starts, what is ready and what needs you |
| **`/factory:loop monitor`** | Get the same news in another session, with what you missed |
| **`/factory:status [N]`** | See what needs you and what runs, or where one issue is and why |
| **`/factory:desk`** | One conversation for every repository: the news, what needs you first, and your answers, approvals and requests for changes on the right issue, also when it is built on another machine |
| **`/factory:code-review <PR>`** | Review any pull request with you: Claude and, if you turn it on, Codex read it, and you choose which findings are posted as comments |
| **`/factory:explain <PR>`** | Get one pull request explained on a page that stays on this machine, with pictures where they help |
| **`/factory:routines`** | Let it look for work on a schedule (failing checks, dead code, old documentation) and propose it as issues that wait for you. Off until you turn one on |
| **`/factory:init`** | Set a project up on this machine. Safe to run again |
| **`/factory:improve`** | Look at the numbers (merged, handed back, cost) and what to change |

You can also just talk: "address the comments on 57", "explain PR 57", "how is it going?", "why was 12 handed
back?". The same commands work in a terminal, as `factory <command>`.

## Make it fit your project

| To change | Where |
|---|---|
| The checks (types, lint, tests, build), size limits, protected files | `.factory/config.conf` in your repository, shared with your team |
| What the product is, your design rules, your threat model | [Principles documents](docs/configuration.md#principles-documents) in your repository; `/factory:init principles` drafts them with you |
| Reviewers, models, budgets, who may queue work | `config.conf` in `~/.factory-hub/repos/<owner__repo>/`, only on your machine |
| Whether open pull requests are kept ready (conflicts, failed checks) | `STEWARD=true` in the hub's config ([the steward](docs/running.md#the-steward-a-pull-request-stays-ready)) |
| What it looks for by itself, and when | `.factory/routines/` in your repository ([routines](docs/running.md#routines-looking-for-work)) |
| What the agents are told, what issues look like | `prompts/` and `templates/` in that same folder |

For example, to have Codex review every change in one project (your code then goes to OpenAI):

```bash
REVIEWERS="codex"
```

All settings: [Configuration](docs/configuration.md).

## What it will never do

- **Merge, approve a pull request, or push to your main branch.**
- **Run an issue from a stranger:** only issues by people you list are built.
- **Build something else than you approved:** the runner refuses a spec, plan, bug report or goal
  that was edited after your approval.
- **Change protected files** (migrations, CI, `.env*`, `.claude/`, your principles documents): it hands such work back.
- **Pile up work:** it starts nothing new while 8 decisions wait for you (`MAX_REVIEW`).
- **Let a file in a repository send your code to another company:** only you can turn a
  reviewer on.

Secrets are scrubbed from what it posts to GitHub, and you can
[limit what it spends](docs/running.md#budgets-and-claude-usage-limits). How this works, and
its limits: [Security](docs/security.md).

## Look things up

| Page | When you need it |
|---|---|
| [Configuration](docs/configuration.md) | Every setting, reviewers, read-only access to Sentry or logs, where data lives |
| [Running](docs/running.md) | Labels, answering questions, the loop, routines, stacked pull requests, budgets, stopping |
| [A machine that builds](docs/linux-docker.md) | The factory on a Mac mini or a Linux VM, or in a container |
| [Troubleshooting](docs/troubleshooting.md) | An issue came back, or something does not start |
| [Security](docs/security.md) | The layers of protection and their limits |

Working on the kit itself: [Contributing](CONTRIBUTING.md), [Changelog](CHANGELOG.md).

## Contributing and security

Issues and pull requests are welcome: [CONTRIBUTING.md](CONTRIBUTING.md). Report
vulnerabilities privately, as [SECURITY.md](SECURITY.md) explains.

Inspired by [addyosmani/factory](https://github.com/addyosmani/factory). Task contracts use the
format of [software-factory](https://github.com/PaddyMc/software-factory).

## License

[MIT](LICENSE)
