# shellcheck shell=bash
# shellcheck disable=SC2034,SC2154  # variables are shared with the scripts that source this file
# What the loop and batches look at: budgets, usage limits, who runs, whether Claude starts.
# Sourced by lib/common.sh, never executed. Bash 3.2 compatible.

# over_budget LIMIT AMOUNT : AMOUNT (US dollars) is above LIMIT; an empty LIMIT is no limit.
over_budget() {
  [ -n "$1" ] || return 1
  awk -v l="$1" -v a="${2:-0}" 'BEGIN { exit !(a + 0 > l + 0) }'
}

# usage_limit_reset FILE... : prints the epoch at which a Claude usage limit named in
# FILE resets (Claude Code reports "...limit reached|<epoch>"), an hour from now when it
# says no time, and returns 1 when FILE does not report a usage or rate limit.
usage_limit_reset() {
  local t
  grep -Eqi 'usage limit|limit reached|rate.limit|rate_limit_error|too many requests|quota' "$@" 2>/dev/null || return 1
  t="$(grep -Eoi 'limit reached[^0-9]{0,3}[0-9]{10}' "$@" 2>/dev/null | grep -Eo '[0-9]{10}' | head -n 1 || true)"
  [ -n "$t" ] || t=$(( $(date +%s) + 3600 ))
  printf '%s\n' "$t"
}

# watch_pause UNTIL_EPOCH REASON : the watch starts nothing before UNTIL_EPOCH.
watch_pause() {
  mkdir -p "$HUB_DIR/watch"
  printf '%s\n%s\n' "$1" "$2" > "$HUB_DIR/watch/paused-until"
}

# hub_repos : the repositories set up on this machine, "key<TAB>checkout" one per line.
hub_repos() {
  local d co
  for d in "$HUB_DIR"/repos/*/; do
    [ -f "$d/checkout" ] || continue
    co="$(cat "$d/checkout")"; [ -d "$co/.git" ] || [ -f "$co/.git" ] || continue
    printf '%s\t%s\n' "$(basename "$d")" "$co"
  done
}

# loops_in KEY : whether the loop is on in that repository, as its config says now.
loops_in() {
  ( WATCH=false
    for f in "$HUB_DIR/config.conf" "$HUB_DIR/repos/$1/config.conf"; do
      # shellcheck source=/dev/null
      [ ! -f "$f" ] || . "$f"
    done
    [ "$WATCH" = true ] ) >/dev/null 2>&1
}

# The session or terminal that runs the loop of a repository (factory loop run) is named in
# <data>/loop-runner/: pid, and info (since when, seconds between checks, its folder).
loop_runner() { # DATA : its pid, or 1 when none runs
  local p; p="$(cat "$1/loop-runner/pid" 2>/dev/null)" && [ -n "$p" ] && pid_running "$p" && printf '%s\n' "$p"
}

# loop_listening DATA : whether a session waits for the news of a repository (<data>/listeners/PID).
loop_listening() {
  local f
  for f in "$1"/listeners/*; do
    [ -f "$f" ] || continue
    if pid_running "${f##*/}"; then return 0; fi
    rm -f "$f"
  done
  return 1
}

# active_in DATA : how many batches and code reviews run in one repository's data folder.
active_in() {
  local st="$1" n=0 p
  if [ -f "$st/batch/worker.lock/pid" ] && pid_running "$(cat "$st/batch/worker.lock/pid")"; then n=$((n + 1)); fi
  for p in "$st"/reviews/active/*/pid; do [ -f "$p" ] && pid_running "$(cat "$p")" && n=$((n + 1)); done
  printf '%s\n' "$n"
}

# spent_last_day : US dollars of Claude calls by runs and code reviews that started in the
# last 24 hours, in every repository on this machine.
spent_last_day() {
  local since; since=$(( $(date +%s) - 86400 ))
  { for f in "$HUB_DIR"/repos/*/runs/*/run.json "$HUB_DIR"/repos/*/reviews/*/review.json; do
      if [ -f "$f" ]; then cat "$f"; fi
    done; } | jq -s --argjson since "$since" \
      'map(select((.started_at // "1970-01-01T00:00:00Z") | fromdateiso8601 >= $since) | .claude.cost_usd // 0) | add // 0'
}

# claude_smoke OUTFILE : one tiny `claude -p` call, to learn before claiming an issue
# that Claude Code starts here at all (signed in, within limits, not refused as a
# nested session). Prints a one-line reason and returns 1 when it does not.
claude_smoke() {
  local out="$1" err="$1.err" model=()
  [ -n "$CLAUDE_PREFLIGHT_MODEL" ] && model=(--model "$CLAUDE_PREFLIGHT_MODEL")
  mcp_managed || model+=(--strict-mcp-config)   # no server is needed to say OK
  # perl alarm: a timeout that also exists on macOS.
  if perl -e 'alarm shift; exec @ARGV or die "exec: $!"' 120 \
       "$CLAUDE_BIN" -p --output-format json --max-turns 1 ${model[@]+"${model[@]}"} \
       "This is a connectivity check. Reply with exactly: FACTORY_OK" > "$out" 2> "$err" </dev/null \
     && jq -e 'type == "object" and (.is_error // false) == false and ((.result // "") != "")' "$out" >/dev/null 2>&1; then
    return 0
  fi
  local why
  why="$(jq -r 'select(type == "object") | .result // empty' "$out" 2>/dev/null | head -n 1)"
  [ -n "$why" ] || why="$(grep -v '^[[:space:]]*$' "$err" 2>/dev/null | head -n 1)"
  [ -n "$why" ] || why="no answer within 120s"
  printf '%s\n' "$why" | head -c 300; echo
  return 1
}
