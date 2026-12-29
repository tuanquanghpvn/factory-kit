#!/usr/bin/env bash
# weight: 240
# covers: src/run/summary.ts src/run/findings.ts src/run/pr.ts
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

one() { f important true null "" | "$@"; }   # COMMAND... : with one finding that has to be answered
no_rounds() { echo 'VERIFIER_ROUNDS=0' >> "$ST/config.conf"; }   # the verifier sends nothing back
first_part() { pr_body | awk 'on { print; exit } /^<!-- factory-summary:begin/ { on = 1 }'; }
opens_with_it() { [ "$(first_part)" = "## Still open" ]; }
nothing_open() { ! pr_body | grep -q "Still open"; }
verified() { jq -e 'map(select(.number == 100))[0].labels // [] | map(.name) | index("factory:verified") != null' "$FAKE_GH_DIR/prs.json" >/dev/null; }
is_open() { section "Still open" | grep -qxF -- "- $1"; }   # LINE
updated() { [ "$RC" -eq 0 ] && [ "$(rjq .outcome)" = pr_updated ]; }
review_round() { next_second; add_review me review "${1:-Please document mul.}"; next_second; request_changes; go good; }

echo "== still open: a draft pull request lists it"
rv; echo 'REVIEWER_ROUNDS=1' >> "$ST/config.conf"; one result 1
f critical true null "" | jq -c '.[0] += {title: "loses <b>data</b>.", body: "as in #12,\nask @me"}' | result 2; go good
check "what the reviewers found last: severity, place, what goes wrong and who found it" 'accepted && opens_with_it && is_open "F2 [critical] \`src/a.js:2\` (codex) loses &lt;b>data&lt;/b>: as in #$(printf "\342\200\213")12, ask @$(printf "\342\200\213")me" && ! is_open "F1 [important] \`src/a.js:2\` (codex) t: b"'
check "its number, no label factory:verified, and it is the human's turn" '[ "$(rjq .open_findings)" = 1 ] && ! verified && [ "$(labels_of 1)" = factory:awaiting-review ]'
check "the section Reviewers does not call it answered" 'section "Reviewers" | grep -q "^- .codex.: 2 passes, 1 finding fixed, 1 left open\." && section "Reviewers" | grep -q "^- F2 .*\. Left open$"'
check "the verifier did accept it, and that stands there" 'pr_body | grep -qx "FACTORY_VERIFY: verdict=accepted (fresh session, round 2)" && [ "$(rjq .rounds_to_accept)" = 1 ]'

rv; no_rounds; one verify_result 1; go good
check "rejected to the end: nowhere is it accepted" 'accepted && opens_with_it && is_open "F1 [important] \`src/a.js:2\` (verifier) t: b" && ! pr_body | grep -q "verdict=accepted\|accepted it" && pr_body | grep -qx "FACTORY_VERIFY: verdict=rejected (fresh session, round 1)" && section "How it was checked" | grep -q "rejected it: fresh session, round 1" && ! verified'
check "nor in the numbers" '[ "$(rjq "[.open_findings, .rounds_to_accept] | tostring")" = "[1,null]" ] && [ "$("${B}factory-stats" --no-live --json | jq -c "[.current.opened, .current.avg_rounds, .current.first_round_pct]")" = "[1,null,0]" ] && [ "$("${B}factory-history" stats --json | jq -c "[.opened_with_open_findings, .rounds.avg_to_accept]")" = "[1,null]" ] && "${B}factory-history" stats | grep -qx "PRs opened with something still open: 1"'
setup; C="$FAKE_CLAUDE_DIR"; no_rounds; says_in verify-result-1 "no JSON"; go good
check "its findings are no JSON: its report, and no number" 'accepted && opens_with_it && section "Still open" | grep -qx "> 1\. What I found is in the block below\." && [ "$(rjq "has(\"open_findings\"), .open_findings" | paste -sd " " -)" = "true null" ] && ! verified && [ "$("${B}factory-history" stats --json | jq .opened_with_open_findings)" = 1 ]'
setup; C="$FAKE_CLAUDE_DIR"; no_rounds; one verify_result 1; mkdir -p "$ST/prompts"
sed 's/^{{VERDICT_LINE}}$/FACTORY_VERIFY: verdict=accepted (fresh session, round {{ROUND}} of {{MAX_ROUNDS}})/' "$KIT_SRC/prompts/pr-body-feature.md" > "$ST/prompts/pr-body-feature.md"; go good
check "an older template of the data folder claims nothing else" 'accepted && grep -q "verdict=accepted" "$ST/prompts/pr-body-feature.md" && ! pr_body | grep -q "verdict=accepted\|round 1 of" && pr_body | grep -qx "FACTORY_VERIFY: verdict=rejected (fresh session, round 1)"'
rv; one result 1; FAKE_CODEX=fail FAKE_CODEX_CALL=2 go good
check "a reviewer that failed in the last pass is named" 'accepted && opens_with_it && is_open "\`codex\` last read \`$(rjq ".reviewers[0].sha[:12]")\` and not what came after it: usage limit reached." && [ "$(rjq .open_findings)" = 0 ]'

