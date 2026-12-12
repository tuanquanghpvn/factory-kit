# factory-template

[![test](https://github.com/tuanquanghpvn/factory-template/actions/workflows/test.yml/badge.svg)](https://github.com/tuanquanghpvn/factory-template/actions/workflows/test.yml)

A software factory that runs entirely on your Mac. You make the judgment calls; the
machine does the execution, checks its own work, and hands you a draft PR.

- **Features:** you brainstorm, approve the design and approve the plan
  ([superpowers](https://github.com/obra/superpowers)). The factory implements, checks,
  verifies and opens a draft PR.
- **Bugs:** you say what correct behavior is. The factory reproduces the bug, finds the
  root cause and **stops for your approval**. Only then does it fix, check, verify and open
  a draft PR.
- **Merging is always yours.** The factory never merges.

No server, no cloud, no orchestrator: the queue is GitHub Issues and labels, the workspace
is `git worktree`, the agents are `claude -p`. Inspired by
[addyosmani/factory](https://github.com/addyosmani/factory).

```mermaid
flowchart LR
    subgraph YOU["You, in Claude Code"]
        NEW["/factory-new<br/>approved spec + plan,<br/>or a bug report"]
    end
    subgraph GH["GitHub"]
        ISS["Issue<br/>ready-to-implement"]
        RC["Root cause comment<br/>fix-review"]
        PR["Draft PR<br/>with evidence"]
    end
    subgraph MAC["Your Mac, /factory-run"]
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

Requirements: macOS, `git`, `gh` (signed in), `jq`, `node`, Claude Code (signed in) and the
superpowers plugin.

```bash
cd /path/to/your-repo
git clone https://github.com/tuanquanghpvn/factory-template.git .factory
.factory/install.sh
```

Everything lives in `.factory/`: the kit itself, plus `.factory/local/` for this machine's
config, logs and worktrees. Nothing is written to your repository's `.git/`, and the
installer asks how `.factory/` should be ignored. Then make the gates green on your main
branch: `.factory/gates.sh full`.

Step by step, including gate setup and multiple machines:
[docs/getting-started.md](docs/getting-started.md).

## Two commands

| Command | Use it when | What it does |
|---|---|---|
| **`/factory-new`** | You have new work: right after `brainstorming` + `writing-plans`, or with a bug (description, issue link, Sentry, logs) | Detects feature or bug, drafts the GitHub issue with you, creates it after your approval |
| **`/factory-run`** | You want the factory to work, or to know what it is doing | Shows what needs you, agrees with you on what to run, runs it in the background, reports progress and results |

```text
/factory-run              what needs me, and what should run next
/factory-run 12 14        run these issues
/factory-run 12           ... including an issue whose PR you asked changes on
/factory-run all          run every ready issue, one at a time
/factory-run status       progress of what is running
/factory-run stop         finish the current issue, start nothing new
/factory-run stats        dashboard: what runs, what waits for you, results, cost, what next
/factory-run review       what to improve in this repository's setup
/factory-run setup        give the agents read-only access to Sentry, logs, ...
```

You can also talk normally once it is running: "how is it going?", "stop after this one".

## A typical day

**Feature.**
1. `superpowers:brainstorming` → approve the design → `superpowers:writing-plans` →
   approve the plan.
2. `/factory-new` in the same session. Approve the issue it drafts.
3. `/factory-run` (any machine with the factory installed).
4. Review the draft PR `feat: …`. Happy: merge it. Not yet: you and other reviewers
   comment on it, then tell `/factory-run` "address the comments on 57" (the PR number is
   fine). The factory works through every comment and answers each on the PR.

**Bug, root cause unknown.**
1. `/factory-new` with what you know. Confirm the **expected behavior**.
2. `/factory-run`: the factory writes a failing regression test, finds the root cause and
   posts it on the issue (`factory:fix-review`).
3. Read it, even on your phone. Comment to steer the fix, then put the
   `factory:ready-to-implement` label back to approve.
4. `/factory-run` again: it fixes the bug with the regression test locked.
5. Review the draft PR `fix: …` and merge it.

## Guarantees

- **Never merges.** Agents work in an allowlist: no `git push`, no `gh`, no `curl` or web
  tools. Only the runner pushes the branch and opens the draft PR.
- **Only your issues run:** issues written or edited by anyone outside `ALLOWED_AUTHORS`
  are refused before anything is written.
- **What you approved is what runs:** the spec and plan are pinned by a SHA-256 hash.
- **No unattended pile-up:** when the PRs and root causes waiting for you reach
  `MAX_REVIEW` (3), the factory stops starting work.
- **Protected paths** (auth, migrations, CI, `.env*`, the factory itself) are never
  changed; such work is handed back to you.
- **Secrets are scrubbed** from everything posted to GitHub, and production access is
  read-only and opt-in.

Details and limits: [docs/security.md](docs/security.md).

## Documentation

| Read | To learn |
|---|---|
| [Getting started](docs/getting-started.md) | Install on an existing repository, make gates green, first run, update, several machines |
| [How it works](docs/how-it-works.md) | Issue labels, the feature flow, the two-phase bug flow, the checks and the verifier |
| [Running the factory](docs/running.md) | `/factory-run` and `factory-batch`: background runs, parallel runs, progress, stopping |
| [Configuration](docs/configuration.md) | Every setting, what stays local, per-repository prompt overrides, team setup |
| [Read-only tools](docs/read-only-tools.md) | Letting agents read Sentry, logs and metrics while debugging |
| [History and improvement](docs/history-and-improvement.md) | Run logs, statistics, reviews, and improving the kit across repositories |
| [Security](docs/security.md) | The layers of protection and their limits |
| [Troubleshooting](docs/troubleshooting.md) | Issues handed back, denied tools, Claude Code not starting |
| [Development](docs/development.md) | Kit layout, the skills, the test suite |
