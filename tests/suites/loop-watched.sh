#!/usr/bin/env bash
# weight: 60
# shellcheck disable=SC2034,SC2120,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
export FACTORY_BATCH_POLL=0.3
until_so() { local i; for i in $(seq 1 120); do eval "$1" && return 0; sleep 0.5; done; return 1; }
health() { "${B}factory-loop" health "$@"; }
tick() { "${B}factory-watch" tick; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1; }
# die_all : the batch, its run and its agent are killed at once, as with their container.
die_all() {
  local g; for g in $(for p in "$(cat "$ST/batch/worker.lock/pid")" "$(jq .pid "$ST/active/$1.json")" $(cat "$FAKE_CLAUDE_DIR"/i*-1.pid 2>/dev/null); do ps -o pgid= -p "$p"; done); do
    kill -9 -- "-$g"
  done; until_so "! kill -0 -- -$(jq .group "$ST/active/$1.json") 2>/dev/null"
}
# used_again FILE.json : the machine restarted, and a living process has the id and the group of the run.
used_again() { jq --argjson p "$$" --argjson g "$(ps -o pgid= -p $$)" '.pid = $p | .group = $g | .who = "x" + .who' "$1" > "$W/a.json" && mv "$W/a.json" "$1"; }
start_slow() { FAKE_SLEEP=60 "${B}factory-batch" start "$1" >/dev/null 2>&1; until_running 1 "$2"; }

echo "== watched: a run that was killed"
setup; echo WATCH=true >> "$ST/config.conf"; export FAKE_SCENARIO=good
start_slow 1 7; A="$ST/active/1.json"; R="$(jq -r .run_id "$A")"
check "a run says who it is, not only its id" 'jq -e ".pid > 1 and .group > 1 and (.who | test(\"^[^ ]+ [^ ]+\$\"))" "$A" >/dev/null && grep -Eq "^$(cat "$ST/batch/worker.lock/pid") [^ ]+ [^ ]+\$" "$ST/batch/worker.lock/pid.who"'
"${B}factory-watch" tick
check "a run that lives is left alone" '[ "$(labels_of 1)" = factory:in-progress ] && [ -e "$A" ]'
die_all 1; N2="$(new_feature two)"; used_again "$A"
check "killed: its id belongs to another process now, and nothing is said to run" '[ "$(batch_status | jq ".running | length")" = 0 ] && [ "$(batch_status | jq -r .batch.state)" = died ]'
mkdir -p "$W/bin"; printf '#!/bin/sh\nexit 1\n' > "$W/bin/gh"; chmod +x "$W/bin/gh"; PATH="$W/bin:$PATH" "${B}factory-watch" tick
check "GitHub cannot be asked: kept for the next check" '[ -e "$A" ]'
tick
check "the next check hands it back, with the reason and the way on" '[ "$(labels_of 1)" = factory:needs-info ] && [ ! -e "$A" ] && grep -q "The run was killed" "$FAKE_GH_DIR/comments/1.md" && grep -q "factory release 1 --to ready" "$FAKE_GH_DIR/comments/1.md" && grep -q "#1 needs you" "$ST/news.jsonl"'
check "the history has it" 'jq -e --arg r "$R" "select(.run_id == \$r) | .reason_category == \"run_killed\" and .back_to_human and .exit_code == 137" "$ST/history/runs.jsonl" >/dev/null'
check "and the same check goes on with other work" '[ "$(labels_of "$N2")" = factory:awaiting-review ]'
"${B}factory-release" 1 --yes >/dev/null 2>&1; rm -f "$FAKE_CLAUDE_DIR"/implementer*; tick
check "released: built from the start" '[ "$(labels_of 1)" = factory:awaiting-review ]'

setup; echo WATCH=true >> "$ST/config.conf"; start_slow 1 7; die_all 1
git clone -q "$ORIGIN" "$W/there"; git -C "$W/there" checkout -q factory/feat-1; git -C "$W/there" -c user.name=o -c user.email=o@o commit -q --allow-empty -m "theirs"; git -C "$W/there" push -q
"${B}factory-watch" tick
check "another machine has claimed it since: left alone" '[ "$(labels_of 1)" = factory:in-progress ] && [ ! -e "$ST/active/1.json" ]'

setup; echo WATCH=true >> "$ST/config.conf"; echo 'SETUP_CMD="[ -e ../../../go ] || sleep 60"' >> "$ST/config.conf"
start_slow 1 3; until_so '[ -d "$WTD/feat-1" ]'; die_all 1; : > "$W/go"; tick
check "killed while it made its worktree: the next check starts it again" '[ "$(labels_of 1)" = factory:awaiting-review ]'

setup; echo WATCH=true >> "$ST/config.conf"; make_bug; export FAKE_SCENARIO=bug-good; FAKE_SLEEP_ROLE=investigator start_slow 2 5
L="$ST/bugs/2.lock"; die_all 2
LEFT=no; [ -d "$L" ] && LEFT=yes; "${B}factory-watch" tick; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "an investigation too, and its lock goes" '[ "$LEFT" = yes ] && [ "$(labels_of 2)" = factory:needs-info ] && [ ! -e "$L" ]'
export FAKE_SCENARIO=good

