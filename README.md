# factory-kit

[![test](https://github.com/tuanquanghpvn/factory-kit/actions/workflows/test.yml/badge.svg)](https://github.com/tuanquanghpvn/factory-kit/actions/workflows/test.yml)
[![release](https://img.shields.io/github/v/release/tuanquanghpvn/factory-kit?label=release)](https://github.com/tuanquanghpvn/factory-kit/releases)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**You describe a feature or a bug. Claude builds it on your own machine, scripts and a second
Claude check it, and you get a draft pull request to review.**

factory-kit is a Claude Code plugin. It has no server of its own: the queue is your GitHub
issues, and every issue is built in a separate copy of your code.

## The guide

**[Open the visual guide](https://tuanquanghpvn.github.io/factory-kit/)**: the whole idea on one
page, from the first sentence to the merge. It starts from zero. The three diagrams below are its
heart.

## How it works

You approve the task, Claude builds it, scripts and fresh eyes check it, and you decide. Yellow is
you, blue is an AI, gray is a script. The **bold line** in a box says which idea it belongs to, and
a box with pointed sides is a decision.

### Graph: the path of one issue

Where can the work go next? It stops at every yellow box until you decide.

```mermaid
flowchart TD
    NEW["<b>GRAPH · gate</b><br/>You approve the task<br/>/factory:new"]:::you --> ISS["<b>HARNESS · task</b><br/>GitHub issue, locked by a hash"]:::sc
    ISS --> TRG["<b>L4 · trigger</b><br/>The loop looks every 5 minutes,<br/>or you type /factory:run"]:::sc
    TRG --> DEP{{"<b>GRAPH · condition</b><br/>Do the issues it depends<br/>on have a pull request?"}}:::sc
    DEP -->|"no: look again later"| TRG
    DEP -->|yes| WT["<b>HARNESS · workplace</b><br/>Own copy of the code,<br/>your checks are green on it"]:::sc
    WT -->|bug| INV["<b>L0 + L1 · investigate</b><br/>Claude finds the cause, scripts<br/>check that its test fails"]:::ai
    INV --> APP{{"<b>GRAPH · gate</b><br/>You approve<br/>the cause?"}}:::you
    APP -->|yes| BUILD
    WT -->|feature| BUILD["<b>L0 + L1 + L2 · build</b><br/>Write, check, review:<br/>see the Loop diagram"]:::ai
    BUILD -->|accepted| PR["<b>GRAPH · result</b><br/>Draft pull request"]:::sc
    PR --> HR{{"<b>L2 · review</b><br/>You review it"}}:::you
    HR -->|"changes, please"| BUILD
    HR -->|good| MERGE["<b>GRAPH · gate</b><br/>You merge"]:::you
    INV -->|stuck| PARK["<b>L3 · session</b><br/>Comes back to you with a<br/>question, the work is saved"]:::you
    BUILD -->|stuck| PARK
    PARK -->|"you answer: the same work continues"| TRG
    MERGE -.->|"history of runs"| IMPV["<b>L5 · improvement</b><br/>/factory:improve proposes,<br/>you approve"]:::you
    classDef you fill:#fde68a,stroke:#b45309,color:#111
    classDef ai fill:#bfdbfe,stroke:#1d4ed8,color:#111
    classDef sc fill:#e5e7eb,stroke:#4b5563,color:#111
    classDef opt fill:#bfdbfe,stroke:#1d4ed8,color:#111,stroke-dasharray:5 4
```

### Loop: what repeats, and when it stops

| Loop | What turns |
|---|---|
| **L0 · agent** | Claude reads, edits, runs, looks at the result, again |
| **L1 · verify** | Scripts judge the code: green or red |
| **L2 · review** | Reviewers, the verifier and you judge the change |
| **L3 · session** | Work that stopped goes on with your answer |
| **L4 · trigger** | Every few minutes, look for work that is ready: `/factory:loop` |
| **L5 · improvement** | The history of runs shows what to change: `/factory:improve` |

L1 and L2 are what happens inside the "build" box above:

```mermaid
flowchart TD
    IMP["<b>L0 · agent loop</b><br/>Claude writes code and commits it"]:::ai --> C1
    subgraph S1["L1 · VERIFY LOOP"]
        C1{{"<b>L1</b><br/>Committed? Protected files,<br/>size and old tests respected?"}}:::sc -->|yes| G{{"<b>L1</b><br/>Gates: types, lint, tests.<br/>Then the contract's commands"}}:::sc
        G -->|green| PT{{"<b>L1</b><br/>Test proof: do the new tests<br/>fail without the change?"}}:::sc
    end
    subgraph S2["L2 · REVIEW LOOP"]
        RV{{"<b>L2 · reviewers, optional</b><br/>Codex, Claude or your script:<br/>something new that matters?"}}:::opt -->|yes| EV["<b>L2</b><br/>Claude weighs each finding:<br/>fix it, or decline with a reason"]:::ai
        RV -->|"no, off, or all passes used"| VER{{"<b>L2 · verifier</b><br/>A fresh Claude session:<br/>accepted?"}}:::ai
    end
    PT -->|yes| RV
    EV -->|"checked and read again"| C1
    VER -->|yes| OUT(["<b>Draft pull request</b>"]):::sc
    C1 -->|no| FB["<b>L1 + L2 · feedback</b><br/>Collects exactly what was wrong"]:::sc
    G -->|red| FB
    PT -->|no| FB
    VER -->|no| FB
    FB --> RND{{"<b>L1 + L2 · stop condition</b><br/>Rounds left? At most 3"}}:::sc
    RND -->|yes| IMP
    RND -->|no| PARK(["<b>L3</b> · Back to you with a question"]):::you
    C1 -->|"protected file, or too large"| PARK
    classDef you fill:#fde68a,stroke:#b45309,color:#111
    classDef ai fill:#bfdbfe,stroke:#1d4ed8,color:#111
    classDef sc fill:#e5e7eb,stroke:#4b5563,color:#111
    classDef opt fill:#bfdbfe,stroke:#1d4ed8,color:#111,stroke-dasharray:5 4
```

The reviewers are optional and off by default: let Codex, another Claude or your own script
[read every change](docs/configuration.md#independent-reviewers). The verifier is always on.

### Harness: what surrounds every Claude session

```mermaid
flowchart TD
    subgraph H["HARNESS: around every Claude session"]
        IN["<b>Input</b><br/>The approved task, and what<br/>was wrong in the last round"]:::sc --> A(["<b>L0 · Claude</b><br/>read, edit, run, look, again"]):::ai
        W["<b>Workplace</b><br/>Its own copy<br/>of the code"]:::sc --> A
        P["<b>Permissions</b><br/>A list of allowed<br/>commands"]:::sc --> A
        GD["<b>Guard</b><br/>Blocks protected files<br/>and locked tests"]:::sc --> A
        A --> T["<b>Camera</b><br/>Logs, transcript, cost"]:::sc
    end
    A --> CM["<b>Output</b><br/>A commit"]:::sc
    CM --> J{{"<b>L1, L2 · judges</b><br/>Outside the session:<br/>Claude never judges itself"}}:::sc
    classDef you fill:#fde68a,stroke:#b45309,color:#111
    classDef ai fill:#bfdbfe,stroke:#1d4ed8,color:#111
    classDef sc fill:#e5e7eb,stroke:#4b5563,color:#111
    classDef opt fill:#bfdbfe,stroke:#1d4ed8,color:#111,stroke-dasharray:5 4
```

## Quick start

You need macOS or Linux, `git`, `jq`, `node`, `perl`, `gh` (signed in) and Claude Code (signed
in).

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

## Look things up

| Page | When you need it |
|---|---|
| [Configuration](docs/configuration.md) | Every setting, reviewers, read-only access to Sentry or logs, where data lives |
| [Running](docs/running.md) | Labels, answering questions, the loop, stacked pull requests, budgets, stopping |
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
