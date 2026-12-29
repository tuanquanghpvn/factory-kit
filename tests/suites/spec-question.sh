#!/usr/bin/env bash
# weight: 280
# covers: src/lib/reviewers.ts src/run/findings.ts src/run/missing.ts prompts/partials/question-layout.md prompts/partials/verifier-findings.md
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# The approved task is the cause, or does not decide something: the human is asked, once.

Z="$(printf '\342\200\213')"   # what keeps GitHub from making a mention or a link of a text
# asks CALL [TEXT] < findings of f : this verdict of the verifier is a question, next to those findings.
asks() {
  local found; found="$(jq -s -c '{findings: (add // [])}')"
  printf '1. What I found is in the block below.\n\n%s\n%s\n%s\nFACTORY_QUESTION: begin\n%s\n- 4 (recommended): a text that is a number counts\n- an error\nFACTORY_QUESTION: end\nFACTORY_SUMMARY: begin\nTITLE: Multiply two numbers\n## What & why\nAdds mul.\n## Changes\n- src/math.js: mul\nFACTORY_SUMMARY: end\nFACTORY_VERIFY: verdict=spec_question\n' \
    '```json' "$found" '```' "${2:-What is mul of a text? See #12, ask @me.}" > "$C/verify-result-$1"
}
one() { f important true null "" | "$@"; }   # COMMAND... : with one finding that has to be answered
told() { jq -c --arg t "$1" --arg b "$2" '.[0] += {title: $t, body: $b}'; }   # TITLE BODY < finding of f
stopped() { [ "$RC" -eq 6 ] && [ "$(rjq .reason_category)" = spec_question ] && [ "$(labels_of 1)" = factory:needs-info ]; }
store() { jq -r 'map("\(.id) \(.reviewer) \(.human) \(.open)") | join("; ")' "$1/findings.json"; }   # FOLDER
saved() { store "$ST/parked/1"; }
here() { store "$(last_run_dir)"; }
answered() { next_second; say_on 1 "$1"; ready_again 1; }
updated() { [ "$RC" -eq 0 ] && [ "$(rjq .outcome)" = pr_updated ]; }
verified() { jq -e 'map(select(.number == 100))[0].labels // [] | map(.name) | index("factory:verified") != null' "$FAKE_GH_DIR/prs.json" >/dev/null; }
nothing_open() { ! pr_body | grep -q "Still open"; }
sent() { rjq '.sent_back | "\(.checks) \(.verifier) \(.reviewers)"'; }

