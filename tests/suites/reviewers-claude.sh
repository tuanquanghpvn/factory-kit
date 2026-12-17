#!/usr/bin/env bash
# weight: 47
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

echo "== reviewers: claude"
# with_claude REVIEWERS : a world with these reviewers.
with_claude() { rv; echo "REVIEWERS=\"$1\"" >> "$ST/config.conf"; }
claude_result() { jq -c '{findings: .}' > "$C/review-result-$1"; }   # CALL < findings of f
saved() { (. "$ST/parked/1/state.env"; [ "$PARKED_REASON" = "$1" ] && [ "$PARKED_SESSION" = sess-fake ]) && grep -q "^Changed src/math\.js" "$ST/parked/1/summary.md"; }   # CATEGORY : with the author's own session and summary

with_claude claude; f important true null "" | claude_result 1; go good
check "one finding, fixed: reviewed again, then accepted" 'accepted && [ "$(calls reviewer) $(calls implementer) $(calls codex)" = "2 2 0" ] && [ "$(answers)" = "F1 fixed done" ] && [ "$(reviewed)" = "claude reviewed null; claude reviewed null" ]'
check "a new session each pass, with the verifier's settings and the prompt of every reviewer" '! grep -q -- "--resume" "$C"/reviewer-*.args && grep -q "verifier-settings\.json" "$C/reviewer-2.args" && cmp -s "$C/reviewer-2.prompt" "$(last_run_dir)/reviewers/2/prompt.md"'
check "the author goes on in its own session" 'grep -q -- "--resume sess-fake" "$C/implementer-2.args"'
check "its calls are in run.json with their cost and transcript" '[ "$(rjq ".claude.calls | map(select(.role == \"reviewer\") | \"\(.session) \(.ok) \(.cost_usd) \(.transcript)\") | join(\"; \")")" = "sess-review true 0.25 reviewer-1.stream.jsonl.gz; sess-review true 0.25 reviewer-2.stream.jsonl.gz" ] && [ -s "$(last_run_dir)/reviewer-2.stream.jsonl.gz" ] && [ "$(rjq .claude.cost_usd)" = 1.25 ]'

# another_run : a new issue in the same world; LAST is the number of its call of the reviewer.
another_run() { local n; n="$(new_feature "Another $(calls reviewer)")"; go good "$n"; LAST="$(calls reviewer)"; }
echo 'VERIFY_MODEL=y' >> "$ST/config.conf"; says_in review-result-3 "Nothing to report: no rate limit, no quota."; another_run
check "the model of the verifier, when it has none of its own" 'grep -q -- "--model y" "$C/reviewer-$LAST.args"'
check "no valid result: failed, and what it says is no usage limit" 'accepted && [ "$(reviewed)" = "claude failed its result was not valid" ]'
echo 'REVIEWER_CLAUDE_MODEL=x' >> "$ST/config.conf"; another_run
check "its own model" 'accepted && grep -q -- "--model x" "$C/reviewer-$LAST.args" && grep -q -- "--model y" "$C/verifier-$(calls verifier).args"'
echo 'REVIEWER_TIMEOUT=2' >> "$ST/config.conf"; FAKE_SLEEP=20 FAKE_SLEEP_ROLE=reviewer another_run
check "it takes too long: ended, and the run goes on" 'accepted && [ "$(reviewed)" = "claude failed timed out after 2 s" ]'

with_claude "codex claude"; f important true null "" | result 1; f important true null "" | claude_result 1; go good
check "next to codex, each finds one: numbered in order, one turn answers both" 'accepted && [ "$(rjq ".findings | map(\"\(.id) \(.reviewer) \(.answer)\") | join(\"; \")")" = "F1 codex fixed; F2 claude fixed" ] && [ "$(calls implementer) $(calls codex) $(calls reviewer)" = "2 2 2" ]'

with_claude "codex claude"; f important true null "" | result 1; go review-limit
check "at its usage limit: the issue waits for the reset with its work saved" '[ "$RC" -eq 7 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && [ "$(rjq .reason_category)" = usage_limit ] && saved usage_limit && [ "$(calls verifier)" = 0 ]'
check "what codex found in that pass is kept" '[ "$(jq -r "map(\"\(.id) \(.reviewer)\") | join(\"; \")" "$(last_run_dir)/findings.json")" = "F1 codex" ] && [ "$(rjq ".findings | length")" = 1 ] && [ "$(reviewed)" = "codex reviewed null; claude failed Claude AI usage limit reached|1999999999" ]'

with_claude claude; echo 'MAX_COST_PER_RUN=0.4' >> "$ST/config.conf"; go good
check "its cost counts: over the budget after the pass, handed back" '[ "$RC" -eq 6 ] && [ "$(rjq .reason_category)" = budget_exceeded ] && [ "$(reviewed)" = "claude reviewed null" ] && saved budget_exceeded && [ "$(calls reviewer) $(calls verifier)" = "1 0" ]'

finish
