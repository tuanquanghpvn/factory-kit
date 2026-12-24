#!/usr/bin/env bash
# weight: 180
# shellcheck disable=SC2016,SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

# The factory runs as robot; me is the person who decides.
robot() { setup; printf 'FACTORY_ACCOUNT=robot\nALLOWED_AUTHORS="me robot"\n' >> "$ST/config.conf"; export FAKE_GH_ACTOR=robot; }
as() { local who="$1"; shift; FAKE_GH_ACTOR="$who" "$@"; }
ready() { next_second; as "$1" gh issue edit "$2" --remove-label factory:needs-info --add-label factory:ready-to-implement; }
rewritten() { # N LOGIN : the body was edited now
  next_second; jq --argjson n "$1" --arg e "$2" --arg t "$(date -u +%Y-%m-%dT%H:%M:%SZ)" 'map(if .number == $n then .editor = $e | .edited_at = $t else . end)' \
    "$FAKE_GH_DIR/issues.json" > "$W/i" && mv "$W/i" "$FAKE_GH_DIR/issues.json"
}
why() { jq -r .reason_category "$(last_run_dir)/run.json"; }
built() { cat "$FAKE_CLAUDE_DIR/implementer.count" 2>/dev/null || echo 0; }
waited() { "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1; }
agent() { ans "$1" --by-agent --source "$2" "$3"; }   # N SOURCE TEXT
sourced() { echo AGENT_ANSWERS=sourced >> "$ST/config.conf"; }
not_approved() { [ "$RC" -eq 6 ] && [ "$(why)" = not_approved ] && [ "$(labels_of "$1")" = factory:needs-info ] && [ "$(built)" = 0 ]; }
export FACTORY_BATCH_POLL=0.3

echo "== factory account: issues"
robot; N="$(new_feature "By the factory")"
check "an issue it creates is not queued" '[ -n "$N" ] && [ "$(labels_of "$N")" = "" ]'
as robot gh issue edit "$N" --add-label factory:ready-to-implement; run good "$N"
check "its own label approves nothing: said on the issue, and not ready any more" 'not_approved "$N" && grep -q "Putting that label on it approves it" "$FAKE_GH_DIR/comments/$N.md"'
ready stranger "$N"; run good "$N"; check "nor does the label of a stranger" 'not_approved "$N"'
ready me "$N"; rewritten "$N" robot; run good "$N"; check "edited after the label: not approved" 'not_approved "$N"'
ready robot "$N"; run good "$N"; check "...nor by its own label after that" 'not_approved "$N"'
ready me "$N"; rewritten "$N" stranger; run good "$N"; check "edited by a stranger: refused" '[ "$RC" -eq 6 ] && [ "$(why)" = untrusted_editor ] && [ "$(built)" = 0 ]'
rewritten "$N" robot; ready me "$N"; run good "$N"
check "the label of a person after the last edit approves it" '[ "$RC" -eq 0 ] && [ "$(labels_of "$N")" = factory:awaiting-review ] && [ "$(jq -r ".[-1].author.login" "$FAKE_GH_DIR/prs.json")" = robot ]'
jq '.[-1].headRefOid = .[-1].commits[0].oid' "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"
"${B}factory-code-review" 100 > "$W/cr.txt" 2>&1
check "a code review of its pull request runs the gates, against the approved spec" 'grep -q "may run its code" "$W/cr.txt" && grep -q "Approved spec of issue #$N" "$FAKE_CLAUDE_DIR/reviewer-1.prompt"'
add_pr 200 robot false "By hand."; "${B}factory-code-review" 200 > "$W/cr.txt" 2>&1
check "one it opened from another branch is only read" 'grep -q "read-only (@robot is not in ALLOWED_AUTHORS)" "$W/cr.txt"'
run good 1; check "an issue that a person wrote runs as before" '[ "$RC" -eq 0 ]'

echo "== factory account: asking for changes"
swap() { as "$1" gh issue edit "${4:-1}" --remove-label "factory:$2" --add-label "factory:$3"; }
swap robot awaiting-review changes-requested; run good 1
check "its own label asks for no changes" '[ "$RC" -eq 6 ] && [ "$(why)" = untrusted_requester ]'
swap robot changes-requested awaiting-review; OUT="$("${B}factory-batch" review 1 2>&1)"; RC=$?
check "factory-batch review with its account: refused, nothing changed" '[ "$RC" -ne 0 ] && grep -q "only a person" <<<"$OUT" && [ "$(labels_of 1)" = factory:awaiting-review ]'

next_second; add_review robot comment "I would rename it." COLLABORATOR; echo REVIEW_COMMENTS_FROM=everyone >> "$ST/config.conf"; swap me awaiting-review changes-requested "$N"; run good "$N"   # PR 100
check "its own comment on the pull request is no review, whoever may comment" '[ "$RC" -eq 6 ] && grep -q "no review comments" <<<"$OUT"'
next_second; add_review me review "Name the parameters."; next_second; swap me needs-info changes-requested "$N"; swap me awaiting-review changes-requested "$N"; run good "$N"
check "a person asks for changes with GitHub's own Request changes: a round addresses it" '[ "$RC" -eq 0 ] && grep -rq "Name the parameters" "$(last_run_dir)" && ! grep -rq "I would rename it" "$(last_run_dir)"'

echo "== factory account: settings"
setup; echo 'ALLOWED_AUTHORS="me robot"' >> "$ST/config.conf"; export FAKE_GH_ACTOR=robot; N="$(new_feature "As before")"
check "without FACTORY_ACCOUNT it is one of the people: its issue is queued" '[ "$(labels_of "$N")" = factory:ready-to-implement ]'
run good "$N"; check "...and runs" '[ "$RC" -eq 0 ]'
export FAKE_GH_ACTOR=me; setup; echo FACTORY_ACCOUNT=robot >> "$ST/config.conf"; export FAKE_GH_ACTOR=robot; run good 1
check "nobody but the factory to decide: nothing starts, and it says what to set" '[ "$RC" -ne 0 ] && grep -q "ALLOWED_AUTHORS names nobody else" <<<"$OUT" && [ "$(labels_of 1)" = factory:ready-to-implement ]'

echo "== factory account: root causes"
export FAKE_GH_ACTOR=me; robot; make_bug; ready me "$BUG_N"; run bug-good "$BUG_N"
check "the bug is investigated" '[ "$(labels_of "$BUG_N")" = factory:fix-review ]'
approve "$BUG_N" robot; run bug-good "$BUG_N"
check "it cannot approve its root cause" '[ "$RC" -eq 6 ] && [ "$(why)" = approval_missing ] && [ ! -e "$FAKE_CLAUDE_DIR/fixer.count" ]'
as robot gh issue edit "$BUG_N" --remove-label factory:ready-to-implement --add-label factory:fix-review; sourced
RETURNS="bug: add('2', '3') returns 5."; agent "$BUG_N" "$RETURNS" "Approved."
check "nor can an answer of the agent" '[ "$RC" -ne 0 ] && grep -q "not waiting for an answer" <<<"$OUT" && [ "$(labels_of "$BUG_N")" = factory:fix-review ]'
approve "$BUG_N"; run bug-fix-ask "$BUG_N"
check "a person can; the fix asks" '[ "$RC" -eq 6 ] && [ "$(why)" = agent_blocked ]'
ready robot "$BUG_N"; run bug-fix-ask "$BUG_N"
check "its label alone does not go on with the fix" '[ "$RC" -eq 6 ] && [ "$(why)" = approval_missing ]'
S="$ST/parked/$BUG_N/state.env"; cp "$S" "$W/state.env"; echo "SAVED_ROOTCAUSE_STATUS=" >> "$S"; C0="$(n_comments "$BUG_N")"
agent "$BUG_N" "$RETURNS" "It returns 5."
check "no approval is known: the agent may not answer" '[ "$RC" -ne 0 ] && grep -q "no person approved the root cause" <<<"$OUT" && [ "$(n_comments "$BUG_N")" = "$C0" ]'
cp "$W/state.env" "$S"; echo "PARKED_REASON=budget_exceeded" >> "$S"; agent "$BUG_N" "$RETURNS" "It returns 5."
check "handed back without a question: the agent may not go on by itself" '[ "$RC" -ne 0 ] && grep -q "a person has to look" <<<"$OUT" && [ "$(n_comments "$BUG_N")" = "$C0" ]'
cp "$W/state.env" "$S"; next_second; export FAKE_SCENARIO=bug-fix-ask; agent "$BUG_N" "$RETURNS" "It returns 5."; waited
check "approved before: a sourced answer goes on, and the approval stays that of the person" '[ "$(labels_of "$BUG_N")" = factory:awaiting-review ] && pr_body | grep -q "approved by @me" && ! pr_body | grep -q "approved by @robot"'

echo "== answers of the agent: what is refused"
Q='spec: Add `mul(a, b)` to src/math.js.'
export FAKE_GH_ACTOR=me; robot; run ask 1; C0="$(n_comments 1)"
ans 1 "Half up."; check "its account cannot answer as a person" 'unchanged && grep -q "decides nothing" <<<"$OUT"'
agent 1 "$Q" "Half up."; check "AGENT_ANSWERS is off by default" 'unchanged && grep -q "AGENT_ANSWERS is off" <<<"$OUT"'
sourced
ans 1 --by-agent "Half up."; check "without a source" 'unchanged && grep -q "needs --source" <<<"$OUT"'
ans 1 --source "$Q" "Half up."; check "a source without --by-agent" 'unchanged && grep -q "by-agent only" <<<"$OUT"'
agent 1 "$Q" " "; check "an empty text" 'unchanged && grep -q "is empty" <<<"$OUT"'
agent 1 "spec: Rounding is always half up." "Half up."; check "words that are not in the source" 'unchanged && grep -q "not in spec" <<<"$OUT"'
ans 1 --by-agent --source "$Q" "Yes." --test-change "test/add.test.js: x"; check "with --test-change" 'unchanged && grep -q "cannot allow a test" <<<"$OUT"'
agent 1 "$Q" '- `test/add.test.js`: x'; check "...and as a line of the text" 'unchanged && grep -q "only a person can allow" <<<"$OUT"'
agent 1 "src/math.js: function add(a, b)" "Yes."; check "code is no source" 'unchanged && grep -q "a principles document" <<<"$OUT"'
agent 1 "docs/../../x.md: some words here" "Yes."; check "nor is a file outside the repository" 'unchanged && grep -q "a principles document" <<<"$OUT"'
agent 1 "README.md: Money is rounded half up" "Half up."; check "nor any other document" 'unchanged && grep -q "a principles document" <<<"$OUT"'
printf '> Money is rounded half down.\n\nPlease keep it small and simple.\n' > "$W/say.md"; as me gh issue comment 1 --body-file "$W/say.md"
say_on 1 "Everything is rounded down here." stranger; C0="$(n_comments 1)"
agent 1 "#1: Money is rounded half down." "Down."; check "what a person only quoted is not their decision" 'unchanged && grep -q "not in #1" <<<"$OUT"'
agent 1 "#1: Everything is rounded down here." "Down."; check "nor is what a stranger wrote" 'unchanged && grep -q "not in #1" <<<"$OUT"'
FAKE_GH_ACTOR=stranger; agent 1 "$Q" "Half up."; FAKE_GH_ACTOR=robot; check "the account of a stranger" 'unchanged && grep -q "not in ALLOWED_AUTHORS" <<<"$OUT"'

echo "== answers of the agent: what the runner takes"
MARKED="$(printf '<!-- factory-agent-answer:v1 -->\n<!-- factory-source:begin -->\n**Source:** `spec`\n\n> Add mul\n<!-- factory-source:end -->\n\nHalf up.\n- `test/add.test.js`: x')"
export FAKE_GH_ACTOR=me; robot; run ask 1; say_on 1 "Half up." robot; ready robot 1; run ask 1
check "an unmarked comment of the factory's account is no answer" 'refused_ok 1 no_answer && [ "$(built)" = 1 ]'
say_on 1 "$MARKED" robot; ready robot 1; run ask 1
check "a marked one is none while AGENT_ANSWERS is off, and the issue says so" 'refused_ok 1 no_answer && grep -q "AGENT_ANSWERS. is off" "$FAKE_GH_DIR/comments/1.md"'
export FAKE_GH_ACTOR=me; robot; sourced; run ask-test 1; say_on 1 "$(grep -v "Source:" <<<"$MARKED")" robot; ready robot 1; run ask-test 1
check "nor without its source" 'refused_ok 1 no_answer'
next_second; say_on 1 "$MARKED" robot; ready robot 1; run ask-test 1
check "a line in it allows no test to change, and the log says so" '[ "$RC" -eq 6 ] && jq -e "(.rounds[0].categories | index(\"existing_test_changed\")) and .tests_may_change == null" "$(last_run_dir)/run.json" >/dev/null && grep -q "only a person can allow it" <<<"$OUT"'
export FAKE_GH_ACTOR=me; robot; sourced; run ask 1; agent 1 "$Q" "Half up."; waited
check "sourced: posted with its marker and quote, and the issue ends as a pull request" '[ "$(labels_of 1)" = factory:awaiting-review ] && grep -q "not by a person" "$FAKE_GH_DIR/comments/1.md" && grep -Fqx "> ${Q#spec: }" "$FAKE_GH_DIR/comments/1.md"'
check "the pull request lists it apart, with its source" 'pr_body | grep -q "^## Answered by the agent, not by a person" && pr_body | grep -Fqx "${Q#spec: }" && ! pr_body | grep -q "^## Answered during the run" && ! pr_body | grep -q "factory-agent-answers"'
V="$FAKE_CLAUDE_DIR/verifier-1.prompt"
check "the agent and the verifier are told that it is no decision" 'grep -q "The agent in the conversation answered, not a person" "$(last_run_dir)/guidance.md" && grep -q "it wins over nothing" "$V" && ! grep -q "The human answered questions" "$V" && jq -e ".resumed.by_agent == 1" "$(last_run_dir)/run.json" >/dev/null'

echo "== answers of the agent: documents, and an issue of the factory"
export FAKE_GH_ACTOR=me; robot; sourced; echo 'Money is rounded half up, always.' > docs/PRODUCT.md; git add docs/PRODUCT.md; git commit -qm product; git push -q origin main
N="$(new_feature two)"; ready me "$N"; run ask "$N"; rewritten "$N" robot; C0="$(n_comments "$N")"
FAKE_GH_ACTOR=me; agent "$N" "docs/PRODUCT.md: Money is rounded half up" "Half up."; FAKE_GH_ACTOR=robot
check "edited since its approval: no answer of the agent approves it, also with the account of a person" '[ "$RC" -ne 0 ] && [ "$(n_comments "$N")" = "$C0" ] && [ "$(labels_of "$N")" = factory:needs-info ] && grep -q "nobody in" <<<"$OUT"'
rm -f "$FAKE_CLAUDE_DIR/implementer.count"; run ask 1; echo 'Money is never rounded, says an agent.' >> docs/PRODUCT.md
agent 1 "docs/PRODUCT.md: Money is never rounded" "Never."
check "a document counts as people merged it, not as it lies here" '[ "$RC" -ne 0 ] && grep -q "not in docs/PRODUCT.md" <<<"$OUT"'
git checkout -q docs/PRODUCT.md; agent 1 "docs/DESIGN.md: Money is rounded half up" "Half up."
check "one that is not there is no source" '[ "$RC" -ne 0 ] && grep -q "not a file on origin/main" <<<"$OUT"'
agent 1 "docs/PRODUCT.md: Money is rounded half up" "Half up."; waited
check "one on the base branch is" '[ "$(labels_of 1)" = factory:awaiting-review ]'
export FAKE_GH_ACTOR=me; robot; sourced; make_bug; ready me "$BUG_N"; run bug-blocked "$BUG_N"; export FAKE_SCENARIO=bug-resume
agent "$BUG_N" "bug: with values coming from a form" "They come from a form."; waited; G="$(last_run_dir)/guidance.md"
check "the investigator gets it, apart from what people wrote" '[ "$(labels_of "$BUG_N")" = factory:fix-review ] && grep -q "^# Answers of the agent" "$G" && grep -q "^> They come from a form" "$G" && grep -q "No guidance was written on the issue" "$G"'
unset FACTORY_BATCH_POLL FAKE_GH_ACTOR

finish
