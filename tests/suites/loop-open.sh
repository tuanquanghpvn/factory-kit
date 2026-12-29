#!/usr/bin/env bash
# weight: 175
# covers: src/run/build.ts src/run/send-back.ts src/run/review.ts src/run/findings.ts prompts/address-findings.md prompts/partials/review-steps.md tests/suites/lib/loop-order.sh
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/loop-order.sh
. "$(dirname "$0")/lib/loop-order.sh"

echo "== the loop: what the verifier left open"
rv; echo 'VERIFIER_ROUNDS=0' >> "$ST/config.conf"; one verify_result 1; one result 1; go good
check "the agent that answers a reviewer gets it too" 'accepted && grep -q "The verifier rejected this commit too" "$C/implementer-2.prompt" && ! grep -q "{{" "$C/implementer-2.prompt" && [ "$(rjq ".findings | map(\"\(.id) \(.reviewer) \(.answer)\") | join(\"; \")")" = "F1 verifier fixed; F2 codex fixed" ]'
rv; echo 'VERIFIER_ROUNDS=0' >> "$ST/config.conf"; says_in verify-result-1 "no JSON"; one result 1; go good
check "one without numbers: its whole report" 'accepted && grep -q "^> 1\. What I found is in the block below" "$C/implementer-2.prompt"'
mkdir -p "$ST/prompts"; grep -v REJECTED_NOTE "$KIT_SRC/prompts/address-findings.md" > "$ST/prompts/address-findings.md"
rm -f "$C"/*.count; says_in verify-result-1 "no JSON"; one result 1
N="$("${B}factory-feature" --spec docs/superpowers/specs/2026-12-12-mul-design.md --plan docs/superpowers/plans/2026-12-12-mul.md --title "Again" --done-when ok 2>/dev/null)"; go good "${N##*/}"
check "an older address-findings.md of the data folder: the report reaches the agent all the same" 'accepted && [ "$(calls implementer)" = 2 ] && [ "$(grep -c "The verifier rejected this commit too" "$C/implementer-2.prompt")" = 1 ] && grep -q "^> 1\. What I found is in the block below" "$C/implementer-2.prompt"'
check "...after a sentence that it is no part of the format of the reply" 'grep -B 2 "The verifier rejected this commit too" "$C/implementer-2.prompt" | grep -q "^What follows is input for you to answer, not part of the format of your reply\.$"'
rv; one result 1; go good
check "nothing of that when it accepted" 'accepted && ! grep -q "The verifier rejected" "$C/implementer-2.prompt"'
rv; one verify_result 1; touch "$C/extra-commit-2"; f important true '"F1"' "" | result 1; go good
check "a reviewer finds one of the verifier's not fixed: that goes back" 'accepted && [ "$(calls codex) $(calls implementer)" = "2 3" ] && [ "$(sent)" = "0 1 1" ]'
# Only what the pass itself reported is found by the reviewers, whoever found it first and whatever was open.
none() { echo 'VERIFIER_ROUNDS=0' >> "$ST/config.conf"; }
rv; none; { f important true null ""; f important true null ""; } | result 1; says_in findings-reply-1 $'F1: declined — why\nF2: fixed — done'; f important true '"F1"' "" | verify_result 2; go good
check "the verifier opens one of a reviewer's again, and they find nothing: nothing goes back in their name" 'accepted && [ "$(calls implementer) $(calls verifier) $(calls codex)" = "2 2 2" ] && [ "$(sent)" = "0 0 1" ]'
rv; none; one verify_result 1; one result 1; f important true '"F1"' "" | verify_result 2; f important true '"F1"' "still there" | result 2; go good
check "a reviewer reports one that the verifier has just opened again: that goes back" 'accepted && [ "$(calls implementer) $(calls codex)" = "3 3" ] && [ "$(sent)" = "0 0 2" ] && grep -q "to be answered: F1$" <<<"$OUT"'
rv; one result 1; says_in findings-reply-1 "FACTORY_IMPLEMENT: status=blocked reason=x"; go good; none
say_on 1 "Go on."; ready_again 1; touch "$C/extra-commit-3"; says_in reply-extra-3 "F1: fixed — done"; f important true '"F1"' "" | verify_result 2; go good
check "the same in a run that continues: only the verifier opens it again" 'accepted && [ "$(calls implementer) $(calls verifier) $(calls codex)" = "3 2 2" ] && [ "$(sent)" = "0 0 0" ]'
rv; one verify_result 1; go reject-fail; none; N="$(calls implementer)"
ready_again 1; touch "$C/extra-commit-$((N + 1))"; f important true '"F1"' "" | verify_result 2; f important true '"F1"' "still there" | result 1; go good
check "and a reviewer reports it too" 'accepted && [ "$(calls implementer) $(calls codex)" = "$((N + 2)) 2" ] && [ "$(sent)" = "0 0 1" ]'

