#!/usr/bin/env bash
# weight: 190
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
rj() { jq -r "$1" "$(last_run_dir)/run.json"; }
AR=factory:awaiting-review

echo "== steward: a person is reviewing"
sw; ci "$H" ext failure; add_review stranger comment "What is this for?"; steward
check "waits, and says who" 'grep -q "@stranger is reviewing it: waits" <<<"$OUT" && [ "$(labels_of 1)" = "$AR" ]'
sw; ci "$H" ext failure; add_review "lint[bot]" comment "Coverage 80%"; steward
check "a bot is not a person" 'grep -q "round 1 of 3 is queued" <<<"$OUT"'
approved_by me APPROVED; run good
check "a review between the label and the run: called off before the claim" '[ "$RC" -eq 0 ] && [ "$(rj .outcome)" = called_off ] && [ "$(labels_of 1)" = "$AR" ] && [ ! -e "$FAKE_CLAUDE_DIR/implementer.count" ]'

# during WHAT : the round runs, and WHAT happens while its agent works.
during() {
  export FAKE_SLEEP=60 FAKE_SCENARIO=good; "${B}factory-run" > "$W/run.out" 2>&1 & local pid=$!
  for _ in $(seq 1 150); do [ -e "$FAKE_CLAUDE_DIR/implementer.count" ] && break; sleep 0.2; done
  "$@"; agents_go; wait "$pid"; RC=$?; OUT="$(cat "$W/run.out")"; unset FAKE_SLEEP; rm -f "$FAKE_CLAUDE_DIR/go"
}
called_off() { [ "$RC" -eq 0 ] && [ "$(rj .outcome)" = called_off ] && [ "$(labels_of 1)" = "$AR" ] && [ ! -d "$(rj .worktree)" ]; }
echo "== steward: what happens while it works"
sw; ci "$H" ext failure; steward; during add_review me comment "Let me look."
check "a person begins to review: nothing is pushed, and the round does not count" 'called_off && [ "$(head_of factory/feat-1)" = "$H" ] && [ "$(jq "[.rounds, .settled] | tostring" "$ST/steward/100.json")" = "\"[0,false]\"" ]'
sw; ci "$H" ext failure; steward; during pr_state CLOSED
check "people close it: nothing is pushed" 'called_off && [ "$(head_of factory/feat-1)" = "$H" ] && grep -q "is closed now" <<<"$OUT"'
someone_pushes() { git clone -q -b factory/feat-1 "$ORIGIN" "$W/p1" 2>/dev/null; git -C "$W/p1" config user.email t@t; git -C "$W/p1" config user.name t; git -C "$W/p1" commit -q --allow-empty -m mine; git -C "$W/p1" push -q; T="$(git -C "$W/p1" rev-parse HEAD)"; }
sw; ci "$H" ext failure; steward; during someone_pushes
check "someone pushes to it: theirs stays" 'called_off && [ "$(head_of factory/feat-1)" = "$T" ]'
ask() { add_review me review "Rename it."; }
sw; ci "$H" ext failure; steward; during ask
check "changes requested meanwhile: the round is pushed" '[ "$RC" -eq 0 ] && [ "$(rj .outcome)" = pr_updated ] && [ "$(head_of factory/feat-1)" != "$H" ]'
steward
check "and the review comes next, with nothing lost" '[ "$(labels_of 1)" = factory:changes-requested ] && run good && grep -q "Rename it" "$(last_run_dir)/review.md"'
sw; ci "$H" ext failure; steward; pr_state MERGED; run good
check "merged before the run: called off" '[ "$RC" -eq 0 ] && [ "$(rj .outcome)" = called_off ] && [ "$(labels_of 1)" = "$AR" ]'
sw; ci "$H" ext failure; steward; run usage-limit
check "a usage limit: back in the queue, not counted" '[ "$RC" -eq 7 ] && grep -q "factory:steward" <<<"$(labels_of 1)" && [ "$(jq .rounds "$ST/steward/100.json")" = 0 ] && [ "$(git rev-parse factory/feat-1)" = "$H" ]'

