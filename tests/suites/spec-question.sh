#!/usr/bin/env bash
# weight: 280
# covers: src/lib/reviewers.ts src/run/findings.ts src/run/missing.ts prompts/partials/question-layout.md prompts/partials/verifier-findings.md tests/suites/lib/spec-question.sh
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/spec-question.sh
. "$(dirname "$0")/lib/spec-question.sh"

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

echo "== a question about the spec: over the budget"
rv; echo 'MAX_COST_PER_RUN=0.40' >> "$ST/config.conf"; asks 1 </dev/null; go good
check "asked in the call that goes over it: still a question" 'stopped && [ "$(saved)" = "F1 verifier asked false" ]'
with_claude claude; echo 'MAX_COST_PER_RUN=0.60' >> "$ST/config.conf"; in_task important true null "" | claude_result 1; go good
check "the same for a reviewer" 'stopped && [ "$(saved)" = "F1 claude asked false" ]'

echo "== a question about the spec: in a review round"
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

finish
