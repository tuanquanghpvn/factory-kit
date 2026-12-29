#!/usr/bin/env bash
# weight: 220
# covers: src/lib/reviewers.ts src/run/review.ts src/run/findings.ts prompts/review-change.md prompts/address-findings.md prompts/partials/review-*.md
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

echo "== reviewers: how often they are asked"
rv; echo 'REVIEWER_ROUNDS=1' >> "$ST/config.conf"; f important true null "" | result 1; go good
check "their rounds are used up: they read the whole change once more" 'accepted && [ "$(calls codex) $(calls implementer) $(calls verifier)" = "2 2 2" ] && grep -q "== 8b\.2 reviewers (pass 2): codex" <<<"$OUT" && grep -q "You still judge the whole change" "$C/codex-2.prompt"'
with_claude "codex claude"; echo 'REVIEWER_ROUNDS=1' >> "$ST/config.conf"; f important true null "" | claude_result 1; FAKE_CODEX=fail FAKE_CODEX_CALL=1 go good
check "one that failed reads all of the change in the last pass" 'accepted && [ "$(calls codex)" = 2 ] && [ "$(reviewed)" = "codex failed usage limit reached; claude reviewed null; codex reviewed null; claude reviewed null" ] && grep -q "You still judge the whole change" "$C/codex-2.prompt"'
rv; echo 'REVIEWER_ROUNDS=1' >> "$ST/config.conf"; for i in 1 2 3; do f important true null "" | result "$i"; done; go good
check "what that one finds is not patched: nothing is pushed that no reviewer read" 'accepted && [ "$(calls codex) $(calls implementer) $(calls verifier)" = "2 2 2" ] && [ "$(answers)" = "F1 fixed done; F2 null null" ] && [ "$(rjq ".head_sha == .reviewers[-1].sha")" = true ] && ! pr_body | grep -q "No reviewer has seen"'
rv; echo 'MAX_ROUNDS=1' >> "$ST/config.conf"; f important true null "" | result 1; go good
check "MAX_ROUNDS=1: an answer does not use it up" 'accepted && [ "$(calls codex) $(calls implementer)" = "2 2" ] && grep -q "fresh session, round 2)" "$FAKE_GH_DIR/prs/body.md"'
rv; echo 'MAX_ROUNDS=1' >> "$ST/config.conf"; f important true null "" | result 1; says_in findings-reply-1 "I looked at it."; go good
check "MAX_ROUNDS=1, never answered: handed back, so it always ends" '[ "$RC" -eq 6 ] && [ "$(rjq .reason_category)" = rounds_exhausted ] && [ "$(calls implementer)" = 2 ] && grep -q "Not accepted after 2 round" <<<"$(rjq .reason)"'

rv; f important true null "" | result 1; says_in findings-reply-1 "F1: declined — the spec asks for it"; touch "$C/findings-nocommit-1"; says_in reply-extra-3 "F1: fixed — now done"; touch "$C/extra-commit-3"; f critical true null "" | verify_result 2; go good
check "rejected by the verifier, then fixed: the latest answer counts" 'accepted && [ "$(answers)" = "F1 fixed now done; F2 fixed done" ] && grep -qx "Answer so far: fixed — now done" "$C/verifier-3.findings" && grep -q "A new line for a finding" "$C/implementer-3.prompt"'
check "its rounds" '[ "$(rjq "[.rounds_to_accept, (.rounds | map(.turn) | join(\",\"))] | join(\" \")")" = "2 build,findings,build" ]'

rv; f important true null "" | result 1; says_in findings-reply-1 $'F1: declined — the spec asks for it\nFACTORY_IMPLEMENT: status=blocked reason=needs a decision'; touch "$C/findings-nocommit-1"; go good
check "a reply that stops for the human: its answers are kept" '[ "$RC" -eq 6 ] && [ "$(rjq .reason_category)" = agent_blocked ] && [ "$(answers)" = "F1 declined the spec asks for it" ] && [ "$(rjq ".rounds[-1].turn")" = findings ]'

# The run that only finishes an open pull request counts the rounds the same way.
rv; f important true null "" | result 1; unfinished_run; ready_again 1; go good
check "a run that only finishes: no reviewer, the same number of rounds" 'accepted && grep -q "its pull request is open already" <<<"$OUT" && [ "$(calls codex)" = 2 ] && [ "$(rjq .rounds_to_accept)" = 1 ]'

finish
