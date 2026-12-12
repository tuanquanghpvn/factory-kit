# History and improvement

Every run leaves enough data to answer two questions: **where did this run go wrong**
(debugging), and **what should the factory change after a while** (improvement). Each
repository's data stays in `.factory/local/`. After every run it is also copied to the
**hub**, `~/.factory-hub`, so the kit itself can improve from patterns across projects.
Nothing goes to GitHub.

## Contents

- [The dashboard: `factory-stats`](#the-dashboard-factory-stats)
- [The improvement loop](#the-improvement-loop)
- [What each run records](#what-each-run-records)
- [`factory-history`](#factory-history)
- [Retention](#retention)
- [Reviewing a repository: `/factory-run review`](#reviewing-a-repository-factory-run-review)
- [The hub: improving the kit across repositories](#the-hub-improving-the-kit-across-repositories)

## The dashboard: `factory-stats`

One screen with what matters, like Claude Code's `/usage`. In Claude Code:
`/factory-run stats`. In a terminal: `.factory/bin/factory-stats`.

```text
Factory · you/app · last 30 days (since 2026-11-12)

Now
  Running                   #12 Add mul · 8.1 deterministic checks (3m)
  Waiting for you           ██████░░░░  2 / 3  (draft PRs: #9 #11 · root causes: -)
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
  • 18 runs since the review of 2026-10-02: /factory-run review
```

- **Now** comes from GitHub labels and the runs on this machine (`--no-live` skips it).
  Numbers are issue numbers.
- **Delivered** counts the runs in the period, compared with the period before. "Handed
  back" is the share of runs that did work and were handed back.
- **On GitHub** comes from `history/outcomes.jsonl`, refreshed after every run.
- **Usage** adds up Claude Code's own cost estimate per call. It is API-equivalent: on a
  subscription it shows relative cost, not a bill.
- **Next** lists what needs you, and suggests `/factory-run review` after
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
    STATS --> REV["/factory-run review<br/>finds repeated patterns,<br/>proposes with evidence"]
    DIR -.->|"transcripts of failed runs"| REV
    REV -->|"you approve"| APPLY["changes in .factory/local/:<br/>config, prompts, settings, tools"]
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
| `run.json` | Kit version (commit, `-dirty` if you edited the kit), the overrides in use, key settings, issue, kind, phases, **outcome and reason category**, every round (check failures by category, gates, prove-test, repro, diff, verifier verdict), every Claude call (role, session, model, cost, turns, denied tools), PR, head commit, timing | Statistics, comparing kit versions |
| `*.stream.jsonl.gz` | The full transcript of each Claude session (`--output-format stream-json`): everything the agent said, every tool call and result | Seeing where an agent went wrong |
| `checks-N.md`, `gates-N.log`, `prove-N.log`, `verify-*` | Output of the deterministic checks and the verifier | Debugging one round |
| `run.log` | The whole terminal log | Reading the run as it happened |

`outcome` and `reason_category` take fixed values, so they can be counted:

| `outcome` | Means | Example `reason_category` |
|---|---|---|
| `pr_opened` | Draft PR opened | |
| `pr_updated` | Your review addressed; the PR was updated and each comment answered | |
| `root_cause_posted` | Bug: root cause posted, waiting for approval | |
| `parked` | Claimed, then handed back to you | `check:protected_path`, `check:diff_too_large`, `check:test_diff_too_large`, `rounds_exhausted`, `agent_blocked`, `agent_blocked_architecture`, `investigation_not_reproduced`, `claude_call_failed`, `verifier_no_verdict`, `stopped_by_user`, `branch_moved`, `runner_crashed` |
| `stopped` | You stopped it before the claim; the issue is still ready | `stopped_by_user` |
| `invalid_issue` | Invalid issue, handed back before any work | `missing_handoff`, `hash_mismatch` |
| `refused` | Not run, nothing written | `untrusted_author`, `untrusted_editor`, `approval_missing`, `untrusted_requester`, `no_open_pr`, `no_review_comments`, `public_repo_tools` |
| `preflight_failed` | A check before the claim failed, nothing written | `claude_unavailable`, `preflight` (read-only tools) |
| `claimed_elsewhere`, `queue_full`, `baseline_red`, `setup_failed` | Stopped before any work | |

Each round also records its check failures by category (`existing_test_changed`,
`not_proven`, `gates_red`, `no_new_test`, `repro_passes_unfixed`, `review_items_unanswered`, ...), which shows which
checks cost the most rounds. Dry runs and runs with nothing to do are not recorded.

## `factory-history`

```bash
.factory/bin/factory-history list --last 20   # one line per run: outcome, reason, rounds, cost
.factory/bin/factory-history show <run-id>    # run.json and the files of that run
.factory/bin/factory-history sync             # GitHub outcomes -> history/outcomes.jsonl
.factory/bin/factory-history export           # copy this repository's history to the hub
.factory/bin/factory-history hub              # repositories in the hub, last export
.factory/bin/factory-history stats            # the report; --since 2026-11-01, --json, --hub
.factory/bin/factory-history prune            # clean up old run folders (the runner does it)
```

With `AUTO_EXPORT=true` (the default) the runner runs `sync` and then `export` at the end
of every run, so you never need to. If that step fails (no network, `gh` signed out), the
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

To read a transcript:

```bash
gzip -dc .factory/local/runs/<run-id>/implementer-1.stream.jsonl.gz \
  | jq -c 'select(.type == "assistant") | .message.content[]'
```

## Retention

Transcripts take most of the space. After `RUN_RETENTION_DAYS` (default 90) the runner
deletes everything in an old run folder **except `run.json`**. `history/runs.jsonl`,
`outcomes.jsonl` and `decisions.md` are small and kept forever. To keep transcripts longer,
raise `RUN_RETENTION_DAYS` in `.factory/local/config.conf`.

## Reviewing a repository: `/factory-run review`

About once a month, or after 10 to 20 issues, open Claude Code in the repository and run
`/factory-run review`. Claude:

1. Runs `sync` and `stats`, reads `decisions.md`, and checks whether earlier changes worked
   (numbers before and after each decision).
2. Looks for repeated patterns, in order of how much of your time they cost: reverted PRs,
   PRs you had to rework, rejected root causes, issues handed back, expensive rounds,
   denied tools, cost.
3. Opens two or three example runs per pattern and reads their checks and transcripts to
   see where the agent went wrong.
4. Proposes each change with its evidence (run ids, counts), the expected effect and the
   number that should move. Changes can be settings, prompt or permission overrides in
   `.factory/local/`, read-only tools, conventions worth writing in `CLAUDE.md`, or kinds of
   issues to stop sending to the factory. If the hub has other repositories, it compares
   this one with them: a problem every repository has belongs to the kit, and goes to
   `/factory-run kit-review`.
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
    HA["repo A/.factory/local<br/>history, config, prompts"] -->|"after every run"| R
    HB["repo B/.factory/local<br/>history, config, prompts"] -->|"after every run"| R
    subgraph HUB["~/.factory-hub"]
        R["repos/owner__repo/<br/>runs.jsonl, outcomes.jsonl,<br/>config.conf, overrides/*.diff, meta.json"]
        KD["kit-decisions.md"]
    end
    R --> ST["factory-history stats --hub<br/>by repository, by kit version,<br/>failures shared by repositories"]
    ST --> KR["/factory-run kit-review<br/>proposes kit changes with evidence"]
    KR -->|"you approve"| BR["a branch in a factory-template<br/>clone, tests, commit"]
    BR -->|"records the decision"| KD
    BR --> PULL["each repository updates:<br/>git -C .factory pull"]
```

Each repository keeps its own data in `.factory/local/`. After each run, the runner
replaces that repository's copy in the hub, so the hub always matches. From the hub,
`stats --hub` gives three views:

- **By repository:** which ones are handed back most, merge least, need most rework.
- **By kit version:** whether each kit commit is better or worse than the one before.
  Repositories update the kit at different times, so the comparison is by version, not by
  date.
- **Shared failures** (`shared_failures`): check failures, hand-back reasons and denied
  tools seen in two or more repositories.

`/factory-run kit-review` also reads `overrides/*.diff`: when two repositories had to add
the same rule to the same prompt, that rule belongs in the kit. It changes the kit only
after your approval, on a new branch in a `factory-template` clone (never the installed
`.factory/`), runs `tests/run.sh`, commits, and pushes only if you ask. Decisions go to
`~/.factory-hub/kit-decisions.md` with the kit version, so the next review can check
whether they worked.

| The hub holds | Contents |
|---|---|
| `repos/<owner__repo>/runs.jsonl` | Every run of the repository, like `run.json`, plus a `repo` field |
| `repos/<owner__repo>/outcomes.jsonl` | GitHub outcomes |
| `repos/<owner__repo>/config.conf` | The settings the repository changed |
| `repos/<owner__repo>/overrides/` | The repository's prompt and permission overrides, with a `.diff` against the kit |
| `repos/<owner__repo>/meta.json` | Kit version, repository path, last export |
| `kit-decisions.md` | Changes made to the kit |

The hub never holds transcripts or code. Set `HUB_INCLUDE_TEXT=false` for numbers and
categories only (no issue titles, review text or overrides). `FACTORY_HUB_DIR` moves the
hub; `AUTO_EXPORT=false` stops the automatic copy. Removing the factory from a repository
leaves that repository's data in the hub.
