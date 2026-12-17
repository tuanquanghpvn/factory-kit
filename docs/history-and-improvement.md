# History and improvement

Every run leaves enough data to answer two questions: **where did this run go wrong**
(debugging), and **what should the factory change after a while** (improvement). Every
repository's data lives in the **hub**, `~/.factory-hub/repos/<owner__repo>/`, so one place
holds the history of every project on the machine, and the kit itself can improve from
patterns across them. Nothing goes to GitHub.

## Contents

- [The dashboard: `factory-stats`](#the-dashboard-factory-stats)
- [The improvement loop](#the-improvement-loop)
- [What each run records](#what-each-run-records)
- [`factory-history`](#factory-history)
- [Retention](#retention)
- [Improving a repository: `/factory:improve`](#improving-a-repository-factoryimprove)
- [The hub: improving the kit across repositories](#the-hub-improving-the-kit-across-repositories)

## The dashboard: `factory-stats`

One screen with what matters, like Claude Code's `/usage`. In Claude Code:
`/factory:improve` (ask for a period: "this week", "30 days"), before it proposes anything.
In a terminal: `factory stats`.

```text
Factory · you/app · last 30 days (since 2026-11-12)

Now
  Running                   #12 Add mul · 8.1 deterministic checks (3m)
  Waiting for you           ██░░░░░░░░  3 / 8  (draft PRs: #9 #11 · root causes: - · questions: #14)
  Ready 4 · review changes 1 · handed back 1

Delivered                                               vs previous 30 days
  Runs                      18 (12 issue(s))
  Draft PRs opened          9                           ▲ +3
  PRs updated after review  2                           ▲ +2
  Root causes posted        3                           = same
  Handed back               4 (22%)                     ▼ -13 pts
  Accepted in round 1       67%                         ▲ +12 pts
  Rounds, time per run      1.4 rounds · 14 min

On GitHub (synced within the hour)
  Merged                    7 of 8 closed (88%)         ▲ +8 pts
  Hours to merge            5.2
  You added commits         2 PR(s) · reverted 0
  Revised after your review 2 PR(s)
  Root causes               3 approved · 0 rejected · 1 pending

Usage (Claude Code estimate)
  Cost                      $12.40 · $1.77 per merged PR
  Claude sessions           61 · 1240 turns

Top problems
  Handed back               check:diff_too_large ×2 · rounds_exhausted ×1
  Check failures            not_proven ×5 · gates_red ×3
  Denied tools              Bash(make build) ×4

Next
  • Review the draft PRs of #9 #11: merge, or comment and add factory:changes-requested
  • 18 runs since the review of 2026-10-02: /factory:improve
```

- **Now** comes from GitHub labels and the runs on this machine (`--no-live` skips it).
  Numbers are issue numbers.
- **Delivered** counts the runs in the period, compared with the period before. "Handed
  back" is the share of runs that did work and were handed back.
- **On GitHub** comes from `history/outcomes.jsonl`, refreshed after every run.
- **Usage** adds up Claude Code's own cost estimate per call. It is API-equivalent: on a
  subscription it shows relative cost, not a bill.
- **Next** lists what needs you, and suggests `/factory:improve` after
  `REVIEW_REMINDER_RUNS` (10) runs since the last decision in `decisions.md`.

Options: `--days 7`, `--since 2026-11-01`, `--all`, `--json`.

## The improvement loop

```mermaid
flowchart LR
    RUN["factory-run"] --> DIR["runs/RUN_ID/<br/>prompts, transcripts .gz,<br/>checks, gates, verifier"]
    RUN --> RJ["runs/RUN_ID/run.json<br/>outcome, reason, every round,<br/>cost, denied tools"]
    RJ -->|"one line at the end"| IDX["history/runs.jsonl"]
    GH["GitHub: PR merged or closed,<br/>reviews, commits you added,<br/>reverts, root cause approved or not"] -->|"factory-history sync"| OUT["history/outcomes.jsonl"]
    IDX --> STATS["factory-history stats"]
    OUT --> STATS
    STATS --> REV["/factory:improve<br/>finds repeated patterns,<br/>proposes with evidence"]
    DIR -.->|"transcripts of failed runs"| REV
    REV -->|"you approve"| APPLY["changes in the data folder:<br/>config, prompts, settings, tools"]
    APPLY --> DEC["decisions.md<br/>what changed, why, what to expect"]
    DEC -.->|"the next review checks<br/>whether it worked"| REV
```

On the left, data the runner records while it works. In the middle, data that exists only
after you decided on GitHub: was the PR merged, how much did you have to fix, was it
reverted; `sync` fetches it. On the right, the improvement loop: Claude reads both,
proposes, and **only you** decide what to apply. The factory never loosens its own
constraints.

## What each run records

| File | Contents | Used for |
|---|---|---|
| `run.json` | Kit version (commit, `-dirty` if you edited the kit), the superpowers version and copy it used, the overrides in use, key settings, issue, kind, phases, **outcome and reason category**, every round (check failures by category, gates, prove-test, repro, diff, verifier verdict), every Claude call (role, session, model, cost, turns, denied tools), PR, head commit, timing. With [independent reviewers](how-it-works.md#independent-reviewers), `reviewers`: one entry per reviewer and pass (commit, reviewed or failed and why, seconds, findings by severity), and `findings`: each with its reviewer, severity, place, answer and reason. For a hand-back whose work was saved, the `question`; for a run that continues such work, `resumed`: the run it continues, why that one stopped, and how many answers there were. `back_to_human` is true when the run put the issue in `factory:needs-info` | Statistics, comparing kit versions |
| `*.stream.jsonl.gz` | The full transcript of each Claude session (`--output-format stream-json`): everything the agent said, every tool call and result | Seeing where an agent went wrong |
| `checks-N.md`, `gates-N.log`, `prove-N.log`, `verify-*` | Output of the deterministic checks and the verifier | Debugging one round |
| `findings.json`, `reviewers/N/` | Only with independent reviewers: every finding with its answers; for each pass the prompt, and each reviewer's result and output | Seeing what a reviewer said, or why it failed |
| `run.log` | The whole terminal log | Reading the run as it happened |

`outcome` and `reason_category` take fixed values, so they can be counted:

| `outcome` | Means | Example `reason_category` |
|---|---|---|
| `pr_opened` | Draft PR opened | |
| `pr_updated` | Your review addressed; the PR was updated and each comment answered | |
| `root_cause_posted` | Bug: root cause posted, waiting for approval | |
| `parked` | Claimed, then handed back to you | `check:protected_path`, `check:diff_too_large`, `check:test_diff_too_large`, `check:deleted_too_large`, `rounds_exhausted`, `agent_blocked`, `agent_blocked_architecture`, `investigation_not_reproduced`, `investigation_blocked`, `claude_call_failed`, `verifier_no_verdict`, `budget_exceeded`, `stopped_by_user`, `branch_moved`, `runner_crashed`, `usage_limit` (a bug) |
| `requeued` | A feature or a review change at a Claude usage limit: back in the queue, a feature with its work saved | `usage_limit` |
| `stopped` | You stopped it before the claim; the issue is still ready | `stopped_by_user` |
| `invalid_issue` | Invalid issue, handed back before any work | `missing_handoff`, `hash_mismatch`, `invalid_contract` |
| `waiting` | Waits for a task it depends on; nothing claimed, still ready | `dependency` |
| `refused` | Not run, nothing claimed | `untrusted_author`, `untrusted_editor`, `approval_missing`, `untrusted_requester`, `no_open_pr`, `no_review_comments`, `worktree_changed`, `public_repo_tools`. For [saved work that cannot continue](troubleshooting.md#run-it-again), the run says why on the issue: `no_answer`, `worktree_changed`, `setup_failed`, `approval_missing`, `branch_gone`, `content_changed` |
| `preflight_failed` | A check before the claim failed, nothing written | `claude_unavailable`, `preflight` (read-only tools), `reviewer_config` (a wrong [reviewer setting](configuration.md#settings)) |
| `claimed_elsewhere`, `queue_full`, `baseline_red`, `setup_failed` | Stopped before any work | |

Each round also records its check failures by category (`existing_test_changed`, `probe_committed`,
`not_proven`, `gates_red`, `contract_verification_failed`, `no_new_test`, `repro_passes_unfixed`, `review_items_unanswered`, `findings_unanswered`, ...), which shows which
checks cost the most rounds. A turn that only answers reviewers is not counted as a round. Dry runs and runs with nothing to do are not recorded.

## `factory-history`

```bash
factory history list --last 20   # one line per run: outcome, reason, rounds, cost
factory history show <run-id>    # run.json and the files of that run
factory history sync             # GitHub outcomes -> history/outcomes.jsonl
factory history hub              # every repository in the hub: runs, last run, checkout
factory history share DIR        # a copy to send: numbers only, or --with-text
factory history stats            # the report; --since 2026-11-01, --json, --hub
factory history prune            # clean up old run folders (the runner does it)
factory history prune --orphans  # data and worktrees nothing uses any more
```

With `AUTO_SYNC=true` (the default) the runner runs `sync` at the end of every run, so you
never need to. If that step fails (no network, `gh` signed out), the
run still succeeds, the log says why, and the next run catches up.

`sync` reads back the PRs the factory opened and the root causes it posted. A PR merged or
closed more than `SYNC_SETTLE_DAYS` ago (default 30) is kept as is, without asking GitHub
again, so syncing after every run stays fast. It records:

- **PRs:** merged or not, hours to merge, change requests, how many times the factory
  revised it after your review, how many commits you added after the factory's latest push
  (a sign of rework), any revert PR pointing at it, and the review text (secrets
  scrubbed).
- **Root causes:** approved (a fix run followed), rejected (issue closed or moved to
  `needs-info`), or still pending, with your comments made after it was posted.

**Is an [independent reviewer](how-it-works.md#independent-reviewers) worth it here?** `stats`
has a line for each: passes, how many failed, minutes, and findings fixed and declined. Many
declined findings and few fixed ones are a sign that it is not. The minutes are there for
every reviewer, the cost only for `claude` (with the run's other calls): the factory does not
know what Codex costs.

To read a transcript:

```bash
gzip -dc ~/.factory-hub/repos/<owner__repo>/runs/<run-id>/implementer-1.stream.jsonl.gz \
  | jq -c 'select(.type == "assistant") | .message.content[]'
```

Code reviews (`/factory:code-review`) are recorded next to the runs, in `reviews/<id>/`:
`review.json` (PR, commit, mode: `ran-gates` or `read-only`, the approved spec it was
checked against, verdict, findings by severity, whether and where it was posted, Claude
cost), the prompt, the transcript and the posted text. Their cost counts toward
`MAX_COST_PER_DAY`.

## Retention

Transcripts take most of the space. After `RUN_RETENTION_DAYS` (default 90) the runner
deletes everything in an old run folder **except `run.json`**. `history/runs.jsonl`,
`outcomes.jsonl` and `decisions.md` are small and kept forever. To keep transcripts longer,
raise `RUN_RETENTION_DAYS` in the repository's `config.conf`.

`factory history prune --orphans` lists what nothing uses any more: the data of a
repository whose registered checkout was deleted, folders under `WORKTREE_ROOT` that git
no longer knows, and old kits and exports left by the [migration](migrating.md). With
`--yes` it deletes the old exports; everything else it only lists, because a stray
worktree can hold uncommitted work.

## Improving a repository: `/factory:improve`

About once a month, or after 10 to 20 issues, open Claude Code in the repository and run
`/factory:improve`. Claude:

1. Runs `sync` and `stats`, reads `decisions.md`, and checks whether earlier changes worked
   (numbers before and after each decision).
2. Looks for repeated patterns, in order of how much of your time they cost: reverted PRs,
   PRs you had to rework, rejected root causes, issues handed back, expensive rounds,
   denied tools, cost.
3. Opens two or three example runs per pattern and reads their checks and transcripts to
   see where the agent went wrong.
4. Proposes each change with its evidence (run ids, counts), the expected effect and the
   number that should move. Changes can be settings, prompt or permission overrides in
   the repository's data folder, read-only tools, conventions worth writing in `CLAUDE.md`, or kinds of
   issues to stop sending to the factory. If the hub has other repositories, it compares
   this one with them: a problem every repository has belongs to the kit, and goes to
   `/factory:improve kit`.
5. Applies only what you approve and records it in `decisions.md`, together with the
   proposals you rejected, so they don't come back without new evidence.

It never edits the kit's own files and never applies a change by itself.

## The hub: improving the kit across repositories

A pattern seen in one repository is usually that repository's (slow tests, a missing
convention). A pattern that repeats across repositories on the same kit version is the
kit's: a prompt missing a step, a check that misfires, a default that fits nobody. The hub
collects every repository on the machine to tell the two apart.

```mermaid
flowchart LR
    RA["repo A"] -->|"each run writes"| R
    RB["repo B"] -->|"each run writes"| R
    subgraph HUB["~/.factory-hub"]
        R["repos/owner__repo/<br/>history/, runs/, config.conf,<br/>prompts/, settings/, templates/"]
        KD["kit-decisions.md"]
    end
    R --> ST["factory history stats --hub<br/>by repository, by kit version,<br/>failures shared by repositories"]
    ST --> KR["/factory:improve kit<br/>proposes kit changes with evidence"]
    KR -->|"you approve"| BR["a branch in a factory-kit<br/>clone, tests, commit"]
    BR -->|"records the decision"| KD
    BR --> REL["a release: version, CHANGELOG, tag;<br/>each machine: claude plugin update"]
```

There is no copy step: every run writes straight into its repository's folder in the hub.
From there, `stats --hub` gives three views:

- **By repository:** which ones are handed back most, merge least, need most rework.
- **By kit version:** whether each release is better or worse than the one before. Every
  run records the plugin version it ran on (plus the commit, for a development clone), so
  the comparison is by version, not by date.
- **Shared failures** (`shared_failures`): check failures, hand-back reasons and denied
  tools seen in two or more repositories.

`/factory:improve kit` also compares each repository's overrides (`prompts/`, `settings/`)
with the kit's files: when two repositories had to add the same rule to the same prompt,
that rule belongs in the kit. It changes the kit only after your approval, on a new
branch in a `factory-kit` clone (never the installed plugin, which is replaced on
every update), runs `tests/run.sh`, commits, and pushes only if you ask. Decisions go to
`~/.factory-hub/kit-decisions.md` with the kit version, so the next review can check
whether they worked.

| The hub holds | Contents |
|---|---|
| `config.conf` | This machine's settings (`WORKTREE_ROOT`) |
| `bin/factory` | The terminal command |
| `repos/<owner__repo>/history/` | Every run of the repository (`runs.jsonl`) and its GitHub outcomes (`outcomes.jsonl`) |
| `repos/<owner__repo>/runs/` | Each run's files, transcripts included, for `RUN_RETENTION_DAYS` |
| `repos/<owner__repo>/config.conf`, `tools.json` | The repository's settings and read-only tools |
| `repos/<owner__repo>/prompts/`, `settings/`, `templates/` | The repository's overrides |
| `repos/<owner__repo>/checkout` | The checkout registered for the repository on this machine |
| `kit-decisions.md` | Changes made to the kit |

`FACTORY_HUB_DIR` moves the hub. Keep it in your backups; the worktrees, under
`WORKTREE_ROOT`, are disposable.

To compare notes with another machine or person, `factory history share DIR` writes a copy
of every repository's history: numbers and categories only by default (no issue titles,
questions, reasons, findings, review text or overrides), everything scrubbed of secrets with `--with-text`.
