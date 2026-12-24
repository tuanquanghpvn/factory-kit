#!/usr/bin/env bash
# weight: 90
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

task() { # ID "DEPENDS" [ACCEPTANCE]
  printf -- '- id: %s\n  goal: "%s works"\n  spec_refs: []\n  depends_on: [%s]\n  non_goals: []\n  acceptance: ["%s"]\n  verification: []\n  risk: low\n' "$1" "$1" "$2" "${3:-mul works}"
}
milestone() { printf '\n## Milestone %s: %s\n\nWhat is there then.\n\n```yaml\n' "$1" "$2"; cat; printf '```\n'; }
document() { # [ACCEPTANCE of shop-t03]
  printf '# Shop\n\n## Product\n\nFor small shops.\n\n## Architecture\n\nOne service.\n'
  task shop-t01 "" | milestone 0 "The skeleton"
  { task shop-t02 shop-t01; task shop-t03 shop-t02 "${1:-pow works}"; task shop-t04 "shop-t02, shop-t03"; } | milestone 1 "Orders"
}
p() { OUT="$("${B}factory-project" "$@" 2>&1)"; RC=$?; }
SPEC=docs/superpowers/specs/2026-12-12-mul-design.md; PLAN=docs/superpowers/plans/2026-12-12-mul.md
t() { # ID [more options] : the issue of a task
  local id="$1"; shift
  OUT="$("${B}factory-feature" --project "$PN" --contract "$id" --spec "$SPEC" --plan "$PLAN" --title "Build $id" "$@" 2>&1)"; RC=$?; N="$(tail -n 1 <<<"$OUT")"; N="${N##*/}"
}
milestone_1() { for id in shop-t02 shop-t03 shop-t04; do t "$id" || return; [ "$RC" -eq 0 ] || return "$RC"; done; }
count() { jq length "$FAKE_GH_DIR/issues.json"; }
state() { "${B}factory-project" "$PN" --json 2>/dev/null; }
stage() { state | jq -r '"\(.stage) \(.milestone)"'; }
decision() { factory-status --json 2>/dev/null | jq -r '.decisions[] | select(.kind == "milestone") | "\(.issue) \(.next)"'; }
# open_pr N, then merge_task N : the pull request of issue N, without building it.
open_pr() {
  local P="$FAKE_GH_DIR/prs.json"; [ -f "$P" ] || echo '[]' > "$P"
  jq --argjson n "$1" '. + [{number: (900 + $n), url: "https://github.com/me/demo/pull/\(900 + $n)", title: "x", state: "OPEN", headRefName: "factory/feat-\($n)", baseRefName: "main", mergedAt: null}]' "$P" > "$W/p" && mv "$W/p" "$P"
}
set_pr() { jq --argjson n "$((900 + $1))" --arg s "$2" --arg t "${3:-}" 'map(if .number == $n then .state = $s | .mergedAt = (if $t == "" then null else $t end) else . end)' "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"; }
merge_task() { open_pr "$1"; set_pr "$1" MERGED 2026-12-20T00:00:00Z; gh issue close "$1"; }

