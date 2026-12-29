#!/usr/bin/env bash
# weight: 105
# covers: src/run/build.ts src/run/send-back.ts src/run/review.ts src/run/findings.ts prompts/revise.md prompts/address-findings.md prompts/partials/severities.md prompts/partials/verifier-findings.md tests/suites/lib/loop-order.sh
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/loop-order.sh
. "$(dirname "$0")/lib/loop-order.sh"

echo "== the loop: the verifier judges first, the reviewers read last"
rv; go good
check "nothing found: the verifier, then the reviewers, once each" 'accepted && [ "$(calls verifier) $(calls codex)" = "1 1" ] && [[ "$(steps)" == *"8.1 8a.1 9.1 8b.1 "* ]] && [ "$(sent)" = "0 0 0" ] && [ "$(by)" = - ]'
rv; one result 1; go good
check "a reviewer's finding, fixed: judged and read again, and that commit is pushed" 'accepted && [ "$(calls verifier) $(calls codex) $(calls implementer)" = "2 2 2" ] && pushed_was_read && [ "$(sent)" = "0 0 1" ] && [ "$(by)" = "- reviewers" ]'
rv; touch "$C/extra-commit-2"; go reject-once
check "the agent is told to fix the cause and its repeats in this change" 'grep -q "look for the same mistake in the rest of this change" "$C/implementer-2.prompt" && ! grep -q "Fix exactly what is named" "$C/implementer-2.prompt" && ! grep -q "{{" "$C/implementer-2.prompt"'
check "no reviewer reads a commit that the verifier rejected" 'accepted && [ "$(calls codex) $(calls verifier)" = "1 2" ] && pushed_was_read && [ "$(by)" = "- verifier" ]'
setup; C="$FAKE_CLAUDE_DIR"; go good
check "without reviewers the verifier is the last step" 'accepted && [[ "$(steps)" == *"8a.1 9.1 "* ]] && ! grep -q "8b\." <<<"$OUT"'
rv; one result 1; says_in findings-reply-1 "F1: declined — the spec asks for it"; touch "$C/findings-nocommit-1"; go good
check "all declined, no commit: the verifier judges the reason, nobody reads the same commit twice" 'accepted && [ "$(calls verifier) $(calls codex) $(calls implementer)" = "2 1 2" ] && grep -qx "Answer so far: declined — the spec asks for it" "$C/verifier-2.findings"'
rv; mkdir "$ST/reviewers"; echo 'echo broken; exit 1' > "$ST/reviewers/own.sh"; echo 'REVIEWERS="codex own"' >> "$ST/config.conf"
one result 1; says_in findings-reply-1 "F1: declined — the spec asks for it"; touch "$C/findings-nocommit-1"; go good
check "nor does one whose pass failed" 'accepted && [ "$(calls codex)" = 1 ] && [ "$(reviewed)" = "codex reviewed null; own failed broken" ]'

echo "== the loop: each limit"
rv; for i in 1 2 3 4 5; do one verify_result "$i"; touch "$C/extra-commit-$i"; done; go good
check "the verifier always rejects: after three times the reviewers read, and the pull request opens" 'accepted && [ "$(calls implementer) $(calls verifier) $(calls codex)" = "4 4 1" ] && [ "$(sent)" = "0 3 0" ] && pushed_was_read'
rv; for i in 1 2 3 4 5; do one result "$i"; done; go good
check "a reviewer always finds something: they read a fourth time, and nothing is changed after that" 'accepted && [ "$(calls implementer) $(calls codex)" = "4 4" ] && [ "$(sent)" = "0 0 3" ] && pushed_was_read && [ "$(jq -r "[.[] | select(.open) | .id] | join(\" \")" "$(last_run_dir)/findings.json")" = F4 ]'
rv; echo 'VERIFIER_ROUNDS=0' >> "$ST/config.conf"; one verify_result 1; go good
check "VERIFIER_ROUNDS=0: nothing goes back, not in the name of the reviewers either" 'accepted && [ "$(calls implementer) $(calls verifier) $(calls codex)" = "1 1 1" ] && [ "$(sent)" = "0 0 0" ] && [ "$(rjq ".rounds[0].verdict, .config.VERIFIER_ROUNDS" | tr "\n" " ")" = "rejected 0 " ]'
rv; echo 'GATE_CMD_LINT=false' >> "$ST/config.conf"; go good
check "a third failed check: handed back, no pull request" '[ "$RC" -eq 6 ] && [ "$(rjq .reason_category)" = rounds_exhausted ] && [ "$(calls implementer) $(calls verifier) $(calls codex)" = "3 0 0" ] && [ "$(sent)" = "3 0 0" ] && [ ! -e "$FAKE_GH_DIR/prs/body.md" ]'
rv; one verify_result 1; one result 1; one result 2; go good
check "each counts by itself, and the round goes on" 'accepted && grep -qF "== 7.4 implementer (round 4; sent back: checks 0/3, verifier 1/3, reviewers 2/3)" <<<"$OUT" && [ "$(by)" = "- verifier reviewers reviewers" ] && [ "$(rjq .rounds_to_accept)" = 2 ]'
setup; echo 'VERIFIER_ROUNDS=-1' >> "$ST/config.conf"; go good
check "a limit that is no number: refused before the claim, also without reviewers" '[ "$RC" -eq 5 ] && [ "$(labels_of 1)" = factory:ready-to-implement ] && grep -q "VERIFIER_ROUNDS must be a whole number of at least 0, not .-1." <<<"$OUT"'

finish
