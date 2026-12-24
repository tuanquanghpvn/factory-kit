#!/usr/bin/env bash
# weight: 90
# shellcheck disable=SC2034,SC2154,SC2016
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

# What counts as merged for a project and for a task that depends on another, and what a plan that was changed
# may still start.
pr_is() { jq --argjson n "$((900 + $1))" "map(if .number == \$n then . + $2 else . end)" "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"; }   # N JSON
add_pr() { jq --argjson p "$1" '. + [{title: "x", isDraft: false, mergedAt: null, baseRefName: "main"} + $p]' "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"; }
begun() { new_project; t shop-t01; T1="$N"; merge_task "$T1"; milestone_1; T4="$N"; T3=$((T4 - 1)); T2=$((T4 - 2)); }
starts() { run good --dry-run "$1"; [ "$RC" -eq 0 ]; }
waits() { run good --dry-run "$1"; [ "$RC" -eq 8 ] && grep -q "$2" <<<"$OUT"; }
# plan_later : milestone 1 keeps t02 and t03; t04, which has its issue, goes to milestone 2 with a new t05.
plan_later() {
  printf '# Shop\n\n## Product\n\nFor small shops.\n\n## Architecture\n\nOne service.\n'
  { task shop-t01 ""; } | milestone 0 "The skeleton"
  { task shop-t02 shop-t01; task shop-t03 shop-t02 "pow works"; } | milestone 1 "Orders"
  { task shop-t04 "shop-t02, shop-t03"; task shop-t05 shop-t04; } | milestone 2 "Later"
}

echo "== project: a later milestone waits, whatever issues it has"
begun; C="$(count)"; plan_later > "$W/new.md"; p revise "$PN" --document "$W/new.md" --why "Two steps."
check "the first milestone that is not merged is the current one" '[ "$RC" -eq 0 ] && [ "$(stage)" = "running 1" ] && state | jq -r .why | grep -q "0 of 2 merged. .*later milestone.*#$T4"'
t shop-t05; check "the later one gets no more issues yet" 'no "cannot get an issue now" && [ "$(count)" = "$C" ]'
merge_task "$T2"; merge_task "$T3"; check "then it goes on with those it has" '[ "$(stage)" = "incomplete 2" ] && state | jq -r .why | grep -q "Missing: shop-t05"'
t shop-t05; check "and gets the rest" '[ "$RC" -eq 0 ] && [ "$(stage)" = "running 2" ]'
awk '/^## Milestone 2/ { print "```yaml"; while ((getline l < f) > 0) print l; print "```\n" } { print }' f=<(task shop-t08 shop-t03) "$W/new.md" > "$W/late.md"
p revise "$PN" --document "$W/late.md" --why x; check "a milestone that is merged takes no new work" 'no "shop-t08.*milestone 1 is merged"'

echo "== project: a stack that reached the trunk"
begun; merge_task "$T2"; open_pr "$T3"; pr_is "$T3" "{state: \"MERGED\", baseRefName: \"factory/feat-$T2\", mergedAt: \"2026-12-19T00:00:00Z\"}"
check "a task that depends on it can start" 'starts "$T4"'
pr_is "$T3" '{mergedAt: "2026-12-21T00:00:00Z"}'
check "merged into that branch too late: it waits, and says so" 'waits "$T4" "#$T3 .*was merged into .factory/feat-$T2., not .main."'

echo "== project: merged into another branch"
begun; merge_task "$T2"; merge_task "$T3"; pr_is "$T3" '{baseRefName: "develop"}'
check "that is not merged, and the project says where it went" '[ "$(stage)" = "stuck 1" ] && state | jq -r .why | grep -q "#$T3 (shop-t03) was merged into .develop., not .main."'
check "nor for a task that depends on it" 'waits "$T4" "not .main."'
add_pr '{"number": 990, "url": "u990", "state": "MERGED", "headRefName": "develop", "mergedAt": "2026-12-22T00:00:00Z"}'
check "until that branch is merged into the base" '[ "$(stage)" = "running 1" ] && starts "$T4"'

