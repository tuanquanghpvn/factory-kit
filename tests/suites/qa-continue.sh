#!/usr/bin/env bash
# weight: 25
# covers: src/commands/qa.ts src/qa/*.ts src/lib/claude.ts src/lib/loop.ts
# shellcheck disable=SC2016,SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/qa.sh
. "$(dirname "$0")/lib/qa.sh"

echo "== the usage limit"
qw; merged 1721 me src/a.js; merged 1722 me src/b.js; prepare; plan; touch "$C/qa-limit-2"; qa --run "$ID"
check "stops there, and keeps what was tested" '[ "$RC" -eq 7 ] && [ "$(result 1721)" = passed ] && [ ! -e "$Q/results/1722/result.json" ] && [ -s "$FACTORY_HUB_DIR/watch/paused-until" ]'
prepare; check "a session half way is not lost to a new one" '[ "$RC" -eq 6 ] && grep -q "stopped half way" <<<"$ERR"'
ID="$(cat "$ST/qa/last")"; Q="$ST/qa/$ID"; qa --run "$ID"
check "goes on with the first one that has no result" '[ "$RC" -eq 0 ] && [ "$(calls qa)" = 3 ] && [ "$(result 1722)" = passed ] && grep -q "#1722: \"Change src/b.js\"" "$C/qa-3.prompt" && head -n 1 <<<"$OUT" | grep -qx "# QA on DEV: Ready for PROD"'

echo "== DEV"
qw; merged 1721 me src/a.js; prepare; plan; rm "$W/dev-up"; qa --run "$ID"
check "away: nothing is tested, and nothing failed" '[ "$RC" -eq 8 ] && grep -q "DEV cannot be used.*no answer" <<<"$ERR" && [ "$(calls qa)" = 0 ] && [ ! -e "$Q/results/1721/result.json" ]'
touch "$W/dev-up"; echo "$BROKEN" > "$C/qa-result"; echo "rm -f '$W/dev-up'" > "$C/qa-do"; qa --run "$ID"
check "it goes away meanwhile: a failure says nothing" '[ "$RC" -eq 8 ] && [ ! -e "$Q/results/1721/result.json" ]'
touch "$W/dev-up"; rm "$C/qa-do" "$C/qa-result"; qa --run "$ID"; check "back again: tested" '[ "$RC" -eq 0 ] && [ "$(result 1721)" = passed ]'

echo "== replies that are no result"
qw; merged 1721 me src/a.js; prepare; plan; echo "It is fine." > "$C/qa-raw-1"; qa --run "$ID"
check "once more" '[ "$(calls qa)" = 2 ] && [ "$(result 1721)" = passed ]'
qw; merged 1721 me src/a.js; prepare; plan; echo "It is fine." > "$C/qa-raw-1"; touch "$C/qa-error-2"; qa --run "$ID"
check "twice: not tested, so not ready, and nothing to post" '[ "$RC" -eq 0 ] && [ "$(calls qa)" = 2 ] && [ "$(result 1721)" = not_tested ] && head -n 1 <<<"$OUT" | grep -q "Not ready" && post "{\"post\":[1721]}" ; [ "$RC" -eq 1 ] && [ -z "$(qa_label 1721)" ]'
qa --discard "$ID"; prepare; check "the next QA takes it again" '[ "$(took)" = 1721 ]'
plan; echo "$GONE" > "$C/qa-result"; qa --run "$ID"; check "nothing of it on DEV: not tested" '[ "$(result 1721)" = not_tested ]'
qw; merged 1721 me src/a.js; prepare; plan; touch "$C/qaflows-error-1" "$C/qaflows-error-2"; qa --run "$ID"
check "the main flows without a result: not ready" '[ "$RC" -eq 0 ] && grep -q "the main flows were not tested" <<<"$OUT"'

echo "== what costs money"
qw; merged 1721 me src/a.js; prepare; plan '.prs[0].costly = [{what: "an image", max: 1}]'; echo "Done." > "$C/qa-raw-1"; qa --run "$ID"
check "is not done again after a reply that is no result" '[ "$(calls qa)" = 1 ] && [ "$(result 1721)" = not_tested ] && grep -q "an image: at most 1 in all" "$C/qa-1.prompt"'
qa --discard "$ID"; prepare; plan '.prs[0].costly = [{what: "an image", max: 1}]'; rm "$C"/qa.count "$C"/qa-raw-1; echo 'sleep 20' > "$C/qa-do"
"${B}factory-qa" --run "$ID" >/dev/null 2>&1 & until_so '[ "$(calls qa)" = 1 ]'; pkill -TERM -f "factory-qa --run $ID"; wait
rm "$C/qa-do"; qa --run "$ID"
check "nor after a stop half way" '[ "$RC" -eq 0 ] && [ "$(calls qa)" = 1 ] && [ "$(result 1721)" = not_tested ] && grep -q "stopped half way" "$Q/results/1721/result.json"'
qa --discard "$ID"; prepare; plan '.prs[0].costly = [{what: "an image", max: 1}]'; echo '{"criteria":[{"number":1,"result":"pass","saw":"A cat."}],"costly":[{"what":"an image","times":3}]}' > "$C/qa-result"; qa --run "$ID"
check "more often than the plan allows: in the report" 'grep -q "was done 3 times; the plan allowed 1" <<<"$OUT"'

echo "== GitHub does not take it"
echo "pr edit" > "$FAKE_GH_DIR/refuse"; post '{"post":[1721]}'
check "the label: said" '[ "$RC" -eq 1 ] && grep -q "did not take the label" <<<"$ERR" && [ "$(pr_says 1721 | grep -c "AI note")" = 1 ]'
rm "$FAKE_GH_DIR/refuse"; qa --post "$ID"; check "again: the label, and no second comment" '[ "$RC" -eq 0 ] && [ "$(qa_label 1721)" = factory:qa-passed ] && [ "$(pr_says 1721 | grep -c "AI note")" = 1 ]'

echo "== one at a time"
qw; merged 1721 me src/a.js; prepare; plan; echo 'sleep 3' > "$C/qa-do"; "${B}factory-qa" --run "$ID" >/dev/null 2>&1 & until_so '[ "$(calls qa)" = 1 ]'
qa --discard "$ID"; check "nothing else meanwhile" '[ "$RC" -eq 6 ] && grep -q "already works" <<<"$ERR"'; wait

finish
