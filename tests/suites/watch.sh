#!/usr/bin/env bash
# weight: 52
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

echo "== watch: runs what is ready, by itself"
setup
"${B}factory-watch" on > "$W/on.txt" 2>&1
check "on: the loop is on in this repository (WATCH=true in its config)" 'grep -qx "WATCH=true" "$ST/config.conf"'
"${B}factory-watch" status --json > "$W/ws.json"; "${B}factory-watch" status > "$W/ws.txt" 2>&1
check "status: on here, and nobody runs it" 'jq -e ".here == \"me__demo\" and (.repositories | map(select(.watched and .runner == null)) | length) == 1" "$W/ws.json" >/dev/null && grep -q "^Loop: on in 1 repository" "$W/ws.txt" && grep -q "NOT RUNNING.*factory loop run" "$W/ws.txt"'
export FAKE_SCENARIO=good
"${B}factory-watch" tick; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "tick: a batch ran the ready issue to a draft PR" '[ "$(labels_of 1)" = "factory:awaiting-review" ] && jq -e ".repos[0].state == \"batch started\"" "$FACTORY_HUB_DIR/watch/last-tick.json" >/dev/null && grep -q "me__demo: started batch" "$FACTORY_HUB_DIR/watch/watch.log"'
"${B}factory-watch" tick
check "tick: nothing ready -> idle, nothing started" 'jq -e ".repos[0].state == \"idle\"" "$FACTORY_HUB_DIR/watch/last-tick.json" >/dev/null'
N2="$("${B}factory-feature" --spec docs/superpowers/specs/2026-12-12-mul-design.md --plan docs/superpowers/plans/2026-12-12-mul.md --title "Second" --done-when "x" 2>/dev/null)"; N2="${N2##*/}"
git push -q origin "main:refs/heads/factory/feat-$N2"; "${B}factory-watch" tick
check "tick: only an issue another machine has claimed -> idle" 'jq -e ".repos[0].state == \"idle\"" "$FACTORY_HUB_DIR/watch/last-tick.json" >/dev/null'
git push -q origin --delete "factory/feat-$N2"
N3="$(new_feature "Third")"; run blocked "$N3"; export FAKE_SCENARIO=good
echo 'MAX_REVIEW=1' >> "$ST/config.conf"
"${B}factory-watch" tick
check "tick: decisions waiting reach MAX_REVIEW -> waits for you, starts nothing" 'jq -e ".repos[0].state | startswith(\"waiting for you\")" "$FACTORY_HUB_DIR/watch/last-tick.json" >/dev/null && [ "$(labels_of "$N2")" = "factory:ready-to-implement" ]'
say_on "$N3" "Half up."; ready_again "$N3"
"${B}factory-watch" tick; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "tick: at MAX_REVIEW an answered issue still runs, new work does not" 'jq -e ".repos[0].state == \"batch started\"" "$FACTORY_HUB_DIR/watch/last-tick.json" >/dev/null && [ "$(labels_of "$N3")" = "factory:awaiting-review" ] && [ "$(labels_of "$N2")" = "factory:ready-to-implement" ]'
sed -i.bak '/^MAX_REVIEW=/d' "$ST/config.conf"
echo 'WATCH_MAX_ACTIVE=0' >> "$FACTORY_HUB_DIR/config.conf"
"${B}factory-watch" tick
check "tick: no free slot (WATCH_MAX_ACTIVE) -> waits" 'jq -e ".repos[0].state | test(\"free slot\")" "$FACTORY_HUB_DIR/watch/last-tick.json" >/dev/null'
sed -i.bak '/^WATCH_MAX_ACTIVE=/d' "$FACTORY_HUB_DIR/config.conf"
echo 'MAX_COST_PER_DAY=0.10' >> "$FACTORY_HUB_DIR/config.conf"
"${B}factory-watch" tick
check "tick: over MAX_COST_PER_DAY (last 24 h, every repository) -> starts nothing" 'jq -e ".skipped | startswith(\"budget\")" "$FACTORY_HUB_DIR/watch/last-tick.json" >/dev/null && [ -f "$FACTORY_HUB_DIR/watch/budget-notified" ] && [ "$(labels_of "$N2")" = "factory:ready-to-implement" ]'
sed -i.bak '/^MAX_COST_PER_DAY=/d' "$FACTORY_HUB_DIR/config.conf"
"${B}factory-watch" pause > /dev/null 2>&1; "${B}factory-watch" tick
check "tick: paused -> nothing" 'jq -e ".skipped | startswith(\"paused\")" "$FACTORY_HUB_DIR/watch/last-tick.json" >/dev/null && [ "$(labels_of "$N2")" = "factory:ready-to-implement" ]'
"${B}factory-watch" resume > /dev/null 2>&1
add_pr 205 me false "" factory:review-requested
export FAKE_SCENARIO=review
"${B}factory-watch" tick
for _ in $(seq 1 60); do [ -e "$FAKE_GH_DIR/prs/review-205-1.json" ] && break; sleep 0.5; done
for _ in $(seq 1 20); do [ -n "$(ls "$ST/reviews/active" 2>/dev/null)" ] || break; sleep 0.5; done
check "tick: a PR labeled for review is reviewed and posted" '[ -e "$FAKE_GH_DIR/prs/review-205-1.json" ] && jq -e ".repos[0].started | index(\"code review #205\")" "$FACTORY_HUB_DIR/watch/last-tick.json" >/dev/null'
"${B}factory-watch" status > "$W/ws.txt" 2>&1
check "status (text): budget, repositories, last check" 'grep -q "^Budget: " "$W/ws.txt" && grep -q "me__demo  on" "$W/ws.txt" && grep -q "^Last check: " "$W/ws.txt"'
"${B}factory-stop" > "$W/stop.txt" 2>&1
check "factory stop: pauses the loop until resumed" 'grep -q "loop paused" "$W/stop.txt" && [ "$(sed -n 1p "$FACTORY_HUB_DIR/watch/paused-until")" = 9999999999 ]'
"${B}factory-watch" resume > /dev/null 2>&1
mkdir -p "$W/denyls"; printf '#!/bin/sh
[ "$1" = "%s" ] && { echo "ls: Operation not permitted" >&2; exit 1; }
exec /bin/ls "$@"
' "$(pwd -P)" > "$W/denyls/ls"; chmod +x "$W/denyls/ls"
PATH="$W/denyls:$PATH" "${B}factory-watch" tick
check "tick: a checkout it may not read is said in the last check" 'jq -e ".repos[0].state | startswith(\"cannot read /\")" "$FACTORY_HUB_DIR/watch/last-tick.json" >/dev/null'
echo 'WATCH=false' >> "$ST/config.conf"; "${B}factory-watch" tick
check "a repository with WATCH=false is not touched" 'jq -e ".repos[0].state == \"not watched\"" "$FACTORY_HUB_DIR/watch/last-tick.json" >/dev/null'
"${B}factory-watch" off > /dev/null 2>&1; "${B}factory-watch" status > "$W/ws.txt" 2>&1
check "off: said so" 'grep -qx "WATCH=false" "$ST/config.conf" && grep -q "^Loop: off" "$W/ws.txt"'
mkdir -p "$W/agents" "$W/bin"; : > "$W/agents/com.factory-kit.watch.plist"; printf '*/5 * * * * old-line\n' > "$FACTORY_HUB_DIR/watch/schedule-cron"
printf '#!/bin/sh\necho "$@" >> "%s/launchctl.log"\n' "$W" > "$W/bin/launchctl"; chmod +x "$W/bin/launchctl"
FACTORY_LAUNCHCTL="$W/bin/launchctl" "${B}factory-watch" on > "$W/on2.txt" 2>&1
check "on: the schedule of an older version goes" '[ ! -e "$W/agents/com.factory-kit.watch.plist" ] && grep -q "bootout gui/.*/com.factory-kit.watch" "$W/launchctl.log" && grep -q "crontab.*old-line" "$W/on2.txt" && [ ! -e "$FACTORY_HUB_DIR/watch/schedule-cron" ]'

finish
