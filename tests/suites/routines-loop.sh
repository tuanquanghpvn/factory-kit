#!/usr/bin/env bash
# weight: 50
# covers: src/routines/due.ts src/routines/schedule.ts src/routines/state.ts src/routines/record.ts src/watch/tick.ts
# shellcheck disable=SC2016,SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

# The loop runs routines. The clock is FACTORY_ROUTINES_NOW; T is a Thursday at noon, local time.
T="$(node -p 'new Date(2026, 11, 24, 12).getTime() / 1000')"; DAY=86400
at() { export FACTORY_ROUTINES_NOW=$((T + $1)); }
routine() { # NAME [COLLECT]
  mkdir -p .factory/routines
  printf -- '---\nschedule: daily 6:00\ncollect: %s\nkind: bug\n---\nLook.\n' "${2:-echo found}" > ".factory/routines/$1.md"
}
rt() { OUT="$("${B}factory-routines" "$@" 2>&1 </dev/null)"; RC=$?; }
tick() { "${B}factory-watch" tick >/dev/null 2>&1; }
state() { jq -r '.repos[0].state' "$FACTORY_HUB_DIR/watch/last-tick.json"; }
looks() { grep -l '"scheduled": true' "$ST"/routines/runs/*/run.json 2>/dev/null | wc -l | tr -d ' '; }
settled() { local i; for i in $(seq 1 100); do [ -e "$ST/routines/active/pid" ] || return 0; sleep 0.2; done; return 1; }
# world : the loop is on, nothing is ready, and the routine "sums" is on since noon.
world() {
  setup; C="$FAKE_CLAUDE_DIR"; export FAKE_SCENARIO=good; gh issue close "$ISSUE_N"; "${B}factory-loop" start >/dev/null 2>&1
  at 0; routine sums; rt on sums; rt on sums --yes
}

echo "== nothing on: the loop does what it did"
setup; export FAKE_SCENARIO=good; at 0; gh issue close "$ISSUE_N"; "${B}factory-loop" start >/dev/null 2>&1; : > "$FAKE_GH_DIR/calls.log"; tick
check "idle, no routine, and GitHub is not asked for one" '[ "$(state)" = idle ] && [ "$(looks)" = 0 ] && ! grep -q "factory:proposed\|awaiting-review" "$FAKE_GH_DIR/calls.log" && ! jq -e ".repos[0] | has(\"due\")" "$FACTORY_HUB_DIR/watch/last-tick.json" >/dev/null'

routine odd; sed -i.bak 's/^kind: bug/kind: bug\nneeds:\n  - constructor/' .factory/routines/odd.md; rm -f .factory/routines/*.bak; at $DAY; tick; rt list
check "a need that nobody knows, with none on: the check and the list go on" '[ "$(state)" = idle ] && [ "$RC" -eq 0 ] && grep -q "constructor: not known" <<<"$OUT"'
mkdir -p "$ST/routines"; echo '{"routines": {"sums": null}}' > "$ST/routines/state.json"; tick
check "an error of the routines does not stop the loop, and is said" 'grep -q "^idle; routines cannot be checked: " <<<"$(state)"'
N="$(new_feature "Work")"; tick; S="$(state)"; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "work still starts" '[ "$S" = "batch started" ] && [ "$(labels_of "$N")" = "factory:awaiting-review" ]'

echo "== due"
world; tick
check "not before its first time" '[ "$(state)" = idle ] && [ "$(looks)" = 0 ]'
at $((DAY * 5)); tick; S="$(state)"; settled
check "after five missed times it looks" '[ "$S" = "routine started" ] && [ "$(looks)" = 1 ] && grep -q "started routine sums" "$FACTORY_HUB_DIR/watch/watch.log"'
tick; settled
check "once for all of them" '[ "$(state)" = idle ] && [ "$(looks)" = 1 ]'
at $((DAY * 6)); tick; settled; check "and again the next day" '[ "$(looks)" = 2 ]'
check "what it cost counts for the day's budget" '"${B}factory-loop" status --json | jq -e ".budget.spent_last_24h == 0.75" >/dev/null'

echo "== what holds it back"
at $((DAY * 7)); echo 'WATCH_MAX_ACTIVE=0' >> "$FACTORY_HUB_DIR/config.conf"; tick
check "no free slot" '[ "$(state)" = "idle; the routine sums waits for a slot (WATCH_MAX_ACTIVE=0)" ] && [ "$(looks)" = 2 ]'
echo 'WATCH_MAX_ACTIVE=1' >> "$FACTORY_HUB_DIR/config.conf"
"${B}factory-loop" pause >/dev/null 2>&1; tick; check "a pause" '[ "$(looks)" = 2 ]'; "${B}factory-loop" resume >/dev/null 2>&1
echo 'MAX_COST_PER_DAY=0.10' >> "$FACTORY_HUB_DIR/config.conf"; tick; check "the budget of the day" '[ "$(looks)" = 2 ]'
echo 'MAX_COST_PER_DAY=' >> "$FACTORY_HUB_DIR/config.conf"
echo 'MAX_REVIEW=0' >> "$ST/config.conf"; tick; check "enough decisions wait for you" 'grep -q "the routine sums waits: 0 decisions" <<<"$(state)" && [ "$(looks)" = 2 ]'
echo 'MAX_REVIEW=8' >> "$ST/config.conf"
N="$(new_feature "Work")"; tick; S="$(state)"; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "work that is ready goes first" '[ "$S" = "batch started" ] && [ "$(looks)" = 2 ] && [ "$(labels_of "$N")" = "factory:awaiting-review" ]'
printf '# more\n' >> .factory/routines/sums.md; tick; tick
check "a changed text stops it, told once" '[ "$(looks)" = 2 ] && [ "$(grep -c "routine sums stopped" "$ST/news.jsonl")" = 1 ] && "${B}factory-routines" | grep -A2 "^Stopped until you look" | grep -q sums'
rt on sums; rt on sums --yes; tick; settled
check "after you looked it goes on, and makes up what it missed" '[ "$(looks)" = 3 ]'

echo "== one that fails, or is stopped"
world; routine sums 'exit 9'; rt on sums; check "cannot be turned on" '[ "$RC" -eq 1 ]'
export EV="$W/ev"; echo x > "$EV"; routine sums 'cat "$EV"'; rt on sums; rt on sums --yes; rm "$EV"; at $DAY; tick; settled; tick; settled
check "a failure is not tried again before the next time, and told" '[ "$(looks)" = 1 ] && grep -q "routine sums failed" "$ST/news.jsonl"'
at $((DAY * 2)); tick; settled; check "the same failure is not told twice" '[ "$(looks)" = 2 ] && [ "$(grep -c "routine sums failed" "$ST/news.jsonl")" = 1 ]'
echo x > "$EV"; export FAKE_SCENARIO=usage-limit; at $((DAY * 3)); tick; settled
check "a usage limit pauses the loop" 'jq -e ".outcome == \"usage_limit\"" "$(ls -td "$ST"/routines/runs/*/ | head -n 1)run.json" >/dev/null && [ -e "$FACTORY_HUB_DIR/watch/paused-until" ]'
export FAKE_SCENARIO=good; "${B}factory-loop" resume >/dev/null 2>&1; tick; settled
check "and the time is made up after it" '[ "$(looks)" = 4 ]'
export FAKE_SLEEP=60 FAKE_SLEEP_ROLE=routine; at $((DAY * 4)); tick
for _ in $(seq 1 100); do [ "$(cat "$C/routine.count")" -ge 4 ] && break; sleep 0.2; done
check "while it runs it takes the slot, and the state says so" '"${B}factory-loop" status --json | jq -e ".repositories[0].active == 1" >/dev/null && { tick; [ "$(state)" = "routine sums running" ]; }'
rt run sums; check "one at a time" '[ "$RC" -eq 1 ] && grep -q "one at a time" <<<"$OUT"'
PID="$(cat "$C/routine-$(cat "$C/routine.count").pid")"; "${B}factory-stop" --now > "$W/stop" 2>&1; settled; unset FAKE_SLEEP FAKE_SLEEP_ROLE
check "factory stop --now ends it, its session and its worktree" 'grep -q "stopping the routine sums" "$W/stop" && ! kill -0 "$PID" 2>/dev/null && [ ! -e "$WTD/routine-sums" ] && jq -e ".outcome == \"stopped\"" "$(ls -td "$ST"/routines/runs/*/ | head -n 1)run.json" >/dev/null'
"${B}factory-loop" resume >/dev/null 2>&1; L="$(looks)"; tick; settled
check "a stopped one is made up" '[ "$(looks)" = $((L + 1)) ]'

echo "== old records"
touch -t 202001010000 "$ST"/routines/runs/*; "${B}factory-history" prune >/dev/null 2>&1
check "prune keeps only run.json" '[ "$(ls "$ST"/routines/runs/*/ | grep -v ":$" | sort -u | xargs)" = run.json ]'

finish
