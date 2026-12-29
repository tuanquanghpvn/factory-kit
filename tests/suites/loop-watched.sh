#!/usr/bin/env bash
# weight: 110
# covers: src/watch/** src/lib/loop.ts src/loop/** src/commands/loop.ts
# shellcheck disable=SC2034,SC2120,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
export FACTORY_BATCH_POLL=0.3
health() { "${B}factory-loop" health "$@"; }
tick() { "${B}factory-watch" tick; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1; }
# die_all : the batch, its run and its agent are killed at once, as with their container.
die_all() {
  local g; for g in $(for p in "$(cat "$ST/batch/worker.lock/pid")" "$(jq .pid "$ST/active/$1.json")" $(cat "$FAKE_CLAUDE_DIR"/*.pid 2>/dev/null); do ps -o pgid= -p "$p"; done); do
    kill -9 -- "-$g"
  done; until_so "! kill -0 -- -$(jq .group "$ST/active/$1.json") 2>/dev/null"
}
# used_again FILE.json : the machine restarted, and a living process has the id and the group of the run.
used_again() { jq --argjson p "$$" --argjson g "$(ps -o pgid= -p $$)" '.pid = $p | .group = $g | .who = "x" + .who' "$1" > "$W/a.json" && mv "$W/a.json" "$1"; }
start_slow() { rm -f "$FAKE_CLAUDE_DIR"/*.pid; FAKE_SLEEP=60 "${B}factory-batch" start "$1" >/dev/null 2>&1; until_running 1 "$2"; }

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
check "the next check hands it back, with the reason and the way on" '[ "$(labels_of 1)" = factory:needs-info ] && [ ! -e "$A" ] && grep -q "The run was killed" "$FAKE_GH_DIR/comments/1.md" && grep -q "factory release 1 --to ready" "$FAKE_GH_DIR/comments/1.md" && grep -q "#1 needs you" "$ST/news.jsonl" && jq -s -e "map(select(.issue == 1)) | last | .state == \"stopped\" and .what == \"the run was killed\" and .title == \"Factory: #1 needs you\"" "$ST/news.jsonl" >/dev/null'
check "the history has it" 'jq -e --arg r "$R" "select(.run_id == \$r) | .reason_category == \"run_killed\" and .back_to_human and .exit_code == 137" "$ST/history/runs.jsonl" >/dev/null'
check "and the same check goes on with other work" '[ "$(labels_of "$N2")" = factory:awaiting-review ]'
"${B}factory-release" 1 --yes >/dev/null 2>&1; rm -f "$FAKE_CLAUDE_DIR"/implementer*; tick
check "released: built from the start" '[ "$(labels_of 1)" = factory:awaiting-review ]'

told() { grep -c "a run of #1 was killed" "$ST/news.jsonl"; }
to() { gh issue edit 1 --remove-label "factory:$1" --add-label "factory:$2" >/dev/null; }
setup; echo WATCH=true >> "$ST/config.conf"; start_slow 1 7; die_all 1; to in-progress ready-to-implement; to ready-to-implement in-progress
git clone -q "$ORIGIN" "$W/there"; git -C "$W/there" checkout -q factory/feat-1; git -C "$W/there" -c user.name=o -c user.email=o@o commit -q --allow-empty -m "theirs"; git -C "$W/there" push -q
"${B}factory-watch" tick
check "another machine has claimed it since: its label stays, and the human is told" '[ "$(labels_of 1)" = factory:in-progress ] && [ ! -e "$ST/active/1.json" ] && [ ! -e "$FAKE_GH_DIR/comments/1.md" ] && [ "$(told)" = 1 ]'

setup; echo WATCH=true >> "$ST/config.conf"; echo REMOTE_CLAIM=false >> "$ST/config.conf"; start_slow 1 7; die_all 1; to in-progress ready-to-implement; to ready-to-implement in-progress
"${B}factory-watch" tick; "${B}factory-watch" tick
check "the same without a claim on origin; told once" '[ "$(labels_of 1)" = factory:in-progress ] && [ "$(told)" = 1 ] && jq -e "select(.reason_category == \"run_killed\") | .outcome == \"stopped\" and (.back_to_human | not)" "$ST/history/runs.jsonl" >/dev/null'

review_round() { setup; run good; next_second; add_review me comment "Explain it."; next_second; to awaiting-review changes-requested; echo WATCH=true >> "$ST/config.conf"; start_slow 1 7; }
review_round; die_all 1; "${B}factory-watch" tick
check "a killed review round: handed back, and it says to request the changes again" '[ "$(labels_of 1)" = factory:needs-info ] && grep -q "set .factory:changes-requested. on this issue" "$FAKE_GH_DIR/comments/1.md" && ! grep -q -- "--to ready" "$FAKE_GH_DIR/comments/1.md"'
review_round; die_all 1; to in-progress changes-requested; to changes-requested in-progress; "${B}factory-watch" tick
check "a killed review round that another machine does again: left alone, and told" '[ "$(labels_of 1)" = factory:in-progress ] && [ "$(told)" = 1 ] && ! grep -qs "The run was killed" "$FAKE_GH_DIR/comments/1.md"'

echo "== watched: one run holds an issue"
setup; echo WATCH=true >> "$ST/config.conf"; start_slow 1 7; A="$ST/active/1.json"; cp "$A" "$W/first.json"; run good 1
check "a second run is refused, and the record stays that of the first" '[ "$RC" -ne 0 ] && cmp -s "$A" "$W/first.json"'
die_all 1; L="$ST/bugs/1.lock"; mkdir -p "$L"; rm -f "$L"/*; echo "$$" > "$L/pid"; "${B}factory-watch" tick
check "the lock has a live owner: nothing is changed" '[ "$(labels_of 1)" = factory:in-progress ] && [ -e "$A" ] && [ "$(cat "$L/pid")" = "$$" ]'
rm -r "$L"; mkdir -p "$W/bin"; GH="$(command -v gh)"
printf '#!/bin/sh\ncase "$*" in *issues/1/events*) kill -0 "$(cat "%s/pid")" && : > "%s"; [ ! -e "%s" ] || cp "%s" "%s";; esac\nexec "%s" "$@"\n' "$L" "$W/held" "$W/other.json" "$W/other.json" "$A" "$GH" > "$W/bin/gh"; chmod +x "$W/bin/gh"
jq '.run_id = "later"' "$A" > "$W/other.json"; PATH="$W/bin:$PATH" "${B}factory-watch" tick
check "another run's record appears while GitHub is asked: neither the label nor the record is touched" '[ "$(labels_of 1)" = factory:in-progress ] && [ "$(jq -r .run_id "$A")" = later ]'
check "the loop holds the lock while it asks, and frees it" '[ -e "$W/held" ] && [ ! -e "$L" ]'
setup; echo 'SETUP_CMD="gh issue edit 1 --remove-label factory:ready-to-implement --add-label factory:in-progress"' >> "$ST/config.conf"; run good 1
check "taken by another machine while the worktree was made: not claimed (exit 4), nothing left" '[ "$RC" -eq 4 ] && [ "$(labels_of 1)" = factory:in-progress ] && ! remote_has factory/feat-1 && [ ! -e "$WTD/feat-1" ] && [ ! -e "$ST/bugs/1.lock" ] && [ ! -e "$ST/active/1.json" ]'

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
echo "$(( $(date +%s) - 30000 ))" > "$ST/loop-stopped"; N="$(wc -l < "$ST/news.jsonl")"; health >/dev/null
check "a look long after the last one, as after sleep: the grace starts again" '[ "$(wc -l < "$ST/news.jsonl")" = "$N" ]'
n() { echo "$(( $(date +%s) - $1 ))"; }
echo "$(n 700) $(n 300) 2" > "$ST/loop-stopped"; health >/dev/null
check "but who looks every five minutes is told in the end" '[ "$(wc -l < "$ST/news.jsonl")" -gt "$N" ]'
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

mv "$W/repo" "$W/moved"; OUT="$(cd "$W" && health)"; RC=$?
check "the checkout is gone: 1, with the way on, and status says it" '[ "$RC" -eq 1 ] && grep -q "me__demo: STOPPED: its checkout .*/repo is not there.*--relink" <<<"$OUT" && (cd "$W" && "${B}factory-loop" status) | grep -q "CHECKS STOPPED: its checkout"'
(cd "$W" && "${B}factory-loop" stop --all >/dev/null 2>&1; health >/dev/null)
check "stop --all turns it off there too" '[ $? -eq 0 ] && (cd "$W" && health | grep -q "off in every")'

echo "== watched: new work on GitHub is seen between two checks"
setup; export FAKE_SCENARIO=good; gh issue edit 1 --remove-label factory:ready-to-implement
printf 'WATCH=true\nWATCH_LOOK=1\n' >> "$ST/config.conf"
"${B}factory-loop" run --interval 3600 > "$W/look.txt" 2>&1 & LR=$!
until_so '[ -e "$ST/loop-beat" ]'; next_second; gh issue edit 1 --add-label factory:ready-to-implement
check "a label that comes after the check starts the work within seconds, not an hour later" 'until_so "[ \"\$(labels_of 1)\" = factory:awaiting-review ]"'
kill "$LR"; wait "$LR" 2>/dev/null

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