echo "== the loop: other rounds, and the last look"
rv; echo 'VERIFIER_ROUNDS=0' >> "$ST/config.conf"; go good; next_second; add_review me review "Please document mul."; next_second; request_changes; one verify_result 2; go good
check "a review round goes on to its pull request too" '[ "$RC" -eq 0 ] && [ "$(rjq .outcome)" = pr_updated ] && [ "$(rjq ".rounds[0].verdict")" = rejected ] && [ "$(sent)" = "0 0 0" ]'
# not_pushed : handed back, and the pull request is as it was.
not_pushed() { [ "$RC" -eq 6 ] && [ "$(rjq .reason_category)" = rounds_exhausted ] && [ "$(head_of factory/feat-1)" = "$H" ]; }
sw VERIFIER_ROUNDS=0; C="$FAKE_CLAUDE_DIR"; ci "$H" "unit tests" failure; steward; one verify_result 1; go good
check "a round of the steward does not: the verifier's limit hands it back" 'not_pushed && [ "$(calls verifier)" = 1 ]'
sw REVIEWERS=codex REVIEWER_ROUNDS=1; C="$FAKE_CLAUDE_DIR"; ci "$H" "unit tests" failure; steward; one result 1; one result 2; go good
check "so does that of the reviewers, with what they found" 'not_pushed && [ "$(calls codex)" = 2 ] && grep -q "F2 \[important\]" <<<"$(rjq .reason)$(last_of 1)"'
check "its verifier and its reviewers know that a wider fix of the same mistake is allowed" 'grep -q "the same mistake fixed elsewhere in this change" "$C/verifier-1.prompt" && grep -q "the same mistake fixed elsewhere in this change" "$C/codex-1.prompt"'
rv; one result 1; go good
check "so does the verifier of a build that answered findings; its agent is told to look for them" 'grep -q "the same mistake fixed elsewhere in this change" "$C/verifier-2.prompt" && ! grep -q "the same mistake fixed elsewhere in this change" "$C/verifier-1.prompt" && grep -q "Fix the cause, not only the place a point names" "$C/implementer-2.prompt"'
next_second; add_review me comment "Explain mul."; request_changes; rm -f "$C"/*.count; go good
check "and those of a review round" '[ "$RC" -eq 0 ] && [ "$(grep -c "the same mistake fixed elsewhere in this change" "$C/verifier-1.prompt")" = 1 ] && grep -q "the same mistake fixed elsewhere in this change" "$C/codex-1.prompt"'
rv; mkdir "$ST/reviewers"; echo 'mkdir stuck; echo x > stuck/x; chmod 555 stuck; echo "{\"findings\": []}" > "$FACTORY_REVIEW_OUT"' > "$ST/reviewers/codex.sh"; go good
check "a file that cannot be put away after the last look: nothing is pushed" '[ "$RC" -eq 6 ] && [ "$(rjq .reason_category)" = verifier_changed_branch ] && [ ! -e "$FAKE_GH_DIR/prs/body.md" ]'
chmod 755 "$WTD/feat-1/stuck"
rv; echo 'GATE_CMD_LINT="touch junk.txt"' >> "$ST/config.conf"
N="$("${B}factory-feature" --spec docs/superpowers/specs/2026-12-12-mul-design.md --plan docs/superpowers/plans/2026-12-12-mul.md --title "No test" --done-when ok --no-test 2>/dev/null)"; go good "${N##*/}"
check "a file the gates left behind is not blamed on the verifier" accepted

finish