echo "== a question about the spec: the verifier asks"
rv; asks 1 </dev/null; go good
check "handed back at once, and the reviewers do not read" 'stopped && [ "$(calls codex) $(calls implementer)" = "0 1" ] && [ "$(rjq ".rounds[0].verdict")" = spec_question ] && [ ! -e "$FAKE_GH_DIR/prs/body.md" ]'
check "the question is on the issue, with its options, and links to nothing" 'last_of 1 > "$W/said"; [ "$(sed -n "/factory-question:begin/,/factory-question:end/p" "$W/said" | grep -c "^> ")" = 3 ] && grep -qxF "> What is mul of a text? See #${Z}12, ask @${Z}me." "$W/said" && grep -qxF "> - 4 (recommended): a text that is a number counts" "$W/said" && ! grep -q "@me" "$W/said"'
check "it is saved as asked" '[ "$(saved)" = "F1 verifier asked false" ] && [ "$(. "$ST/parked/1/state.env"; echo "$PARKED_REASON")" = spec_question ]'
"${B}factory-batch" questions --json > "$W/q"
check "and listed with the others that wait" '[ "$(jq -r ".[0].reason_category" "$W/q")" = spec_question ] && jq -r ".[0].question" "$W/q" | grep -q "mul of a text"'
ready_again 1; go good 1
check "the label is back without an answer: refused" 'refused_ok 1 no_answer && [ "$(calls implementer)" = 1 ] && [ "$(saved)" = "F1 verifier asked false" ]'
echo 'AGENT_ANSWERS=sourced' >> "$ST/config.conf"; C0="$(n_comments 1)"; ans 1 --by-agent --source 'spec: Add `mul(a, b)` to src/math.js.' "4."
check "the agent in the conversation cannot answer it: nothing is posted" 'unchanged && grep -q "a person" <<<"$OUT"'
next_second; say_on 1 "$(printf '%s\n**Answered by the agent**\n\n%s\n**Source:** `spec`\n\n> Add mul.\n%s\n\nAn error.' '<!-- factory-agent-answer:v1 -->' '<!-- factory-source:begin -->' '<!-- factory-source:end -->')"; ready_again 1; go good 1
check "nor when its answer is on the issue already" 'refused_ok 1 no_answer && [ "$(saved)" = "F1 verifier asked false" ]'
answered "Count it: 4."; f important true '"F1"' "" | jq -c '.[0].in_task = true' | result 1; go good
check "the human answers: the same branch goes on to its pull request" 'accepted && [ "$(calls implementer) $(calls verifier) $(calls codex)" = "2 2 1" ] && grep -q "^You are continuing work" "$C/implementer-2.prompt" && grep -q "Count it: 4\." "$(last_run_dir)/guidance.md"'
check "a reviewer that says the same again stops nothing, and it is not listed as undecided" '[ "$(here)" = "F1 verifier settled false" ] && nothing_open && verified && ! pr_body | grep -q "For you to decide"'
check "the agent, the verifier and the reviewers know that it is settled" 'for p in implementer-2 verifier-2 codex-1; do grep -q "The human settled F1" "$C/$p.prompt" || exit 1; done; grep -q "^> the human.s answer on the issue" "$C/verifier-2.findings" && ! grep -q "{{" "$C"/*.prompt'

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

# The human has answered the first question, and the verifier asks again.
unblocked() { sed '/^FACTORY_QUESTION: begin/,/^FACTORY_QUESTION: end/d' "$C/verify-result-$1" > "$W/v" && mv "$W/v" "$C/verify-result-$1"; }   # CALL : its question only in the findings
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

echo "== a question about the spec: over the budget"
rv; echo 'MAX_COST_PER_RUN=0.40' >> "$ST/config.conf"; asks 1 </dev/null; go good
check "asked in the call that goes over it: still a question" 'stopped && [ "$(saved)" = "F1 verifier asked false" ]'
with_claude claude; echo 'MAX_COST_PER_RUN=0.60' >> "$ST/config.conf"; in_task important true null "" | claude_result 1; go good
check "the same for a reviewer" 'stopped && [ "$(saved)" = "F1 claude asked false" ]'

