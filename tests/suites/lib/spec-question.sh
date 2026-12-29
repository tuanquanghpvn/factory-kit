# shellcheck shell=bash disable=SC2034,SC2120,SC2154
# What the suites spec-question, spec-question-reviewers, spec-question-steward share.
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
# The human has answered the first question, and the verifier asks again.
unblocked() { sed '/^FACTORY_QUESTION: begin/,/^FACTORY_QUESTION: end/d' "$C/verify-result-$1" > "$W/v" && mv "$W/v" "$C/verify-result-$1"; }   # CALL : its question only in the findings
# round TEXT [WHO] : the human comments and asks for changes, and the factory works on it.
round() { next_second; add_review "${2:-me}" comment "$1"; [ -z "${2:-}" ] || add_review me comment "Nothing from me."; next_second; request_changes; go good; }
# says TEXT : the human answers such a hand-back on the pull request, and the factory works on it.
says() { next_second; add_review me comment "$1"; next_second; gh issue edit 1 --remove-label factory:needs-info --add-label factory:changes-requested >/dev/null; go good; }
