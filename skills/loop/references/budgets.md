# Budgets and notifications

Offer these the first time the loop starts on a machine, and skip what is already set. The
settings go in the hub's `config.conf` (`factory-status --paths` prints where): edit it only
with the values the human agrees to. Already set: `MAX_COST_PER_DAY`, `MAX_COST_PER_RUN` and
`NOTIFY_WEBHOOK` with a value in that file; Telegram, when `telegram.conf` is next to it (never
read it: it holds the token).

## Budgets

- `MAX_COST_PER_DAY`: nothing new starts once the last 24 hours cost more, every repository on
  this machine together. AI reviews count too.
- `MAX_COST_PER_RUN`: a run that costs more is handed back.

Suggest values from `factory-history stats --json --hub`, fields `cost_usd.per_day_max` and
`cost_usd.per_run_p90`: about twice each, rounded. No history yet: suggest leaving them off
for the first week. With a Claude subscription the dollars are what the same use would cost on
the API, not a bill: still the right measure of how much of the plan the factory takes.

## Notifications

They tell about draft PRs, hand-backs, root causes, code reviews and the loop pausing: titles
and links only, scrubbed of secrets. Two ways:

- `NOTIFY_WEBHOOK`: an [ntfy](https://ntfy.sh) topic URL (a hard-to-guess topic: anyone who
  knows it can read it) or a Slack incoming webhook.
- **Telegram:** the human runs `factory telegram setup` in a terminal of their own. It asks for
  a bot token: never ask for it here, and never run the command for them. The loop can
  start meanwhile. When the terminal does not find `factory`: `~/.factory-hub/bin/factory`.
