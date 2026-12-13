# Watch: let the factory run by itself

On the machine that builds (machine 2). With the watch on, the factory checks GitHub every
few minutes and runs what is ready, so the human only labels issues and PRs, from any
device, and reviews the draft PRs that come back. Turning it on or off, and its budgets,
are settings of this machine and repository: they live here, in `/factory:setup`.

## Contents

- Turn it on
- Budgets
- Notifications
- Turn it off, pause

## Turn it on

1. `factory-watch status --json`: is it already on, and which repositories are watched?
2. Explain in three or four lines what it will do, then ask before turning it on:
   - every few minutes (default 5) it runs the issues labeled
     `factory:ready-to-implement` and the review changes (`factory:changes-requested`), and
     reviews PRs labeled `factory:review-requested`, in the repositories it watches;
   - it starts nothing while the decisions waiting for the human reach `MAX_REVIEW`
     (they have to review first), while `WATCH_MAX_ACTIVE` jobs already run on this
     machine (default 1), past the daily budget, or while paused;
   - a Claude usage limit pauses it until the limit resets.
3. On a yes: `factory-watch on` (in this repository; `--interval 600` for every 10
   minutes). It sets `WATCH=true` in this repository's config and installs the schedule:
   a LaunchAgent on macOS, or a cron line it prints elsewhere (show it; the human adds it
   with `crontab -e`). Another repository is added by running `/factory:setup` there.
4. The schedule runs the terminal command in the hub's `bin/`, with this shell's `PATH`:
   if `claude`, `gh` or `node` later move (a new Homebrew prefix, a new node version),
   run `factory-watch on` again.

## Budgets

Offer both; both are off by default, and are set in the hub's `config.conf` (this
machine), or in a repository's `config.conf` for that repository only.

- `MAX_COST_PER_RUN`: a run whose Claude calls cost more is handed back
  (`budget_exceeded`), checked after each call. Catches a run going in circles.
- `MAX_COST_PER_DAY`: the watch starts nothing new once the Claude cost of the last 24
  hours, every repository on this machine, is over it.

Suggest values from this machine's history: `factory-history stats --json --hub`, fields
`cost_usd.per_run_p90` and `cost_usd.per_day_max`; propose about twice each, rounded. With
no history yet, say so and suggest leaving them off for the first week. With a Claude
subscription (not an API key) the dollar figures are what the same use would cost on the
API, not a bill: they are still the right measure of how much of the plan's usage the
factory takes. Edit the config only with the values the human agrees to.

## Notifications

`NOTIFY=true` (default) shows macOS notifications. For a phone, offer `NOTIFY_WEBHOOK` in
the hub's `config.conf`: an [ntfy](https://ntfy.sh) topic URL (the ntfy app on the phone
subscribes to it; a hard-to-guess topic name, since anyone who knows it can read it) or a
Slack incoming webhook. It is told when a draft PR opens, an issue is handed back, a root
cause is ready, a code review is posted, and when the watch pauses or reaches its budget:
titles and links only, scrubbed of secrets.

## Turn it off, pause

- Stop watching this repository: `factory-watch off` (the schedule goes when no
  repository is watched); every repository: `factory-watch off --all`.
- Pause and resume, for example during maintenance: `factory-watch pause [MINUTES]`,
  `factory-watch resume`.
- Stop what runs now: the terminal command `factory stop` (or `--now`), which also
  pauses the watch.