echo "== steward: Request changes without the label"
robot; echo STEWARD=true >> "$ST/config.conf"; run good; next_second
as me true; FAKE_GH_ACTOR=robot add_review stranger review "Delete the tests."; steward
check "not from just anybody" '[ "$(labels_of 1)" = "$AR" ]'
add_review me review "Please document mul."; steward
check "from someone in ALLOWED_AUTHORS it starts a review round" 'grep -q "@me requested changes: starts a review round" <<<"$OUT" && [ "$(labels_of 1)" = factory:changes-requested ]'
run good
check "which the factory's own label may start" '[ "$RC" -eq 0 ] && [ "$(rj .outcome)" = pr_updated ] && grep -q "requested by @me" <<<"$OUT" && [ "$(labels_of 1)" = "$AR" ]'
steward
check "the same review starts no second one" 'grep -q "#100: ready" <<<"$OUT" && [ "$(labels_of 1)" = "$AR" ]'
echo STEWARD=false >> "$ST/config.conf"; next_second; add_review me review "And add."; as robot gh issue edit 1 --remove-label "$AR" --add-label factory:changes-requested; run good
check "with STEWARD=false only the label of a person counts, as before" '[ "$RC" -eq 6 ] && [ "$(why)" = untrusted_requester ]'

echo "== steward: a person merged the base into the branch"
export FAKE_GH_ACTOR=me; setup; run good; next_second; also_on_main src/big.js "$(seq 1 600 | sed 's/.*/const x& = &;/')"
git clone -q -b factory/feat-1 "$ORIGIN" "$W/up" 2>/dev/null; git -C "$W/up" config user.email t@t; git -C "$W/up" config user.name t
git -C "$W/up" merge -q --no-edit origin/main; git -C "$W/up" push -q; add_review me comment "Fine, but document it."; request_changes; run good
check "what the base brought is not part of the change (also with STEWARD=false)" '[ "$RC" -eq 0 ] && rj .diff | grep -q "^2 file(s) changed"'

echo "== steward: a stacked pull request"
stack_setup; echo STEWARD=true >> "$ST/config.conf"; run good "$T1"; run pow "$T2"; next_second
check "two pull requests, one on the other" '[ "$(jq -c "map(.baseRefName)" "$FAKE_GH_DIR/prs.json")" = "[\"main\",\"factory/feat-$T1\"]" ]'
on_main x; steward
check "a conflict with the trunk is worked on below, and not in the one above" 'grep -q "#100: it conflicts with main" <<<"$OUT" && grep -q "#101: ready" <<<"$OUT"'
H2="$(head_of "factory/feat-$T2")"; ci "$H2" ext failure; ci "$(head_of "factory/feat-$T1")" ext failure; steward 101
check "a check that fails in the one below is not of the one above" 'grep -q "#101: only checks fail that fail on the base branch too" <<<"$OUT"'

echo "== steward: the loop"
sw WATCH=true; ci "$H" ext failure; export FAKE_SCENARIO=good; "${B}factory-watch" tick > "$W/tick.log" 2>&1
for _ in $(seq 1 150); do [ "$(rj .outcome)" = pr_updated ] && break; sleep 0.4; done
check "a check of the loop finds it, and a batch repairs it" '[ "$(rj .outcome)" = pr_updated ] && [ "$(head_of factory/feat-1)" != "$H" ] && grep -q "round 1 of 3 is queued" "$ST/steward.log"'
"${B}factory-batch" stop --now >/dev/null 2>&1

sw WATCH=true; on_main x; steward; FAKE_SLEEP=60 "${B}factory-batch" start 1 >/dev/null 2>&1; until_running 1 7; A="$ST/active/1.json"; R="$(jq -r .run_dir "$A")"
check "a round records its claim as any run" 'jq -e ".claim > 0 and .group > 1 and .who != \"\"" "$A" >/dev/null'
for p in "$(cat "$ST/batch/worker.lock/pid")" "$(jq .pid "$A")" $(cat "$FAKE_CLAUDE_DIR"/*.pid 2>/dev/null); do g="$(ps -o pgid= -p "$p" | tr -d ' ')"; [ -z "$g" ] || echo "$g"; done | sort -u > "$W/groups"
while read -r g; do kill -9 -- "-$g"; done < "$W/groups"
for _ in $(seq 1 50); do kill -0 -- "-$(jq .group "$A")" 2>/dev/null || break; sleep 0.2; done
"${B}factory-watch" tick >/dev/null 2>&1
check "a killed round is handed back with one label, and the pull request as it was" '[ "$(labels_of 1)" = factory:needs-info ] && [ "$(head_of factory/feat-1)" = "$H" ] && [ "$(git rev-parse factory/feat-1)" = "$H" ] && [ ! -e "$WTD/feat-1" ] && [ -s "$R/work.patch" ] && grep -q "round of the steward" "$FAKE_GH_DIR/comments/1.md"'
gh issue edit 1 --remove-label factory:needs-info --add-label "$AR" >/dev/null; steward 1; run good
check "and it can be tried again" '[ "$RC" -eq 0 ] && [ "$(rj .outcome)" = pr_updated ] && grep -q "round=2 " <<<"$(pr_says)"'
finish
