#!/usr/bin/env bash
# weight: 170
# covers: src/steward/people.ts src/run/merge.ts src/run/steward.ts
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
rj() { jq -r "$1" "$(last_run_dir)/run.json"; }
AR=factory:awaiting-review

echo "== steward: what a person decided stands"
sw; approved_by bob APPROVED; next_second; someone_pushes; ci "$T" ext failure; steward
check "an approval holds after a push" 'grep -q "@bob approved it: waits" <<<"$OUT" && [ "$(labels_of 1)" = "$AR" ]'
approved_by bob DISMISSED; next_second; someone_pushes; ci "$T" ext failure; steward
check "until it is dismissed" 'grep -q "round 1 of 3 is queued" <<<"$OUT"'
sw; auto_merge; ci "$H" ext failure; steward
check "set to merge by itself: waits" 'grep -q "it is set to merge by itself: waits" <<<"$OUT" && [ "$(labels_of 1)" = "$AR" ]'
sw; someone_pushes "$(( $(date +%s) + 7200 )) +0000"; ci "$T" ext failure; next_second; add_review bob comment "Wait."; steward
check "a clock that is ahead does not hide a reviewer" 'grep -q "@bob is reviewing it: waits" <<<"$OUT"'
jq -n --arg h "$T" --arg t "$(date -u +%Y-%m-%dT23:59:59Z)" '[{after: $h, timestamp: $t}]' > "$FAKE_GH_DIR/activity.json"; steward
check "the time that GitHub gives for the push counts first" 'grep -q "round 1 of 3 is queued" <<<"$OUT"'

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
next_second; add_review me review "Round one."; steward; on_main x
late() { next_second; add_review me review "Late wish."; }
during late; steward
check "what is requested during a review round starts the next one, and no conflict goes first" 'grep -q "@me requested changes: starts a review round" <<<"$OUT" && [ "$(labels_of 1)" = factory:changes-requested ]'
run good
check "which has it, and not again what the round before had" '[ "$RC" -eq 0 ] && grep -q "Late wish" "$(last_run_dir)/review.md" && ! grep -q "Round one" "$(last_run_dir)/review.md"'
next_second; add_review me review "Never mind."; add_review me comment "A plain remark."; steward; approved_by me DISMISSED; run good
check "the request is dismissed before the run: back to waiting for a review" '[ "$RC" -eq 0 ] && [ "$(rj .outcome)" = called_off ] && [ "$(labels_of 1)" = "$AR" ]'
next_second; add_review me review "Now really."; steward; run good
check "and what was said until then is in the next round" '[ "$RC" -eq 0 ] && grep -q "A plain remark" "$(last_run_dir)/review.md" && grep -q "Now really" "$(last_run_dir)/review.md"'
echo STEWARD=false >> "$ST/config.conf"; next_second; add_review me review "And add."; as robot gh issue edit 1 --remove-label "$AR" --add-label factory:changes-requested; run good
check "with STEWARD=false only the label of a person counts, as before" '[ "$RC" -eq 6 ] && [ "$(why)" = untrusted_requester ]'

echo "== steward: a person merged the base into the branch"
export FAKE_GH_ACTOR=me; setup; run good; next_second; also_on_main src/big.js "$(seq 1 600 | sed 's/.*/const x& = &;/')"
git clone -q -b factory/feat-1 "$ORIGIN" "$W/up" 2>/dev/null; git -C "$W/up" config user.email t@t; git -C "$W/up" config user.name t
git -C "$W/up" merge -q --no-edit origin/main; git -C "$W/up" push -q; add_review me comment "Fine, but document it."; request_changes; run good
check "what the base brought is not part of the change (also with STEWARD=false)" '[ "$RC" -eq 0 ] && rj .diff | grep -q "^2 file(s) changed"'

setup; run good; next_second; add_review me comment "First."; request_changes
during late; next_second; request_changes; run good
check "with STEWARD=false the label too brings what came during the round before" '[ "$RC" -eq 0 ] && grep -q "Late wish" "$(last_run_dir)/review.md" && ! grep -q "First" "$(last_run_dir)/review.md"'
setup; run good; next_second; rm -rf "$W/new"; git clone -q -b main "$ORIGIN" "$W/new" 2>/dev/null; git -C "$W/new" config user.email t@t; git -C "$W/new" config user.name t
git -C "$W/new" checkout -q --orphan fresh; git -C "$W/new" commit -q -m "another history"; git -C "$W/new" push -q -f origin fresh:main; add_review me comment "Document it."; request_changes; run good
check "a base with another history: the round measures from the PR's marker, as before" '[ "$RC" -eq 0 ] && [ "$(rj .outcome)" = pr_updated ] && rj .diff | grep -q "^2 file(s) changed"'
finish
