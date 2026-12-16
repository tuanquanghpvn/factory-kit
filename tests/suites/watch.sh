#!/usr/bin/env bash
# weight: 52
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

echo "== watch: runs what is ready, by itself"
setup
mkdir -p "$W/bin"; printf '#!/bin/sh\necho "$@" >> "%s/launchctl.log"\n' "$W" > "$W/bin/launchctl"; chmod +x "$W/bin/launchctl"
export FACTORY_WATCH_PLATFORM=macos FACTORY_LAUNCH_AGENTS_DIR="$W/agents" FACTORY_LAUNCHCTL="$W/bin/launchctl"
"${B}factory-watch" on > "$W/on.txt" 2>&1
PL="$W/agents/com.factory-kit.watch.plist"
check "on: this repository is watched (WATCH=true in its config)" 'grep -qx "WATCH=true" "$ST/config.conf"'
HUBP="$(cd "$FACTORY_HUB_DIR" && pwd -P)"   # macOS: /var is /private/var
check "on: a LaunchAgent runs the stable terminal command every 300 s, with this PATH" 'grep -q "<string>$HUBP/bin/factory</string><string>watch</string><string>tick</string>" "$PL" && grep -q "<integer>300</integer>" "$PL" && grep -q "<key>PATH</key>" "$PL" && grep -q "bootstrap gui/" "$W/launchctl.log"'
"${B}factory-watch" status --json > "$W/ws.json"
check "status: on, and this repository watched" 'jq -e ".schedule.installed and (.repositories | map(select(.watched)) | length) == 1" "$W/ws.json" >/dev/null'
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
check "status (text): on, budget, repositories, last check" 'grep -q "^Watch: on (macos)" "$W/ws.txt" && grep -q "^Budget: " "$W/ws.txt" && grep -q "me__demo  watched" "$W/ws.txt" && grep -q "^Last check: " "$W/ws.txt"'
"${B}factory-stop" > "$W/stop.txt" 2>&1
check "factory stop: pauses the loop until resumed" 'grep -q "loop paused" "$W/stop.txt" && [ "$(sed -n 1p "$FACTORY_HUB_DIR/watch/paused-until")" = 9999999999 ]'
"${B}factory-watch" resume > /dev/null 2>&1
# macOS keeps background jobs out of ~/Documents (TCC): a home whose Documents is this world.
mkdir -p "$W/home"; ln -s "$W" "$W/home/Documents"
HOME="$W/home" "${B}factory-watch" on > "$W/on-docs.txt" 2>&1
check "on, checkout in ~/Documents: warns that macOS keeps the schedule out, and how to move it" 'grep -q "macOS keeps the schedule out" "$W/on-docs.txt" && grep -q "the checkout is in ~/Documents" "$W/on-docs.txt" && grep -q "factory init --relink" "$W/on-docs.txt"'
HOME="$W/home" "${B}factory-watch" status --json > "$W/ws-docs.json"; HOME="$W/home" "${B}factory-watch" status > "$W/ws-docs.txt" 2>&1
check "status: the repository is marked (macos_blocked), in JSON and text" 'jq -e ".repositories[0].macos_blocked | map(select(startswith(\"the checkout is in ~/Documents\"))) | length == 1" "$W/ws-docs.json" >/dev/null && grep -q "macOS may keep the schedule out" "$W/ws-docs.txt"'
"${B}factory-watch" status --json > "$W/ws-nodocs.json"
check "status: elsewhere, nothing marked" 'jq -e ".repositories[0].macos_blocked == []" "$W/ws-nodocs.json" >/dev/null'
mkdir -p "$W/denyls"; printf '#!/bin/sh
[ "$1" = "%s" ] && { echo "ls: Operation not permitted" >&2; exit 1; }
exec /bin/ls "$@"
' "$(pwd -P)" > "$W/denyls/ls"; chmod +x "$W/denyls/ls"
HOME="$W/home" PATH="$W/denyls:$PATH" "${B}factory-watch" tick
check "tick: macOS refuses the checkout -> blocked by macOS, said in the last check" 'jq -e ".repos[0].state | startswith(\"blocked by macOS: the checkout is in ~/Documents\")" "$FACTORY_HUB_DIR/watch/last-tick.json" >/dev/null'
echo 'WATCH=false' >> "$ST/config.conf"; "${B}factory-watch" tick
check "a repository with WATCH=false is not touched" 'jq -e ".repos[0].state == \"not watched\"" "$FACTORY_HUB_DIR/watch/last-tick.json" >/dev/null'
"${B}factory-watch" off > /dev/null 2>&1
check "off: the last watched repository removes the schedule" '[ ! -e "$PL" ] && grep -q "bootout gui/" "$W/launchctl.log" && grep -qx "WATCH=false" "$ST/config.conf"'
FACTORY_WATCH_PLATFORM=other "${B}factory-watch" on > "$W/on2.txt" 2>&1
check "elsewhere (no launchd): on prints a cron line" 'grep -q "watch tick >> " "$W/on2.txt" && grep -q "crontab" "$W/on2.txt"'
unset FACTORY_WATCH_PLATFORM FACTORY_LAUNCH_AGENTS_DIR FACTORY_LAUNCHCTL

finish