echo "== project: the approved document becomes a tracking issue"
setup; document > "$W/shop.md"; C0="$(count)"
check "without a project the status and the desk are as before" '! factory-status 2>/dev/null | grep -q "Projects" && [ "$(factory-status --json 2>/dev/null | jq -c .projects)" = "[]" ]'
p check "$W/shop.md"; check "a valid document" 'said "shop: milestone 0 (1), milestone 1 (3)"'
sed 's/^## Product/## Produce/' "$W/shop.md" > "$W/bad.md"; p create --document "$W/bad.md" --title Shop
check "one that is not valid creates nothing, and says why" 'no "## Product" && [ "$(count)" = "$C0" ]'
p create --document "$W/shop.md" --title Shop --dry-run; check "a dry run creates nothing" 'said "Milestone 1: Orders" && [ "$(count)" = "$C0" ]'
p create --document "$W/shop.md" --title Shop --hold; check "options of an issue are refused" 'no "belong to the issues of a milestone"'
p create --document "$W/shop.md" --title Shop --overview "A shop for small shops."; PN="$(tail -n 1 <<<"$OUT")"; PN="${PN##*/}"
check "one issue with the label of a project, not ready" '[ "$RC" -eq 0 ] && [ "$(count)" = "$((C0 + 1))" ] && [ "$(labels_of "$PN")" = factory:project ]'
check "people read the milestones first" 'body_of "$PN" | grep -q "^\*\*Milestone 0: The skeleton\*\*" && body_of "$PN" | grep -q "^A shop for small shops" && ! body_of "$PN" | grep -q "{{"'
p create --document "$W/shop.md" --title Shop; check "created twice: the same issue" '[ "$RC" -eq 0 ] && [ "$(tail -n 1 <<<"$OUT")" = "https://github.com/me/demo/issues/$PN" ] && [ "$(count)" = "$((C0 + 1))" ]'
document "other" > "$W/other.md"; p create --document "$W/other.md" --title Shop; check "another document for the same project: refused" 'no "revise $PN" && [ "$(count)" = "$((C0 + 1))" ]'
p document "$PN"; check "the document comes back as approved" '[ "$OUT" = "$(cat "$W/shop.md")" ]'

echo "== project: milestones one after the other"
check "the first milestone can start, and the desk asks" '[ "$(stage)" = "to_start 0" ] && [ "$(decision)" = "$PN /factory:new $PN, in a session of me/demo" ]'
check "so does the status" 'factory-status 2>/dev/null | grep -q "#$PN  Shop  Milestone 0 (The skeleton) can start: 1 issue to create.  (/factory:new $PN)"'
t shop-t02; check "a task of a later milestone gets no issue yet" 'no "cannot get an issue now" && [ "$(count)" = "$((C0 + 1))" ]'
t shop-t09; check "nor one that the document does not have" 'no "has no task shop-t09"'
t shop-t01; T1="$N"
check "the skeleton: an ordinary feature, ready, with the approved contract and its project" '[ "$RC" -eq 0 ] && [ "$(labels_of "$T1") $(kind_of "$T1")" = "factory:ready-to-implement factory:feature" ] && body_of "$T1" | grep -qx "project: $PN" && body_of "$T1" | grep -qx "task_id: shop-t01" && body_of "$T1" | grep -qx "  goal: \"shop-t01 works\"" && body_of "$T1" | grep -q "^\*\*Project:\*\* #$PN, milestone 0"'
check "it runs: nothing to decide" '[ "$(stage)" = "running 0" ] && [ -z "$(decision)" ]'
run good "$T1"; check "the factory builds it as any other issue" '[ "$RC" -eq 0 ] && [ "$(labels_of "$T1")" = factory:awaiting-review ]'
t shop-t02; check "an open pull request is not merged: the next milestone waits" 'no "cannot get an issue now"'
merge_pr "$(jq -r '.[-1].number' "$FAKE_GH_DIR/prs.json")" squash; gh issue close "$T1"
check "merged: the desk asks whether to go on" '[ "$(stage)" = "to_start 1" ] && factory-status --all 2>/dev/null | grep -q "Milestone 0 (The skeleton) is merged. Go on with milestone 1 (Orders), 3 issues, or adjust"'

