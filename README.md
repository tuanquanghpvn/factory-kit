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

## Two ways to use it

Not sure which? Start with the first. You can add the second later, and nothing on your Mac has to be set up again.

### 1. Everything on your Mac

You talk to Claude and the factory builds, on the same machine.

```text
your Mac
  you + Claude Code ──▶ an issue you approve ──▶ the factory builds it ──▶ a draft pull request on GitHub
```

| Step | Who | What |
|---|---|---|
| 1 | You | `/factory:new <your idea>`: talk it through, approve the issue |
| 2 | Your Mac | `/factory:run 12` builds it now. Or `/factory:loop start` once, and it builds whatever is ready |
| 3 | You | Review the draft pull request on GitHub, and merge it |

Keep in mind: it builds only while the Mac is on. The factory keeps it awake during a run, and the loop needs its
session or terminal to stay open. Set it up with the [Quick start](#quick-start).

### 2. You talk here, it builds on another computer

You discuss ideas and decide on your Mac. Another computer that stays on does the building, also while your Mac is closed.

```text
your Mac, or GitHub on your phone          GitHub                     the computer that builds
  ideas, answers, approvals,      ──▶   issues, labels,       ◀──▶   picks what is ready, builds it,
  reviews                               pull requests                opens draft pull requests
```

GitHub is the only link between the two: the issue carries the whole spec and plan, so nothing is copied from one
computer to the other.

| | Your Mac: where you decide | The other computer: where it builds |
|---|---|---|
| **What it is** | Your laptop. It may sleep | A Mac mini, a Linux server, a virtual machine at a cloud provider, or a Docker container on one of them |
| **Set up once** | The [Quick start](#quick-start) | [A machine that builds](docs/linux-docker.md), then `factory loop start` in each repository |
| **What you do there** | `/factory:new` for new work, `/factory:desk` for everything that needs you | Nothing from day to day |

From day to day:

1. **`/factory:new <your idea>`** on your Mac. Talk it through and approve the issue. The other computer sees it within
   seconds, and starts when it is free.
2. **`/factory:desk`** on your Mac tells you the news and shows what needs you: a question, the cause of a bug, a
   pull request. You answer in your own words, and it writes them on the right issue. Away from your Mac, comment on the
   issue on GitHub and put the label `factory:ready-to-implement` back.
3. **Review the draft pull request** on GitHub, and merge it.

Turn the loop on only where it should build. On your Mac, `/factory:new` and `/factory:desk` build nothing.

The computer that builds is one that you run. A session in Claude's own cloud (Claude Code on the web) is not tested as
one: the loop needs a place that stays on, with its own `gh` sign-in and a Claude token. A cloud virtual machine with
the [container](docs/linux-docker.md#in-a-container) is the way to build "in the cloud" today. More:
[several machines](docs/running.md#several-machines).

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

## What it can do

Everything here is off, or changes nothing, until you use it or turn it on, except where the table says so.
`/factory:init` offers most of it while it sets a project up. "The hub" is `config.conf` in
`~/.factory-hub/repos/<owner__repo>/`, which only you can change.

### Four kinds of work

You start all of them with `/factory:new` and a sentence. It says which kind it understood, so you can correct it.

| Kind | You say | What happens |
|---|---|---|
| **Feature** | "add export to CSV" | You plan it together and approve the issue. The factory builds it and opens a draft pull request |
| **Bug** | "checkout fails with an empty cart" | It first writes a test that shows the bug and finds the cause. You approve the cause, then it fixes it |
| **[Goal](docs/running.md#goals)** | "make loading 10 times faster without users noticing" | You approve how the number is measured, the target, what must not get worse and what it may cost. It tries one change after the other and measures each itself. What helps stays, and one pull request shows every attempt |
| **[Project](docs/running.md#projects-from-an-idea-to-milestones)** | "an app where neighbors lend each other tools" | You approve a document with the product, the architecture and milestones, then the issues of one milestone at a time. The first milestone is a skeleton that already runs |

### Let it work by itself

| Feature | What it does | How to use it |
|---|---|---|
| **[The loop](docs/running.md#the-loop-working-by-itself)** | Checks GitHub every few minutes and builds what you marked ready | `/factory:loop start` |
| **[The desk](docs/running.md#the-desk-every-repository-in-one-conversation)** | One conversation for all your repositories: what is new, what needs you first, and your answers put on the right issue | `/factory:desk` |
| **[Routines](docs/running.md#routines-looking-for-work)** | Look for work on a schedule: failing checks, vulnerable or old dependencies, dead code, missing tests, slow CI, production errors and more, 17 in all. They only propose issues; you approve each one, unless you let a routine start its own bugs (`--auto`) | `/factory:routines`: see a preview, then turn one on. The loop runs it |
| **[The steward](docs/running.md#the-steward-a-pull-request-stays-ready)** | Keeps an open pull request of the factory ready: resolves conflicts with the base and repairs checks that fail because of the change. It never merges and never pushes by force | `STEWARD=true` in the hub |
| **[What was too hard](docs/running.md#what-was-too-hard)** | Remembers what it gave up on, and suggests it again when you use another model. Always on | `factory status --too-hard` |

### Check the work harder

| Feature | What it does | How to use it |
|---|---|---|
| **[The tester](docs/configuration.md#the-tester)** | A fresh Claude session uses your running app like a person and tries every acceptance criterion | Commit the skill `.claude/skills/verify/SKILL.md`, which says how to use your app; `/factory:init` drafts it |
| **[Principles documents](docs/configuration.md#principles-documents)** | Your product, design and security rules, read by the agents they matter to | Commit `docs/PRODUCT.md`, `docs/DESIGN.md` or `docs/THREAT_MODEL.md`; `/factory:init principles` drafts them |
| **[Independent reviewers](docs/configuration.md#independent-reviewers)** | Another model, such as Codex, or a second Claude reads each change | `REVIEWERS="codex"` in the hub |
| **[Pictures](docs/configuration.md#pictures)** | A diagram when a change alters a flow, and a chart for a goal. These two are on. Screenshots of the tester stay on your machine | `PR_PICTURES=true` in the hub shows the screenshots in pull requests of a private repository |
| **[Explain a pull request](docs/running.md#a-page-that-explains-a-pull-request)** | One page about a pull request, only on your machine | "explain PR 57" |

### Run it on another machine

| Feature | What it does | How to use it |
|---|---|---|
| **[A machine that builds](docs/linux-docker.md)** | The factory on a Mac mini, a Linux server or in a Docker container, while you decide from your own Mac ([the second way](#2-you-talk-here-it-builds-on-another-computer)). It tells you when it stops working | [Set it up](docs/linux-docker.md) |
| **[A container for each run](docs/linux-docker.md#each-run-in-a-container)** | Agents and your project's code work in a fresh container without your GitHub token and with a limited network | `RUN_IN=container` in the hub, with Docker and a Claude token (`claude setup-token`) |
| **[Auto mode](docs/security.md#auto-mode)** | Agents that write code are stopped less often by permissions. The verifier and the tester stay strict | `IMPLEMENT_PERMISSION_MODE=auto` in the hub; only in a container or a virtual machine |
| **[Continue elsewhere](docs/running.md#continuing-on-another-machine)** | Work that stopped on one machine goes on at another | `SAVED_WORK=remote` in the hub of each machine |
| **[An account for the factory](docs/running.md#a-github-account-for-the-factory)** | It writes on GitHub as its own user, whose word never counts as your approval | `FACTORY_ACCOUNT` in the hub |
| **[Answers by the agent](docs/running.md#answers-by-the-agent)** | Your session answers a question by itself when the answer is already written in an approved document, and quotes it. Everything else still comes to you | `AGENT_ANSWERS=sourced` in the hub |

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
