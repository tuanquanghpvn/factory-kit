#!/usr/bin/env bash
# weight: 120
# covers: src/lib/saved*.ts src/lib/ignored.ts src/lib/same-name.ts src/lib/parked.ts tests/suites/lib/saved-work.sh src/run/handback.ts src/run/worktree.ts src/run/pick.ts src/commands/release.ts
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/saved-work.sh
. "$(dirname "$0")/lib/saved-work.sh"

echo "== a machine that is gone, and starting over"
two; run ask-dirty; say_on 1 "Up."; ready_again 1; git push -q origin "$(git commit-tree "$(tip feat-1)^{tree}" -p "$(tip feat-1)" -m "factory: claimed by run 20260101T000000Z-1"):$REF/feat-1"
at B; run good 1
check "the state for the desk says so too" 'factory-status --json 2>/dev/null | jq -e "[.held[] | select(.issue == 1) | .why] | any(contains(\"release 1 --claim\"))" >/dev/null'
check "claimed work is refused, and says how to free it" '[ "$RC" -eq 4 ] && grep -q "release 1 --claim" <<<"$OUT" && [ "$(runnable)" = "" ] && [ ! -e "$ST/parked/1" ]'
factory-release 1 --claim --yes > "$W/free.log" 2>&1; RC1=$?; run good 1
check "freed, it goes on here" '[ "$RC1" -eq 0 ] && [ "$RC" -eq 0 ] && [ -z "$(tip feat-1)" ]'
two WATCH=true; run ask-dirty; say_on 1 "Up."; ready_again 1; at B; export FAKE_SCENARIO=good
FAKE_SLEEP=60 "${B}factory-batch" start 1 >/dev/null 2>&1; until_running 1 7.
PID="$(jq .pid "$ST/active/1.json")"; kill -9 "$(cat "$ST/batch/worker.lock/pid")"; for p in "$PID" "$(cat "$FAKE_CLAUDE_DIR/implementer-1.pid")"; do kill -9 -- "-$(ps -o pgid= -p "$p" | tr -d ' ')" 2>/dev/null; done; while kill -0 "$PID" 2>/dev/null; do sleep 0.2; done
"${B}factory-watch" tick
check "a run killed while it continues shared work is handed back; the work stays claimed" '[ "$(labels_of 1)" = "factory:needs-info" ] && comments_of 1 | grep -c "The run was killed" >/dev/null && subject feat-1 | grep -c "^factory: claimed by run" >/dev/null'
ready_again 1; run good 1
check "...and goes on where it was" '[ "$RC" -eq 0 ] && [ -z "$(tip feat-1)" ] && [ "$(labels_of 1)" = "factory:awaiting-review" ]'
two; run ask-dirty; at B
check "work that is not claimed cannot be freed" '! factory-release 1 --claim --yes > "$W/free.log" 2>&1 && grep -q "not claimed" "$W/free.log"'
factory-release 1 --yes > "$W/rel.log" 2>&1; run good 1
check "release on B removes it from origin, and B starts over" 'grep -q "$REF/feat-1 on origin" "$W/rel.log" && [ "$RC" -eq 0 ] && jq -e "has(\"resumed\") | not" "$(last_run_dir)/run.json" >/dev/null'

echo "== the answer is given on B"
two; run ask-dirty; at B
check "status --all shows the question on B" 'factory-status --all --json 2>/dev/null | jq -e "[.decisions[] | select(.issue == 1)] | length == 1 and .[0].kind == \"question\" and (.[0].question | contains(\"half up\"))" >/dev/null'
export FAKE_SCENARIO=good; ans 1 "Up."
for _ in $(seq 1 120); do [ "$(labels_of 1)" = "factory:awaiting-review" ] && break; sleep 0.5; done
check "posted, and continued there" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = "factory:awaiting-review" ] && comments_of 1 | grep -q "^Up\." && jq -e ".resumed.answers == 1" "$(last_run_dir)/run.json" >/dev/null'

echo "== bugs"
two; make_bug; run bug-blocked 2; at B; say_on 2 "Empty is 0."; ready_again 2; run bug-good 2
check "an investigation goes on" '[ "$RC" -eq 0 ] && [ "$(labels_of 2)" = "factory:fix-review" ] && grep -q "resumes the investigation" <<<"$OUT" && [ "$(kind_of 2)" = "factory:bug" ]'
check "its root cause waits on origin for the approval" '[ -n "$(tip fix-2)" ] && comments_of 2 | grep -q "The fix: Any machine set up"'
at A; run bug-good 2
check "never without it" '[ "$RC" -ne 0 ] && [ "$(labels_of 2)" = "factory:fix-review" ]'
approve 2 stranger; run bug-good 2
check "nor with that of a stranger" '[ "$RC" -eq 6 ] && [ "$(why)" = "refused approval_missing" ]'
gh issue edit 2 --remove-label factory:ready-to-implement; approve 2; run bug-good 2
check "approved, A does the fix with the test locked" '[ "$RC" -eq 0 ] && [ "$(labels_of 2)" = "factory:awaiting-review" ] && [ -z "$(tip fix-2)" ] && grep -q "^FACTORY_LOCKED_FILES=test/" "$FAKE_CLAUDE_DIR/fixer-1.env"'

echo "== a pause"
two; run usage-limit 1
check "a usage limit: back in the queue, and any machine may go on" '[ "$RC" -eq 7 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && [ "$(where)" = "origin " ] && comments_of 1 | grep -q "Any machine set up"'
at B; run good
check "B does" '[ "$RC" -eq 0 ] && [ -z "$(tip feat-1)" ]'

echo "== the factory's own account"
two FACTORY_ACCOUNT=robot ALLOWED_AUTHORS=me; export FAKE_GH_ACTOR=robot; run ask-dirty; at B
export FAKE_GH_ACTOR=me; say_on 1 "Up."; ready_again 1; export FAKE_GH_ACTOR=robot; run good 1
check "its comment names the work, which B continues" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = "factory:awaiting-review" ] && [ -z "$(tip feat-1)" ]'
N="$(new_feature "By the factory")"; OUT="$("${B}factory-release" "$N" --claim --yes 2>&1)"; RC=$?; export FAKE_GH_ACTOR=me
check "freeing a claim approves none of its issues" '[ "$RC" -ne 0 ] && grep -q "has not been approved" <<<"$OUT" && [ "$(labels_of "$N")" = "" ]'

finish