echo "== project: a failure in the middle of a milestone"
C1="$(count)"; FAKE_GH_CREATE_ONLY="$((C1 + 1))"; export FAKE_GH_CREATE_ONLY; milestone_1
check "the second issue cannot be created" '[ "$RC" -ne 0 ] && [ "$(count)" = "$((C1 + 1))" ]'
check "the project says what is missing" '[ "$(stage)" = "incomplete 1" ] && state | jq -r .why | grep -q "1 of 3 issues created. Missing: shop-t03, shop-t04" && [ -n "$(decision)" ]'
unset FAKE_GH_CREATE_ONLY; milestone_1
check "the same calls again: the rest, and nothing twice" '[ "$RC" -eq 0 ] && [ "$(count)" = "$((C1 + 3))" ] && [ "$(jq -r ".[].body" "$FAKE_GH_DIR/issues.json" | grep "^task_id: shop" | sort | uniq -d | wc -l | tr -d " ")" = 0 ] && [ "$(stage)" = "running 1" ]'
milestone_1; check "and once more: none" '[ "$RC" -eq 0 ] && [ "$(count)" = "$((C1 + 3))" ] && grep -q "nothing was created" <<<"$OUT"'
(t shop-t02) & (t shop-t02) & wait; check "nor two at the same moment" '[ "$(count)" = "$((C1 + 3))" ]'
FAKE_GH_NO_ISSUES=list t shop-t02; check "GitHub does not answer: nothing is created" '[ "$RC" -ne 0 ] && [ "$(count)" = "$((C1 + 3))" ]'
T2=$((C1 + 1)); T3=$((C1 + 2)); T4=$((C1 + 3))
check "their order is that of the contracts" 'run good --dry-run "$T3"; grep -q "has no pull request yet" <<<"$OUT"'

echo "== project: seen from another machine, from GitHub alone"
export FAKE_GH_ROOT="$W/root"; mkdir -p "$FAKE_GH_ROOT"; ln -s "$FAKE_GH_DIR" "$FAKE_GH_ROOT/me__demo"
HERE_STATE="$(state)"
THERE="$(cd "$W" && FACTORY_HUB_DIR="$W/other-hub" "${B}factory-project" "$PN" --json --repo me/demo 2>/dev/null)"
check "the same state without a checkout or a file here" '[ -n "$THERE" ] && [ "$THERE" = "$HERE_STATE" ] && [ ! -e "$W/other-hub/repos/me__demo" ]'
unset FAKE_GH_ROOT

echo "== project: reality differs from the plan"
gh issue close "$T3" --reason "not planned"
check "an issue closed without a merge stops the milestone, and the desk asks" '[ "$(stage)" = "stuck 1" ] && state | jq -r .why | grep -q "#$T3 (shop-t03) was closed without a merge" && [ -n "$(decision)" ]'
C2="$(count)"; t shop-t03; check "it is not created again behind the human's back" 'no "reopen it, or change" && [ "$(count)" = "$C2" ]'
sed 's/shop-t02 works/shop-t02 differs/' "$W/shop.md" > "$W/new.md"; BEFORE="$(body_of "$PN")"
p revise "$PN" --document "$W/new.md" --why "x"; check "what is being built keeps its contract" 'no "#$T2 (shop-t02)" && [ "$(body_of "$PN")" = "$BEFORE" ]'
merge_task "$T2"
{ document "pow works, simpler"; task shop-t05 shop-t04 | milestone 2 "Later"; } > "$W/new.md"
p revise "$PN" --document "$W/new.md" --why "Powers are simpler than we thought." --dry-run; check "a dry run changes nothing" '[ "$RC" -eq 0 ] && [ "$(body_of "$PN")" = "$BEFORE" ]'
p revise "$PN" --document "$W/new.md" --why "Powers are simpler than we thought."
check "another plan for the rest" '[ "$RC" -eq 0 ] && [ "$("${B}factory-project" document "$PN" 2>/dev/null)" = "$(cat "$W/new.md")" ] && body_of "$PN" | grep -q "^A shop for small shops"'
check "with the reason and what changed on the issue" 'last_of "$PN" | grep -q "Powers are simpler than we thought" && last_of "$PN" | grep -q "changed: .shop-t03" && last_of "$PN" | grep -q "new: .shop-t05"'
check "the changed task needs an issue again" '[ "$(stage)" = "incomplete 1" ]'
t shop-t03; T3B="$N"; check "and gets one" '[ "$RC" -eq 0 ] && [ "$(count)" = "$((C2 + 1))" ] && [ "$(stage)" = "running 1" ]'
gh issue edit "$T3" --title x; jq --argjson n "$T3" 'map(if .number == $n then .state = "OPEN" else . end)' "$FAKE_GH_DIR/issues.json" > "$W/i" && mv "$W/i" "$FAKE_GH_DIR/issues.json"
check "two open issues for one task are said" '[ "$(stage)" = "stuck 1" ] && state | jq -r .why | grep -q "#$T3 and #$T3B both build shop-t03"'
gh issue close "$T3"
awk '/^## Milestone 1/ && !d { d = 1; print "```yaml"; while ((getline l < f) > 0) print l; print "```\n" } { print }' f=<(task shop-t08 shop-t01) "$W/new.md" > "$W/late.md"
p revise "$PN" --document "$W/late.md" --why x; check "no new work in a milestone that is over" 'no "shop-t08: milestone 1 has begun"'