echo "== watched: loop health"
setup
OUT="$(health)"; RC=$?
check "off everywhere: nothing is wrong" '[ "$RC" -eq 0 ] && grep -q "off in every" <<<"$OUT"'
echo WATCH=true >> "$ST/config.conf"; OUT="$(health)"; RC=$?
check "on, and nothing makes the checks: 1, and says so" '[ "$RC" -eq 1 ] && grep -q "me__demo: STOPPED: nothing makes" <<<"$OUT"'
check "seen once: not told yet" '[ -e "$ST/loop-stopped" ] && ! grep -qs "loop has stopped" "$ST/news.jsonl"'
FACTORY_STOPPED_GRACE=0 health >/dev/null; FACTORY_STOPPED_GRACE=0 health >/dev/null
check "still so at a later look: told, once" '[ "$(grep -c "loop has stopped" "$ST/news.jsonl")" = 1 ]'
"${B}factory-loop" run > "$W/lr.txt" 2>&1 & LR=$!
check "a check: healthy again" 'until_so "health >/dev/null && [ -e \"$ST/loop-beat\" ]" && health --json | jq -e ".[0].ok" >/dev/null && health >/dev/null && [ ! -e "$ST/loop-stopped" ]'
ago() { echo "$(( $(date +%s) - $1 )) 300" > "$ST/loop-beat"; }
since() { local i="$ST/loop-runner/info"; { date -u -r "$1" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -d "@$1" +%Y-%m-%dT%H:%M:%SZ; sed 1d "$i"; } > "$W/info"; cp "$W/info" "$i"; }
since $(( $(date +%s) - 9999 )); ago 2000
check "a long check is not a stopped one" 'health >/dev/null'
ago 2200; OUT="$(health)"; RC=$?
check "past WATCH_STALE_AFTER: 1, though its process lives" '[ "$RC" -eq 1 ] && grep -q "no check has ended since .*pid $LR" <<<"$OUT" && "${B}factory-loop" status | grep -q "CHECKS STOPPED"'
echo 'WATCH_STALE_AFTER=5000' >> "$FACTORY_HUB_DIR/config.conf"
check "the setting counts" 'health >/dev/null'
FACTORY_STOPPED_GRACE=0; since "$(date +%s)"; ago 9999
check "a loop that has just started is not blamed for the time before" 'health >/dev/null'
kill "$LR"; wait "$LR" 2>/dev/null; ago 300
check "closed: healthy until its next check is late" 'health >/dev/null; [ $? -eq 0 ] && ago 500 && ! health >/dev/null'
# Another check that never ends holds the lock.
sleep 60 & H=$!; mkdir -p "$FACTORY_HUB_DIR/watch/tick.lock"; echo "$H" > "$FACTORY_HUB_DIR/watch/tick.lock/pid"; ago 9999
"${B}factory-loop" run >/dev/null 2>&1 & LR=$!; sleep 3
check "a check that did not end leaves no beat" '[ "$(( $(date +%s) - $(cut -d" " -f1 "$ST/loop-beat") ))" -ge 9999 ]'
kill "$LR" "$H"; wait "$LR" "$H" 2>/dev/null

echo "== watched: loop run --all"
setup; export FACTORY_LOOP_AGAIN=1
git init -q --bare "$W/remote/me/other.git"; git clone -q "$W/repo" "$W/other" 2>/dev/null; git -C "$W/other" remote set-url origin "$W/remote/me/other.git"
git -C "$W/other" push -q origin main; (cd "$W/other" && "${B}factory-init" >/dev/null 2>&1)
(cd "$W" && FACTORY_REPO='' FAKE_SLEEP=60 exec "${B}factory-loop" run --all --hand-back) > "$W/all.txt" 2>&1 & ALL=$!
until_so '[ -e "$FACTORY_HUB_DIR/watch/all-runner/pid" ]'; sleep 1
check "nothing is on: it waits, and starts nothing" 'kill -0 "$ALL" && [ ! -e "$ST/loop-runner" ] && [ "$(labels_of 1)" = factory:ready-to-implement ]'
OUT="$("${B}factory-loop" run --all 2>&1)"; RC=$?
check "a second one is refused" '[ "$RC" -ne 0 ] && grep -q "runs already on this machine" <<<"$OUT"'
"${B}factory-loop" start >/dev/null 2>&1
check "turned on: its checks start by themselves, in that repository only" 'until_running 1 7 && [ -e "$ST/loop-runner/pid" ] && [ ! -e "$FACTORY_HUB_DIR/repos/me__other/loop-runner" ]'
P1="$(cat "$ST/loop-runner/pid")"; kill -9 "$P1"
check "one that dies is started again" 'until_so "[ \"\$(cat \"$ST/loop-runner/pid\")\" != $P1 ] && health >/dev/null"'
check "wrong arguments are refused" '! "${B}factory-loop" run --all --session >/dev/null 2>&1 && ! "${B}factory-loop" run --all --interval 5 >/dev/null 2>&1'
kill "$ALL"; wait "$ALL"; RC=$?
check "stopped with --hand-back: what ran is handed back with its work saved" '[ "$RC" -eq 143 ] && [ "$(labels_of 1)" = factory:needs-info ] && [ -e "$ST/parked/1/state.env" ] && [ "$(batch_status | jq ".running | length")" = 0 ]'
check "and the loop stays on, not paused, with nothing left behind" 'grep -qx WATCH=true "$ST/config.conf" && [ ! -e "$FACTORY_HUB_DIR/watch/paused-until" ] && [ ! -e "$FACTORY_HUB_DIR/watch/all-runner" ] && [ ! -e "$ST/loop-runner" ]'
unset FACTORY_BATCH_POLL FACTORY_LOOP_AGAIN

finish