rv; echo 'REVIEWER_ROUNDS=1' >> "$ST/config.conf"; one result 1; f important true '"F1"' "still there" | result 2; go good
check "opened again: run.json has neither the old answer nor its reason" 'accepted && [ "$(answers)" = "F1 null null" ]'
setup; C="$FAKE_CLAUDE_DIR"; says_in verify-result-1 "$(printf 'Fine.\n\n```json\n{"findings": []}\n```\nFACTORY_SUMMARY: begin\nTITLE: Fill in a template\n## What & why\nFills in {{name}}.\n## Changes\n- a template, not {{RUN_ID}}\nFACTORY_SUMMARY: end\nFACTORY_VERIFY: verdict=accepted')"; go good
check "braces in the summary stay as they are, and nothing is filled in there" 'accepted && section "What & why" | grep -qxF "Fills in {{name}}." && section "Changes" | grep -qxF -- "- a template, not {{RUN_ID}}" && ! pr_body | grep -q "factory-summary -->"'

echo "== still open: a review round"
setup; C="$FAKE_CLAUDE_DIR"; go good
check "nothing open: no such section, and the label" 'accepted && nothing_open && verified && [ "$(rjq .open_findings)" = 0 ] && [ "$("${B}factory-history" stats --json | jq .opened_with_open_findings)" = 0 ]'
no_rounds; one verify_result 2; review_round
check "it leaves something open: the label goes, the description and the answer say it" 'updated && opens_with_it && ! verified && [ "$(rjq "[.open_findings, .rounds_to_accept] | tostring")" = "[1,null]" ] && pr_says | grep -qx "FACTORY_VERIFY: verdict=rejected (fresh session, round 1)" && ! pr_says | grep -q "verdict=accepted" && pr_says | grep -qx "## Still open"'
still_open() { "${B}factory-code-review" 100 --prepare 2>/dev/null | tail -n 1 | jq -r .still_open; }
check "a review by the human is told exactly that, although the description was replaced" '[ "$(still_open)" = "$(section "Still open")" ] && still_open | grep -q "^- F1 \[important\]"'
review_round "And sub."
check "the next one answers it: all of that is gone, and the label is back" 'updated && nothing_open && verified && [ -z "$(still_open)" ] && [ "$(rjq .open_findings)" = 0 ] && [ "$(answers)" = "F1 fixed done" ]'

rv; one result 1; says_in findings-reply-1 "F1: declined — why"; go good; f important true '"F1"' "" | result "$(($(calls codex) + 1))"; review_round
check "a reviewer that only repeats what is known from before found nothing new" 'updated && pr_says | grep -q "^- .codex.: 1 pass, nothing new\. Last saw"'

