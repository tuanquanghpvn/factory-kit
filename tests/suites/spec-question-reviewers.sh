#!/usr/bin/env bash
# weight: 280
# covers: src/lib/reviewers.ts src/run/findings.ts src/run/missing.ts prompts/partials/question-layout.md prompts/partials/verifier-findings.md tests/suites/lib/spec-question.sh
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/spec-question.sh
. "$(dirname "$0")/lib/spec-question.sh"

echo "== a question about the spec: the reviewers ask"
LAID=$'**What happens now**\nThe gift is gone.\n\n**Options**\n\n**A. Save both together (recommended)**\nBoth are there.\n\n**B. Wait**\nSlower.'
rv; in_task important true null "" | told "Save first?" "$LAID" | result 1; go good; last_of 1 > "$W/said"
check "laid out for a person: the decision first, each option on lines of its own, how to answer in steps" 'stopped && grep -q "^\*\*Factory needs your decision\.\*\*" "$W/said" && ! grep -q "What it needs from you" "$W/said" && grep -qxF "### Question F1: Save first?" "$W/said" && grep -A1 -xF "> **A. Save both together (recommended)**" "$W/said" | grep -qxF "> Both are there." && grep -qxF "> **B. Wait**" "$W/said" && grep -qxF "1. Comment on this issue: a letter, such as \`A\`, or your own words." "$W/said"'
rv; { in_task important true null "" | told "One?" "$LAID"; in_task important true null "" | told "Two?" "$LAID"; } | result 1; go good
check "two of them: an answer names the question" 'stopped && last_of 1 | grep -qF "such as \`F1: A, F2: B\`"'
rv; { in_task important true null "" | told "One" "- half up"; in_task critical true null "" | told "Two" "- an error"; one cat; } | result 1; go good
check "one question with both, the worst first; what the agent can fix waits, open" 'stopped && last_of 1 > "$W/said" && [ "$(grep -c "factory-question:begin" "$W/said")" = 1 ] && [ "$(grep "^### Question" "$W/said" | tr "\n" " ")" = "### Question F2: Two ### Question F1: One " ] && grep -q "^<sub>critical · found by codex" "$W/said" && grep -qx "> - half up" "$W/said" && grep -qx "> - an error" "$W/said" && [ "$(saved)" = "F1 codex asked false; F2 codex asked false; F3 codex null true" ]'
answered "Half up, and an error."; says_in reply-extra-2 "F3: fixed — done"; touch "$C/extra-commit-2"; f important true '"F1"' "" | told "Not half up" "b" | result 2; go good
check "the code does not do what was decided: that is a new finding, and is fixed" 'accepted && [ "$(here)" = "F1 codex settled false; F2 codex settled false; F3 codex null false; F4 codex null false" ] && [ "$(sent)" = "0 0 1" ] && nothing_open'
rv; in_task minor true null "" | result 1; go good
check "a minor one does not stop the run" 'accepted && nothing_open && verified'
rv; one result 1; f important true '"F1"' "" | jq -c '.[0] += {in_task: true, title: "Undecided"}' | result 2; go good
check "a finding that comes back, and now the task is the cause: asked" 'stopped && [ "$(saved)" = "F1 codex asked false" ] && last_of 1 | grep -q "Undecided"'
check "where the code was sent back before, they first ask whether the task decides it" '! grep -q "sent the code back" "$C/codex-1.prompt" && grep -q "src/a\.js.*sent the code back" "$C/codex-2.prompt"'

rv; in_task important true null "" | told "Undecided" "b" | verify_result 1; go good
check "a verifier that only marks a finding so asks too" 'stopped && [ "$(saved)" = "F1 verifier asked false" ] && last_of 1 | grep -q "Undecided"'
rv; asks 1 </dev/null; sed '/^FACTORY_QUESTION: begin/,/^FACTORY_QUESTION: end/d' "$C/verify-result-1" > "$W/v" && mv "$W/v" "$C/verify-result-1"; go good
check "one that forgets the block: its report is the question" 'stopped && last_of 1 | grep -q "^> 1\. What I found is in the block below"'
check "both judges are told when to ask, and the verifier how" 'grep -q "^FACTORY_VERIFY: verdict=spec_question" "$C/verifier-1.prompt" && grep -q "ask the human" "$C/verifier-1.prompt" && rv && go good && grep -q "two or three options" "$C/codex-1.prompt" && grep -qF "**What happens now**" "$C/codex-1.prompt" && grep -qF "**What happens now**" "$C/verifier-1.prompt"'

rv; asks 1 </dev/null; go good; answered "Count it: 4."; asks 2 </dev/null; go good
check "a settled question, word for word: not asked again, but no acceptance" 'accepted && [ "$(here)" = "F1 verifier settled false" ] && [ "$(sent)" = "0 1 0" ] && [ "$(rjq "[.rounds[].verdict] | join(\" \")")" = "rejected accepted" ]'
check "the agent gets the question and what the human settled" 'grep -q "What is mul of a text" "$C/implementer-3.prompt" && grep -q "The human settled F1" "$C/implementer-3.prompt"'
rv; asks 1 </dev/null; go good; answered "Count it: 4."; in_task important true '"F1"' "" | told "Undecided" "in other words" | asks 2; unblocked 2; go good
check "the same with only its number" 'accepted && [ "$(here)" = "F1 verifier settled false" ] && [ "$(sent)" = "0 1 0" ]'
rv; asks 1 </dev/null; go good; answered "Count it: 4."; in_task important true '"F1"' "" | asks 2 "Is a text a number?"; go good
check "the same in other words, next to its number" 'accepted && [ "$(here)" = "F1 verifier settled false" ] && [ "$(sent)" = "0 1 0" ] && grep -q "Is a text a number" "$C/implementer-3.prompt"'
rv; echo 'VERIFIER_ROUNDS=1' >> "$ST/config.conf"; asks 1 </dev/null; go good; answered "Count it: 4."; asks 2 </dev/null; asks 3 </dev/null; go good
check "asked for ever: VERIFIER_ROUNDS ends it, and the pull request says so" 'accepted && [ "$(sent)" = "0 1 0" ] && section "Still open" | grep -q "The verifier rejected this change" && ! verified'
rv; asks 1 </dev/null; go good; answered "Count it: 4."; in_task important true null "" | told "Undecided" "another one" | asks 2; go good
check "a new question beside it is asked" 'stopped && [ "$(saved)" = "F1 verifier settled false; F2 verifier asked false" ] && last_of 1 | grep -q "another one"'

finish