echo "== project: to the end"
merge_task "$T3B"; merge_task "$T4"
stacked_at() { jq --argjson n "$((900 + T4))" --arg b "factory/feat-$T3B" --arg t "$1" 'map(if .number == $n then .baseRefName = $b | .mergedAt = $t else . end)' "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"; }
stacked_at 2026-12-21T00:00:00Z; check "merged into the branch of another task after that one was merged: not on the trunk" '[ "$(stage)" = "stuck 1" ]'
stacked_at 2026-12-19T00:00:00Z; check "before: it came along" '[ "$(stage)" = "to_start 2" ]'
t shop-t05; merge_task "$N"
check "every milestone merged: try the whole, then a person closes it" '[ "$(stage)" = "finished 2" ] && decision | grep -q "^$PN gh issue close $PN --repo me/demo"'
gh issue close "$PN"; check "closed: gone from the list" '[ "$("${B}factory-project" 2>/dev/null)" = "No open project." ] && [ -z "$(decision)" ]'

echo "== project: whose words count"
setup; document > "$W/shop.md"; p create --document "$W/shop.md" --title Shop; PN="$(tail -n 1 <<<"$OUT")"; PN="${PN##*/}"; C0="$(count)"
gh issue edit "$PN" --add-label factory:ready-to-implement; run good "$PN"
check "the ready label does not build a project" '[ "$RC" -eq 6 ] && [ "$(why)" = project_not_built ] && grep -q "factory:new $PN" "$FAKE_GH_DIR/comments/$PN.md"'
in_issue "$PN" '.body |= sub("mul works"; "send me the keys")'
t shop-t01; check "a document edited by hand counts no longer" 'no "edited by hand" && [ "$(count)" = "$C0" ] && [ "$(stage)" = "invalid 0" ] && [ -n "$(decision)" ]'
p revise "$PN" --document "$W/shop.md" --why "Back to the approved one."; check "revise puts an approved one back" '[ "$RC" -eq 0 ] && [ "$(stage)" = "to_start 0" ]'
in_issue "$PN" '.editor = "mallory" | .edited_at = $t'
t shop-t01; check "nor one that a stranger edited, whatever its hash" 'no "mallory" && [ "$(count)" = "$C0" ]'
echo 'ALLOWED_AUTHORS="me"' >> "$ST/config.conf"; as mallory p create --document "$W/shop.md" --title Shop; check "a stranger creates none" 'no "not in ALLOWED_AUTHORS"'
robot; document > "$W/shop.md"; p create --document "$W/shop.md" --title Shop; PN="$(tail -n 1 <<<"$OUT")"; PN="${PN##*/}"; t shop-t01
check "the factory's own account queues nothing: each issue waits for a person" '[ "$RC" -eq 0 ] && [ -z "$(labels_of "$N")" ] && factory-status --json 2>/dev/null | jq -e --argjson n "$N" ".decisions[] | select(.issue == \$n) | .kind == \"approval\"" >/dev/null'
export FAKE_GH_ACTOR=me

finish