echo "== a question about the spec: in a review round"
# round TEXT [WHO] : the human comments and asks for changes, and the factory works on it.
round() { next_second; add_review "${2:-me}" comment "$1"; [ -z "${2:-}" ] || add_review me comment "Nothing from me."; next_second; request_changes; go good; }
first_part() { pr_body | awk 'on { print; exit } /^<!-- factory-summary:begin/ { on = 1 }'; }
still_asked() { updated && [ "$(here)" = "F1 verifier asked false; F2 codex null false" ] && section "Still open" | grep -q "mul of a text" && ! verified; }
rv; echo 'REVIEW_COMMENTS_FROM=everyone' >> "$ST/config.conf"; go good; asks 2 </dev/null; one result 2; H="$(head_of factory/feat-1)"; round "Please document mul."
check "the round goes on: what can be fixed is fixed, and it is pushed" 'updated && [ "$(head_of factory/feat-1)" != "$H" ] && [ "$(sent)" = "0 0 1" ] && [ "$(calls codex)" = 3 ] && [ "$(here)" = "F1 verifier asked false; F2 codex null false" ]'
check "the question stands first under Still open, whole, and links to nothing" '[ "$(first_part)" = "## Still open" ] && section "Still open" | sed -n 3p | grep -q "Waits for your answer" && section "Still open" | grep -qxF "> - 4 (recommended): a text that is a number counts" && section "Still open" | grep -qF "See #${Z}12, ask @${Z}me." && [ "$(rjq .open_findings)" = 1 ] && ! verified && pr_says | grep -q "mul of a text"'
check "the next judges are told that it waits" 'grep -q "F1 waits for the human" "$C/verifier-3.prompt" && grep -q "F1 waits for the human" "$C/codex-3.prompt"'
round "Something else."
check "a comment that does not answer it: still there" 'still_asked && grep -q "Only R1 can answer" "$(last_run_dir)/review.md"'
says_in review-settles "F1: settled by R1"; round "Make it an error." stranger
check "an answer of somebody who is not trusted settles nothing" 'still_asked && grep -q "Only R2 can answer" "$(last_run_dir)/review.md"'
says_in review-settles "F1: settled by R7"; round "Hm."
check "nor does one that is not there" 'still_asked'
says_in review-settles "F1: settled by R1"; EDITED_BY=stranger round "Make it an error."
check "nor the words of a trusted person that somebody else has edited" 'still_asked && grep -q "edited by .stranger." <<<"$OUT" && grep -q "No item here can answer" "$(last_run_dir)/review.md"'
round "Count it: 4."; rm "$C/review-settles"
check "a trusted comment that answers it: settled, with the human's words" 'updated && [ "$(here)" = "F1 verifier settled false; F2 codex null false" ] && nothing_open && verified && [ "$(rjq .open_findings)" = 0 ] && grep -qx "> Count it: 4\." "$C/verifier-$(calls verifier).findings" && grep -q "binding and wins over" "$(last_run_dir)/review.md"'
check "the answer on the pull request says which comment settled it" 'pr_says | tail -n 40 | grep -q "^- \*\*F1\*\* settled by \*\*R1\*\*"'
round "And sub."
check "the rounds after that know it too" 'updated && nothing_open && for p in implementer verifier codex; do grep -q "The human settled F1" "$C/$p-$(calls "$p").prompt" || exit 1; done && ! grep -q "can answer" "$(last_run_dir)/review.md"'
rv; go good; one asks 2; asks 3 </dev/null; round "Please document mul."
check "a question next to a finding: the finding goes back, the question is not listed twice" 'updated && [ "$(sent)" = "0 1 0" ] && [ "$(here)" = "F1 verifier null false; F2 verifier asked false" ] && section "How it was checked" | grep -q "has a question about the approved task" && ! section "How it was checked" | grep -q "accepted it\|rejected it"'

rv; go good; one asks 2; says_in review-settles "F2: settled by R1"; round "Please document mul."
check "a comment from before the question was asked cannot settle it" 'updated && [ "$(here)" = "F1 verifier null false; F2 verifier asked false" ] && section "Still open" | grep -q "mul of a text"'
# unreadable CALL : the findings of this verdict are not JSON.
unreadable() { sed 's/^{"findings".*/{"findings": [/' "$C/verify-result-$1" > "$W/v" && mv "$W/v" "$C/verify-result-$1"; }
rv; go good; asks 2 </dev/null; unreadable 2; round "Please document mul."
check "a question with findings that cannot be read sends nothing back" 'updated && [ "$(sent)" = "0 0 0" ] && [ "$(here)" = "F1 verifier asked false" ] && section "Still open" | grep -q "mul of a text" && [ "$(rjq .open_findings)" = null ]'
rv; go good; asks 2 </dev/null; unblocked 2; unreadable 2; one result 2; round "Please document mul."
check "nor one that is only in its report, which the agent does not get" 'updated && [ "$(sent)" = "0 0 1" ] && [ "$(here)" = "F1 verifier asked false; F2 codex null false" ] && ! grep -q "What I found is in the block below" "$C/implementer-3.prompt"'

echo "== a question about the spec: in a round of the steward"
sw; C="$FAKE_CLAUDE_DIR"; ci "$H" "unit tests" failure; steward; asks 1 </dev/null; go good
check "handed back with the question, and nothing is pushed" 'stopped && [ "$(head_of factory/feat-1)" = "$H" ] && last_of 1 | grep -q "mul of a text"'
# says TEXT : the human answers such a hand-back on the pull request, and the factory works on it.
says() { next_second; add_review me comment "$1"; next_second; gh issue edit 1 --remove-label factory:needs-info --add-label factory:changes-requested >/dev/null; go good; }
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
