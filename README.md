# factory-kit

[![release](https://img.shields.io/github/v/release/tuanquanghpvn/factory-kit?label=release)](https://github.com/tuanquanghpvn/factory-kit/releases)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**You describe a feature or a bug. Claude builds it on your own machine, scripts and a second
Claude check it, and you get a draft pull request to review.** It never merges: you do.

**[Open the guide](https://tuanquanghpvn.github.io/factory-kit/guide.html)**: the same ideas with pictures, a glossary and more questions answered. Start
there if this is new to you.

Most headings on this page are the question they answer:

- [What is factory-kit?](#what-is-factory-kit) · [How it works](#how-it-works) · [What are the graph, the loop and the harness?](#what-are-the-graph-the-loop-and-the-harness)
- [Which way should I use it?](#which-way-should-i-use-it) · [Quick start](#quick-start)
- [What can it do?](#what-can-it-do) · [Which commands are there?](#which-commands-are-there) · [How do I make it fit my project?](#how-do-i-make-it-fit-my-project)
- [What will it never do?](#what-will-it-never-do) · [Common questions](#common-questions) · [Where do I read more?](#where-do-i-read-more)

## What is factory-kit?

factory-kit is a Claude Code plugin that turns a GitHub issue you approved into a draft pull request.
It has no server of its own: the queue is your GitHub issues, and every issue is built in a separate
copy of your code.

Your part is small and stays yours: you say what to build, you answer when it asks, and you review and
merge the result.

## How it works

1. **You describe the work** with `/factory:new` and approve the GitHub issue it writes.
2. **Claude writes the code**, in its own copy of your project.
3. **Scripts check it:** types, lint, tests, and whether the new tests really fail without the change,
   and whether they still pass together with the base branch as it is now.
4. **Fresh eyes read it:** [a tester](docs/configuration.md#the-tester) that uses the running app if your
   project says how, then always a verifier, a Claude session that did not write the change, and last
   [reviewers](docs/configuration.md#independent-reviewers) such as Codex if you turned them on.
5. **An AI reviews the draft pull request** when [the loop](docs/running.md#the-loop-working-by-itself) is on, and the factory fixes what it finds
   ([the AI review](docs/running.md#the-ai-review)).
6. **You review the draft pull request** and merge it, or ask for changes.

Whatever fails goes back to Claude, and then through steps 3 and 4 again. The checks, the verifier and the
reviewers can each send it back [a few times](docs/configuration.md#how-often-a-change-is-sent-back). Red checks
never reach a pull request; what the verifier or a reviewer still has against the change at the end stands at the
top of it. When Claude is stuck, or the spec itself is the problem, it asks you, and continues with your
answer. For a bug it first finds the cause and waits for your approval.

## What are the graph, the loop and the harness?

They are three ways to look at the workflow above, not three separate parts. Each one answers one
question about it.

| Idea | The question it answers | An example | Where you meet it |
|---|---|---|---|
| **Graph** | Where can the work go next? | A bug is not fixed before you approved its cause | The label on the issue, and `/factory:status 12` |
| **Loop** | What repeats, and when does it stop? | A test is red: Claude gets the output and tries again. The third time the checks fail, it asks you | The round that `/factory:status` shows, `/factory:loop`, `/factory:improve` |
| **Harness** | What does Claude get, and what may it do? | Claude works in a separate copy of your code, and cannot push or merge | `~/factory-worktrees/`, and the logs in `~/.factory-hub` |

### Graph: where the work can go next

- **What it is.** A graph is a map: steps, joined by arrows. The path of one issue is such a map, from
  your idea to your merge. Some arrows are closed by a **gate**, which only a script or you can open.
- **Why it exists.** So that no step is skipped. Nothing is built before you approve the task, no bug is
  fixed before you approve its cause, nothing reaches a pull request before the checks are green, and
  nothing is merged without you.
- **Where you meet it.** An issue has one state label at a time on GitHub, such as
  `factory:ready-to-implement`, `factory:in-progress`, `factory:needs-info` or `factory:human-review`
  ([all labels](docs/running.md#labels)). `/factory:status 12` says where issue 12 is, and why.

### Loop: what repeats, and when it stops

- **What it is.** A loop is work that repeats until someone who did not do it says it is good, or until
  a limit is reached. The kit has six, one inside the other:

  | Loop | What repeats | It stops when |
  |---|---|---|
  | **L0 Agent** | Claude reads, edits, runs, looks at the result | Claude commits, or has a question |
  | **L1 Verify** | Scripts check the commit: green or red | All is green, or the checks failed 3 times (`MAX_ROUNDS`) |
  | **L2 Review** | The tester, the verifier, the reviewers and you judge the change | Nothing that matters is open, or they sent it back 3 times each (`VERIFIER_ROUNDS`, `REVIEWER_ROUNDS`): then the pull request lists what is open |
  | **L3 Continue later** | Work that stopped goes on with your answer | You answer, or start over |
  | **L4 Start by itself** | `/factory:loop` looks for work that is ready | You stop it, or 8 decisions wait for you (`MAX_REVIEW`) |
  | **L5 Improve** | `/factory:improve` reads the history and proposes changes | You approve a change, or not |

- **Why it exists.** The first try is seldom right, and work that repeats without a limit costs without
  end. So every loop has a judge that is not the author, and a stop.
- **Where you meet it.** `/factory:status` shows the round (`8.2` is the checks, round 2). When the
  checks fail too often, the issue comes back to you with a question. `/factory:loop start` turns L4 on.

### Harness: what Claude gets, and what it may do

- **What it is.** The harness is everything around Claude that the model does not decide itself. It has
  four parts: the **task**, locked by a hash so that it cannot change after your approval; the
  **workplace**, a separate copy of the code for each issue (a git worktree); the **permissions** and a
  **guard**, which say what Claude may run and block what it may not touch; and the **record**: logs,
  the full transcript of each session, and the cost.
- **Why it exists.** Claude works with a shell on your machine, on instructions that come from GitHub
  issues. The limits must not depend on the model behaving well, and you must be able to see afterwards
  what it did.
- **Where you meet it.** An issue edited after approval is refused. The work is in
  `~/factory-worktrees/`, never in your own checkout. An agent that tries `git push` is denied.
  `factory batch log 12` and `factory history` show what happened.

The [guide](https://tuanquanghpvn.github.io/factory-kit/guide.html) draws all three.

## Which way should I use it?

Start with the first: everything on your Mac. You can add the second later, and nothing on your Mac has
to be set up again.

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

## What can it do?

It builds features and fixes bugs, and everything beyond that waits until you want it. Everything here is
off, or changes nothing, until you use it or turn it on, except where the table says so.

`/factory:init` offers most of it while it sets a project up. "The hub" is `config.conf` in
`~/.factory-hub/repos/<owner__repo>/`, which only you can change.

### Two kinds of work

You start both with `/factory:new` and a sentence. It says which kind it understood, so you can correct it.

| Kind | You say | What happens |
|---|---|---|
| **Feature** | "add export to CSV" | You plan it together and approve the issue. The factory builds it and opens a draft pull request |
| **Bug** | "checkout fails with an empty cart" | It first writes a test that shows the bug and finds the cause. You approve the cause, then it fixes it |

### Let it work by itself

| Feature | What it does | How to use it |
|---|---|---|
| **[The loop](docs/running.md#the-loop-working-by-itself)** | Checks GitHub every few minutes and builds what you marked ready | `/factory:loop start` |
| **[The desk](docs/running.md#the-desk-every-repository-in-one-conversation)** | One conversation for all your repositories: what is new, what needs you first, and your answers put on the right issue | `/factory:desk` |
| **[Routines](docs/running.md#routines-looking-for-work)** | Look for work on a schedule: failing checks, vulnerable or old dependencies, dead code, missing tests, slow CI, production errors and more, 17 in all. They only propose issues; you approve each one, unless you let a routine start what a second check finds clear (`--auto`) | `/factory:routines`: see a preview, then turn one on. The loop runs it |
| **[The steward](docs/running.md#the-steward-a-pull-request-stays-ready)** | Keeps an open pull request of the factory ready: resolves conflicts with the base and repairs checks that fail because of the change. It never merges and never pushes by force | `STEWARD=true` in the hub |
| **[What was too hard](docs/running.md#what-was-too-hard)** | Remembers what it gave up on, and suggests it again when you use another model. Always on | `factory status --too-hard` |

### Check the work harder

| Feature | What it does | How to use it |
|---|---|---|
| **[The tester](docs/configuration.md#the-tester)** | A fresh Claude session uses your running app like a person and tries every acceptance criterion | Commit the skill `.claude/skills/verify/SKILL.md`, which says how to use your app; `/factory:init` drafts it |
| **[Principles documents](docs/configuration.md#principles-documents)** | Your product, design and security rules, read by the agents they matter to | Commit `docs/PRODUCT.md`, `docs/DESIGN.md` or `docs/THREAT_MODEL.md`; `/factory:init principles` drafts them |
| **[Independent reviewers](docs/configuration.md#independent-reviewers)** | Another model, such as Codex, or a second Claude reads each change last, once the verifier has judged it | `REVIEWERS="codex"` in the hub |
| **[Pictures](docs/configuration.md#pictures)** | A diagram when a change alters a flow. It is on. Screenshots of the tester stay on your machine | `PR_PICTURES=true` in the hub shows the screenshots in pull requests of a private repository |
| **[Explain a pull request](docs/running.md#a-page-that-explains-a-pull-request)** | One page about a pull request, only on your machine | "explain PR 57" |
| **[QA on DEV](docs/running.md#qa-on-dev-factoryqa)** | Merged pull requests are tested on your DEV system before a release | `/factory:qa`, which sets itself up with you the first time |

### Run it on another machine

| Feature | What it does | How to use it |
|---|---|---|
| **[A machine that builds](docs/linux-docker.md)** | The factory on a Mac mini, a Linux server or in a Docker container, while you decide from your own Mac ([the second way](#2-you-talk-here-it-builds-on-another-computer)). It tells you when it stops working | [Set it up](docs/linux-docker.md) |
| **[A container for each run](docs/linux-docker.md#each-run-in-a-container)** | Agents and your project's code work in a fresh container without your GitHub token and with a limited network | `RUN_IN=container` in the hub, with Docker and a Claude token (`claude setup-token`) |
| **[Auto mode](docs/security.md#auto-mode)** | Agents that write code are stopped less often by permissions. The verifier and the tester stay strict | `IMPLEMENT_PERMISSION_MODE=auto` in the hub; only in a container or a virtual machine |
| **[Continue elsewhere](docs/running.md#continuing-on-another-machine)** | Work that stopped on one machine goes on at another | `SAVED_WORK=remote` in the hub of each machine |
| **[An account for the factory](docs/running.md#a-github-account-for-the-factory)** | It writes on GitHub as its own user, whose word never counts as your approval | `FACTORY_ACCOUNT` in the hub |
| **[Answers by the agent](docs/running.md#answers-by-the-agent)** | Your session answers a question by itself when the answer is already written in an approved document, and quotes it. Everything else still comes to you | `AGENT_ANSWERS=sourced` in the hub |

## Which commands are there?

There are eleven, and three are enough to begin: `/factory:new`, `/factory:run` and `/factory:status`.
You type them in Claude Code.

| Command | What it is for |
|---|---|
| **`/factory:new <sentence>`** | Start work: plan a feature or describe a bug, and end with an issue you approve. |
| **`/factory:run <N...>`** | Build these issues now, or address your comments on a pull request |
| **`/factory:loop start\|stop`** | Let it work by itself: the open session checks GitHub every few minutes, builds what is ready, and tells you what starts, what is ready and what needs you |
| **`/factory:loop monitor`** | Get the same news in another session, with what you missed |
| **`/factory:status [N]`** | See what needs you and what runs, or where one issue is and why |
| **`/factory:desk`** | One conversation for every repository: the news, what needs you first, and your answers, approvals and requests for changes on the right issue, also when it is built on another machine |
| **`/factory:code-review <PR>`** | Review any pull request with you: Claude and, if you turn it on, Codex read it, and you choose which findings are posted as comments |
| **`/factory:explain <PR>`** | Get one pull request explained on a page that stays on this machine, with pictures where they help |
| **`/factory:qa`** | After you merged and deployed to DEV: test there what nobody tested, record the results, get bug issues for what fails, and learn what is ready for production |
| **`/factory:routines`** | Let it look for work on a schedule (failing checks, dead code, old documentation) and propose it as issues that wait for you. Off until you turn one on |
| **`/factory:init`** | Set a project up on this machine. Safe to run again |
| **`/factory:improve`** | Look at the numbers (merged, handed back, cost) and what to change |

You can also just talk: "address the comments on 57", "explain PR 57", "how is it going?", "why was 12 handed
back?". The same commands work in a terminal, as `factory <command>`.

## How do I make it fit my project?

You change settings in two places. What describes the project is in the repository and shared with your
team; what describes trust, cost and your machine is in the hub, which only you can change.

| To change | Where |
|---|---|
| The checks (types, lint, tests, build), size limits, protected files | `.factory/config.conf` in your repository, shared with your team |
| What the product is, your design rules, your threat model | [Principles documents](docs/configuration.md#principles-documents) in your repository; `/factory:init principles` drafts them with you |
| Reviewers, models, budgets, who may queue work | `config.conf` in `~/.factory-hub/repos/<owner__repo>/`, only on your machine |
| Whether an AI reviews each draft before you do | `AI_REVIEW` in the hub's config ([the AI review](docs/running.md#the-ai-review)) |
| Whether open pull requests are kept ready (conflicts, failed checks) | `STEWARD=true` in the hub's config ([the steward](docs/running.md#the-steward-a-pull-request-stays-ready)) |
| What it looks for by itself, and when | `.factory/routines/` in your repository ([routines](docs/running.md#routines-looking-for-work)) |
| What the agents are told, what issues look like | `prompts/` and `templates/` in that same folder of the hub |

For example, to have Codex review every change in one project (your code then goes to OpenAI):

```bash
REVIEWERS="codex"
```

All settings: [Configuration](docs/configuration.md).

## What will it never do?

It never merges, and it never builds something you did not approve, unless you
[let a routine start clear work](docs/running.md#without-asking---auto). The list:

- **Merge, approve a pull request, or push to your main branch.**
- **Run an issue from a stranger:** only issues by people you list are built.
- **Build something else than you approved:** the runner refuses a spec, plan or bug report
  that was edited after your approval.
- **Change protected files** (migrations, CI, `.env*`, `.claude/`, your principles documents): it hands such work back.
- **Pile up work:** it starts nothing new while 8 decisions wait for you (`MAX_REVIEW`).
- **Let a file in a repository send your code to another company:** only you can turn a
  reviewer on.

Secrets are scrubbed from what it posts to GitHub, and you can
[limit what it spends](docs/running.md#budgets-and-claude-usage-limits). How this works, and
its limits: [Security](docs/security.md).

## Common questions

The [guide](https://tuanquanghpvn.github.io/factory-kit/guide.html#faq) answers more of them.

### What do I need before I start?

macOS or Linux, `git`, Node 22.18 or later, `gh` signed in and Claude Code signed in. Your project needs
checks that pass on its main branch, and a repository on GitHub. Then follow the [Quick start](#quick-start).

### Does it work with my language?

It detects Node, Go, Rust and Python, and fills in their usual commands for types, lint and tests.
These are starting points: set the commands your CI really runs in `.factory/config.conf`
([languages](docs/configuration.md#languages)).

### How do I know when it needs me?

`/factory:status` lists what needs you and what runs; `/factory:desk` does it for every repository in
one conversation. On macOS a notification appears, and you can get the same on a phone
([notifications](docs/running.md#notifications)).

### An issue came back with a question. What do I do?

Answer it, and the same work continues: same branch, same code, nothing is lost. Answer in the Claude
session that shows the question, with `factory batch answer 12 "your answer"` in a terminal, or with a
comment on the issue and then the label `factory:ready-to-implement` put back
([answering](docs/running.md#when-an-issue-needs-you-answering)). A question about the spec that comes up on an open
pull request stands at its top: answer it [there](docs/running.md#when-the-spec-is-the-cause).

### What does "Still open" in a pull request mean?

The verifier or a reviewer found something that Claude did not settle within its limits, or the spec leaves
a question that only you can decide. Look at it before you merge, or comment and let the factory go on
([what is still open](docs/running.md#what-is-still-open-in-a-pull-request)).

### The pull request is not what I wanted. What now?

Comment on the pull request, then say "address the comments on 57" in Claude Code, or put the label
`factory:changes-requested` on the issue. The factory fixes each comment or declines it with a reason,
and pushes to the same branch
([asking for changes](docs/running.md#asking-for-changes-on-a-pull-request)).

### Can I change an issue after I approved it?

No. A hash pins the approved text, and an issue edited afterwards is refused. Change the plan and create
the issue again with `/factory:new`.

### Can I close Claude Code or my laptop while it works?

You can close the session: a run started with `/factory:run` works in the background. The machine must
stay on, and the loop needs its session or terminal to stay open. To build while your laptop is closed,
use [another computer](#2-you-talk-here-it-builds-on-another-computer).

### What can Claude do on my machine?

It can edit files in its own copy of the code, commit, and run the package manager, the tests and git
commands that only read. It cannot push, merge, use `gh`, `curl` or `sudo`, or change protected files.
This list is not a sandbox: for a real border, use
[a container for each run](docs/linux-docker.md#each-run-in-a-container). More: [Security](docs/security.md).

### Where does my code go?

To GitHub: the issue, comments, the branch and the draft pull request. Logs and transcripts stay on your
machine. Code goes to OpenAI only if you turn Codex on as a reviewer yourself
([what leaves your machine](docs/security.md#what-leaves-your-machine)).

### What does it cost?

It uses your own Claude Code sign-in, so it takes from your Claude plan; a bug needs at least three
Claude sessions. With the loop on, [the AI review](docs/running.md#the-ai-review) adds a session for each round and a full run
for each round of fixes; `AI_REVIEW=false` turns it off. Two limits are off until you set them: `MAX_COST_PER_RUN` and `MAX_COST_PER_DAY`
([budgets](docs/running.md#budgets-and-claude-usage-limits)).

### Can someone else make it build something?

Only people in `ALLOWED_AUTHORS`, which is your own `gh` account by default. The author and the last
editor of an issue must both be listed, and only their answers and approvals count
([who can make the factory work](docs/security.md#who-can-make-the-factory-work)).

### Something does not start. Where do I look?

`/factory:status` first, and `factory loop status` for the loop: both say why. Then
[Troubleshooting](docs/troubleshooting.md), which lists each message with what to do.

## Where do I read more?

Start with the guide for the ideas, then use these pages to look things up.

| Page | When you need it |
|---|---|
| [The guide](https://tuanquanghpvn.github.io/factory-kit/guide.html) | The graph, the loops and the harness with pictures, a glossary, and more common questions |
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