echo "== still open: a run that only finishes"
rv; no_rounds; one verify_result 1; unfinished_run; ready_again 1; go good
check "it does not add the label either" 'accepted && grep -q "is open already" <<<"$OUT" && ! verified && [ "$(rjq "[.open_findings, .rounds_to_accept] | tostring")" = "[1,null]" ]'
setup; C="$FAKE_CLAUDE_DIR"; unfinished_run; F="$(last_run_dir)/run.json"
jq 'del(.open_findings)' "$F" > "$W/old" && mv "$W/old" "$F"; ready_again 1; unfinished_run; ready_again 1; go good   # as an older kit wrote it
check "without the number the last verdict decides, also when it was stopped twice" 'accepted && verified && [ "$(rjq .rounds_to_accept)" = 1 ]'
setup; C="$FAKE_CLAUDE_DIR"; unfinished_run; rm "$(last_run_dir)/run.json"; ready_again 1; go good
check "a verdict that is not known here: the label stays as it is" 'accepted && grep -q "is not known here" <<<"$OUT" && ! grep -q -- "--remove-label factory:verified" "$FAKE_GH_DIR/prs/edits.log" && [ "$(rjq "has(\"open_findings\")")" = false ]'

echo "== still open: a round of the steward"
# known : what the run before left open.
known() { jq -n '[{id: "F1", reviewer: "verifier", pass: 1, severity: "important", introduced: true, in_task: false, path: "src/a.js", line: 2, title: "known", body: "b", evidence: "", asked: true, open: true, declines: 0, answer: null}]' > "$(last_run_dir)/findings.json"; }
round() { sw "$@"; C="$FAKE_CLAUDE_DIR"; known; ci "$H" "unit tests" failure; steward; }
repaired() { updated && [ "$(head_of factory/feat-1)" != "$H" ] && [ "$(calls implementer)" = 1 ] && is_open "F1 [important] \`src/a.js:2\` (verifier, an earlier run) $1: b" && [ "$(rjq .open_findings)" = 1 ] && ! verified; }
stopped() { [ "$RC" -eq 6 ] && [ "$(rjq .reason_category)" = rounds_exhausted ] && [ "$(head_of factory/feat-1)" = "$H" ] && [ "$(labels_of 1)" = factory:needs-info ] && verified; }
round; go good
check "what was open before is listed, and stops nothing" 'repaired known'
round; f important true '"F1"' "" | verify_result 1; go good
check "nor when the verifier only repeats it: nothing goes back, and the answer says rejected" 'repaired t && [ "$(calls verifier)" = 1 ] && pr_says | grep -qx "FACTORY_VERIFY: verdict=rejected (fresh session, round 1)" && ! pr_says | grep -q "verdict=accepted" && grep -q "is known" "$C/verifier-1.prompt"'
round REVIEWERS=codex; f important true '"F1"' "" | result 1; go good
check "nor a reviewer" 'repaired known && [ "$(calls codex)" = 1 ]'
round VERIFIER_ROUNDS=0; { f important true '"F1"' ""; f important true null ""; } | verify_result 1; go good
check "a new one beside it: handed back, and nothing is pushed" stopped
round VERIFIER_ROUNDS=0; says_in verify-result-1 "no JSON"; go good
check "a rejection whose findings cannot be read: the same" 'stopped && [ "$(calls verifier)" = 1 ] && last_of 1 | grep -q "What I found is in the block below"'
round REVIEWERS=codex REVIEWER_ROUNDS=1; one result 1; { f important true '"F1"' ""; f important true null ""; } | result 2; go good
check "a new one of a reviewer: the same, and only that one is named" 'stopped && [ "$(calls codex)" = 2 ] && last_of 1 | grep -q "F3 \[important\]" && ! last_of 1 | grep -q "F1 \[important\]"'

finish