echo "== project: GitHub does not say which pull requests there are"
begun; merge_task "$T2"; merge_task "$T3"; BEFORE="$(body_of "$PN")"; sed 's/shop-t02 works/shop-t02 differs/' "$W/shop.md" > "$W/new.md"
FAKE_GH_NO_PRS=1 p revise "$PN" --document "$W/new.md" --why x
check "merged work is not rewritten" 'no "could not read the pull requests" && [ "$(body_of "$PN")" = "$BEFORE" ]'
FAKE_GH_NO_PRS=1 p "$PN"; check "where it stands is not guessed" 'no "could not read"'
C="$(count)"; FAKE_GH_NO_PRS=1 t shop-t02; check "nothing is created" '[ "$RC" -ne 0 ] && [ "$(count)" = "$C" ]'
export FAKE_GH_NO_PRS=1; check "a task that depends on others waits, with the reason" 'waits "$T4" "could not read the pull request"'
"${B}factory-release" "$T4" --yes > "$W/rel" 2>&1; RC=$?; unset FAKE_GH_NO_PRS
check "a release deletes no branch that may have an open one" '[ "$RC" -ne 0 ] && grep -q "could not read the pull requests" "$W/rel"'

echo "== project: a fork with a branch of the same name"
begun; merge_task "$T2"; merge_task "$T3"
for i in "$T2" "$T3" "$T4"; do add_pr "{\"number\": $((950 + i)), \"url\": \"fork$i\", \"state\": \"OPEN\", \"headRefName\": \"factory/feat-$i\", \"isCrossRepository\": true}"; done
check "its pull request hides nothing" '[ "$(stage)" = "running 1" ] && [ "$(state | jq -r "[.tasks[].state] | join(\",\")")" = "merged,merged,building" ] && starts "$T4"'
"${B}factory-release" "$T4" --yes > "$W/rel" 2>&1; check "nor is it taken for the one of the factory" '! grep -q "has an open pull request" "$W/rel"'

echo "== project: work merged from a branch of a person"
begun; merge_task "$T2"; gh issue close "$T3"
add_pr "{\"number\": 991, \"url\": \"u991\", \"state\": \"MERGED\", \"headRefName\": \"by-hand\", \"mergedAt\": \"2026-12-22T00:00:00Z\"}"
check "one that does not name the issue does not count, and it says what would" '[ "$(stage)" = "stuck 1" ] && state | jq -r .why | grep -q "#$T3 (shop-t03) was closed without a merge" && "${B}factory-project" "$PN" 2>/dev/null | grep -q "Closes #$T3"'
jq --arg u "https://github.com/me/demo/issues/$T3" 'map(if .number == 991 then .closingIssuesReferences = [{url: $u}] else . end)' "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"
check "one that closes it does" '[ "$(stage)" = "running 1" ] && starts "$T4"'

echo "== project: the factory's account and a person's project"
new_project; printf 'FACTORY_ACCOUNT=robot\nALLOWED_AUTHORS="me"\n' >> "$ST/config.conf"; BEFORE="$(body_of "$PN")"
document "other" > "$W/new.md"; as robot p revise "$PN" --document "$W/new.md" --why x
check "it does not change it, and says who has to" 'no "someone in ALLOWED_AUTHORS" && [ "$(body_of "$PN")" = "$BEFORE" ] && [ "$(stage)" = "to_start 0" ]'
in_issue "$PN" '.editor = "robot" | .edited_at = $t'
check "one that it changed says the way back" '[ "$(stage)" = "invalid 0" ] && state | jq -r .why | grep -q "revise $PN.*as themselves"'
next_second; p revise "$PN" --document "$W/shop.md" --why "Read again."
check "which works, with the same document too" '[ "$RC" -eq 0 ] && [ "$(stage)" = "to_start 0" ]'

finish
