#!/usr/bin/env bash
# weight: 110
# covers: src/lib/reviewers.ts src/run/review.ts src/run/findings.ts src/run/inputs.ts
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

echo "== reviewers: the verifier's findings are in the same store"
NOTE='\*\*An independent reviewer read this change\.\*\*'
setup; C="$FAKE_CLAUDE_DIR"; f important true null "" | verify_result 1; touch "$C/extra-commit-2"; go good
check "without REVIEWERS: rejected with one finding, which the agent answers by its number" 'accepted && [ "$(calls implementer) $(calls verifier)" = "2 2" ] && [ "$(rjq ".findings | map(\"\(.id) \(.reviewer) \(.answer)\") | join(\"; \")")" = "F1 verifier fixed" ] && grep -q "findings\.md" "$C/implementer-2.prompt" && grep -q "What I found is in the block below" "$C/implementer-2.prompt"'
check "the JSON block is not in the report" '! grep -q "new_evidence" "$C/implementer-2.prompt" && ! pr_body | grep -q "\"findings\""'
check "the next verifier gets the answer, and is told whose the findings are" 'grep -qx "Answer so far: fixed — done" "$C/verifier-2.findings" && grep -q "A verifier before you found problems" "$C/verifier-2.prompt" && ! grep -q "$NOTE" "$C/verifier-2.prompt"'
check "no section Reviewers for them, and no reviewer in the numbers" '! pr_body | grep -qx "## Reviewers" && [ "$("${B}factory-history" stats --json | jq -c .reviewers)" = "[]" ]'

setup; C="$FAKE_CLAUDE_DIR"; f important true null "" | verify_result 1; says_in reply-extra-2 "F1: fixed — I say so"; says_in reply-extra-3 "F1: declined — not a defect"; go good
check "fixed without a commit since the verdict is no answer" 'accepted && [ "$(rjq ".rounds | map(.categories | join(\" \")) | join(\",\")")" = ",findings_unanswered," ] && grep -q "Missing: F1\." "$C/implementer-3.prompt" && [ "$(answers)" = "F1 declined not a defect" ]'
setup; C="$FAKE_CLAUDE_DIR"; f important true null "" | verify_result 1; touch "$C/extra-commit-2"; says_in reply-extra-2 "F1: declined"; echo 'GATE_CMD_LINT="! grep -q \"extra 2\" src/math.js || [ -e \"$FAKE_CLAUDE_DIR/implementer-3.args\" ]"' >> "$ST/config.conf"; says_in reply-extra-3 "F1: fixed — in the commit before"; go good
check "a commit that failed the checks since the verdict counts: nobody judged it" 'accepted && [ "$(rjq ".rounds[1].categories | join(\" \")")" = "gates_red findings_unanswered" ] && [ "$(answers)" = "F1 fixed in the commit before" ]'

setup; C="$FAKE_CLAUDE_DIR"; says_in verify-result-1 "no JSON"; go good
check "its findings cannot be read: its report goes back, and nothing has to be answered" 'accepted && [ "$(calls implementer) $(calls verifier)" = "2 2" ] && [ "$(rjq "has(\"findings\")")" = false ] && grep -q "could not be read" <<<"$OUT" && grep -q "What I found is in the block below" "$C/implementer-2.prompt"'
setup; C="$FAKE_CLAUDE_DIR"; says_in verify-result-1 "$(printf '1. [important] x\n\n```json\n%s\n```\nFACTORY_VERIFY: verdict=accepted' "$(f important true null "" | jq -c '{findings: .}')")"; go good
check "accepted with a finding that has to be fixed: rejected" 'accepted && [ "$(rjq "[.rounds[].verdict] | join(\" \")")" = "rejected accepted" ]'
setup; C="$FAKE_CLAUDE_DIR"; says_in verify-result-1 "$(printf '1. [minor] x\n\n```json\n%s\n```\nFACTORY_VERIFY: verdict=rejected' "$(f minor true null "" | jq -c '{findings: .}')")"; go good
check "rejected without such a finding: rejected, with only its report" 'accepted && [ "$(rjq "[.rounds[].verdict] | join(\" \")")" = "rejected accepted" ] && [ "$(rjq "has(\"findings\")")" = false ]'

rv; f important true null "" | verify_result 1; touch "$C/extra-commit-2"; go good
check "a pass after a rejection finds nothing: the agent is not asked again" 'accepted && [ "$(calls codex) $(calls implementer) $(calls verifier)" = "1 2 2" ] && ! grep -q "to be answered" <<<"$OUT" && [ "$(rjq ".rounds | map(.turn) | join(\",\")")" = "build,build" ]'
rv; f important true null "" | result 1; f important true '"F1"' "" | verify_result 2; touch "$C/findings-nocommit-1"; says_in findings-reply-1 "F1: declined — why"; touch "$C/extra-commit-3"; says_in reply-extra-3 "F1: fixed — now"; go good
check "the verifier opens a declined finding of a reviewer again: it stays the reviewer's" 'accepted && [ "$(rjq ".findings | map(\"\(.id) \(.reviewer) \(.answer)\") | join(\"; \")")" = "F1 codex fixed" ] && [ "$(answers)" = "F1 fixed now" ] && [ "$(rjq ".rounds | map(.turn) | join(\",\")")" = "build,findings,build" ]'

setup; C="$FAKE_CLAUDE_DIR"; go reject-fail
check "handed back after a rejection: saved with the finding and the commit it was found in" '[ "$RC" -eq 6 ] && [ "$(jq -r ".[0] | \"\(.reviewer) \(.open)\"" "$ST/parked/1/findings.json")" = "verifier true" ] && [ "$(. "$ST/parked/1/state.env"; echo "$SAVED_JUDGED_SHA")" = "$(git rev-parse factory/feat-1)" ]'
ready_again 1; go good
check "the run that continues answers it" 'accepted && [ "$(answers)" = "F1 declined the spec does not ask for it" ]'

# What an earlier run left without an answer, in a review round without reviewers.
setup; C="$FAKE_CLAUDE_DIR"; go good
jq -n '[{id: "F1", reviewer: "verifier", pass: 1, severity: "important", introduced: true, in_task: false, path: "src/math.js", line: 2, title: "t", body: "b", evidence: "", asked: true, open: true, declines: 0, answer: null}]' > "$(last_run_dir)/findings.json"
next_second; add_review me review "Please document mul."; next_second; request_changes; go good
check "a review round: the agent is told of it at once, and answers it" '[ "$(rjq .outcome)" = pr_updated ] && grep -q "findings\.md" "$C/implementer-2.prompt" && [ "$(answers)" = "F1 fixed done" ] && [ "$(rjq ".rounds[0].categories | length")" = 0 ] && grep -qx "Answer so far: fixed — done" "$C/verifier-2.findings"'

finish
