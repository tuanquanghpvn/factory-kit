#!/usr/bin/env bash
# weight: 280
# covers: src/lib/reviewers.ts src/run/findings.ts src/run/missing.ts prompts/partials/question-layout.md prompts/partials/verifier-findings.md tests/suites/lib/spec-question.sh
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/spec-question.sh
. "$(dirname "$0")/lib/spec-question.sh"

echo "== a question about the spec: in a round of the steward"
sw; C="$FAKE_CLAUDE_DIR"; ci "$H" "unit tests" failure; steward; asks 1 </dev/null; go good
check "handed back with the question, and nothing is pushed" 'stopped && [ "$(head_of factory/feat-1)" = "$H" ] && last_of 1 | grep -q "mul of a text"'
# once_more : the human only puts the pull request back, and the steward tries the same commit again.
once_more() { next_second; gh issue edit 1 --remove-label factory:needs-info --add-label factory:awaiting-review >/dev/null; steward 100; go good; }
# asked_by_steward : a world in which a round of the steward ended with a question.
asked_by_steward() { sw; C="$FAKE_CLAUDE_DIR"; ci "$H" "unit tests" failure; steward; asks 1 </dev/null; go good; }
Q1="$(last_run_dir)"; says_in review-settles "F1: settled by R1"; asks 2 </dev/null; says "Count it: 4."; rm "$C/review-settles"
check "a trusted comment settles it in the next round, which does not ask again" 'updated && [ "$(here)" = "F1 verifier settled false" ] && [ "$(sent)" = "0 1 0" ] && nothing_open && verified && grep -q "Only R1 can answer" "$(last_run_dir)/review.md" && grep -qx "> Count it: 4\." "$C/verifier-2.findings"'
round "And sub."
check "nor do the rounds after that, which know the answer" 'updated && [ "$(here)" = "F1 verifier settled false" ] && nothing_open && ! grep -q "can answer" "$(last_run_dir)/review.md" && grep -q "The human settled F1" "$C/implementer-$(calls implementer).prompt"'
H="$(head_of factory/feat-1)"; ci "$H" "unit tests" failure; steward; go good
check "a round of the steward tells its agent what is settled" 'updated && [ "$(rjq .steward.kind)" = ci ] && grep -q "The human settled F1" "$C/implementer-$(calls implementer).prompt" && ! grep -q "{{" "$C"/*.prompt'
for d in "$ST"/runs/*; do [ "$d" = "$Q1" ] || rm -f "$d/findings.json"; done; round "And div."
check "what is settled does not come back when only the round that asked still has its findings" '[ -f "$Q1/findings.json" ] && updated && nothing_open && ! grep -q "can answer" "$(last_run_dir)/review.md"'
asked_by_steward; says "Hm."
check "a comment that does not answer it: the question is in the pull request" 'updated && [ "$(here)" = "F1 verifier asked false" ] && section "Still open" | grep -q "mul of a text" && ! verified'
asked_by_steward; asks 2 "Is mul of nothing 0?" </dev/null; once_more
check "the steward asks something else the next time" 'stopped && [ "$(here)" = "F1 verifier asked false; F2 verifier asked false" ] && ! last_of 1 | grep -q "mul of a text"'
says "Hm."
check "both questions wait, each once" 'updated && [ "$(here)" = "F1 verifier asked false; F2 verifier asked false" ] && section "Still open" | grep -q "mul of a text" && section "Still open" | grep -q "mul of nothing"'
asked_by_steward; asks 2 </dev/null; once_more
check "it does not hand back twice with the same question: the repair goes in, and the question is in the pull request" 'updated && [ "$(here)" = "F1 verifier asked false" ] && [ "$(section "Still open" | grep -c "mul of a text")" = 1 ]'
asked_by_steward; rm "$(last_run_dir)/findings.json"; says "Hm."
check "the findings of that round are not on this machine: the next one works without" 'updated && nothing_open && ! grep -q "can answer" "$(last_run_dir)/review.md"'
# known_open : a pull request with F1, which nobody has answered, and a check that fails.
known_open() { setup; C="$FAKE_CLAUDE_DIR"; printf '%s\n' STEWARD=true VERIFIER_ROUNDS=0 >> "$ST/config.conf"; one verify_result 1; go good; next_second; H="$(head_of factory/feat-1)"; ci "$H" "unit tests" failure; }
known_open; steward; { f important true null "" | told "Dropped" "of dropped work"; in_task important true null "" | told "Undecided" "c"; } | verify_result 2; go good
check "a question of the steward next to what was open and what it found itself" 'stopped && [ "$(here)" = "F1 verifier null true; F2 verifier null true; F3 verifier asked false" ] && ! grep -q "must be answered in this reply" "$C/implementer-2.prompt"'
says_in review-settles "F2: settled by R1"; says "Half up."
check "only the question goes along, with the next free number; what was open is answered" 'updated && [ "$(here)" = "F1 verifier null false; F2 verifier settled false" ] && nothing_open'
known_open; steward; in_task important true '"F1"' "" | told "Undecided" "c" | verify_result 2; go good; says_in review-settles "F1: settled by R1"; says "Half up."
check "a known finding that became the question stays one finding" 'updated && [ "$(here)" = "F1 verifier settled false" ] && nothing_open'
sw REVIEWERS=codex; C="$FAKE_CLAUDE_DIR"; ci "$H" "unit tests" failure; steward; in_task important true null "" | told "Undecided" "- half up" | result "$(($(calls codex) + 1))"; go good
check "the same when a reviewer asks" 'stopped && [ "$(head_of factory/feat-1)" = "$H" ] && last_of 1 | grep -qx "> - half up"'

finish
