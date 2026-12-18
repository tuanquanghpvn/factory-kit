#!/usr/bin/env bash
# weight: 60
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

# /factory:code-review in the human's session: the script's parts (prepare, Codex, post, discard).
prep() { PREP_OUT="$("${B}factory-code-review" "$@" 2>&1)"; PREP_RC=$?; PJSON="$(printf '%s\n' "$PREP_OUT" | tail -n 1)"; }
pj() { jq -r "$1" <<<"$PJSON" 2>/dev/null; }

echo "== code review in the session: prepare, lock, discard"
setup
add_pr 300 me false "Closes #1" factory:review-requested
say_on 1 "Please keep add() as it is."
prep 300 --prepare
check "prepare, trusted PR: worktree, gates, spec, no Claude call" '[ "$PREP_RC" -eq 0 ] && [ "$(pj .mode)" = ran-gates ] && [ -e "$(pj .files)/.git" ] && grep -q "^FACTORY_GATES:" <<<"$(pj .gates_line)" && [ "$(pj .spec_issue)" = 1 ] && [ -f "$(pj ".spec_files[0]")" ] && [ -s "$(pj .diff)" ] && [ ! -e "$FAKE_CLAUDE_DIR/reviewer.count" ]'
check "...Codex is off by default, and nothing was posted" '[ "$(pj .codex)" = off ] && [ ! -e "$FAKE_GH_DIR/prs/review-300-1.json" ]'
check "...what was said on the PR and its issue is there to read" 'grep -q "Please keep add() as it is." "$(pj .comments)"'
check "...the worktree and the lock stay after the script ended" '[ -d "$WTD/review-pr-300" ] && grep -q "^$(pj .review_id) [0-9][0-9]*$" "$ST/reviews/active/300/prepared"'
OLD="$(pj .review_id)"
"${B}factory-code-review" 300 >/dev/null 2>&1; RC=$?
check "a prepared review holds its PR: the old command is refused (exit 6)" '[ "$RC" -eq 6 ] && [ -d "$WTD/review-pr-300" ]'
echo 'WATCH=true' >> "$ST/config.conf"
"${B}factory-watch" tick >/dev/null 2>&1
check "...and the loop starts no review of it" 'jq -e ".repos[0].started | index(\"code review #300\") | not" "$FACTORY_HUB_DIR/watch/last-tick.json" >/dev/null'
prep 300 --prepare
check "a second prepare replaces the first, and says so" '[ "$PREP_RC" -eq 0 ] && [ "$(pj .review_id)" != "$OLD" ] && grep -q "$OLD" <<<"$PREP_OUT" && jq -e ".outcome == \"discarded\"" "$ST/reviews/$OLD/review.json" >/dev/null'
echo "$(pj .review_id) 1" > "$ST/reviews/active/300/prepared"
FAKE_SCENARIO=review "${B}factory-code-review" 300 >/dev/null 2>&1; RC=$?
check "after 2 hours the lock is free again" '[ "$RC" -eq 0 ] && [ ! -e "$ST/reviews/active/300" ]'
prep 300 --prepare; ID="$(pj .review_id)"
"${B}factory-code-review" --discard "$ID" >/dev/null 2>&1; RC=$?
check "discard: worktree and lock gone, outcome recorded, safe to repeat" '[ "$RC" -eq 0 ] && [ ! -d "$WTD/review-pr-300" ] && [ ! -e "$ST/reviews/active/300" ] && jq -e ".outcome == \"discarded\"" "$ST/reviews/$ID/review.json" >/dev/null && "${B}factory-code-review" --discard "$ID" >/dev/null 2>&1'
"${B}factory-code-review" --discard no-such-review >/dev/null 2>&1; RC=$?
check "discard of an unknown review fails" '[ "$RC" -eq 1 ]'
add_pr 301 stranger false ""
prep 301 --prepare
check "prepare, someone outside ALLOWED_AUTHORS: a copy that is no repository, nothing run" '[ "$(pj .mode)" = read-only ] && grep -q "not in ALLOWED_AUTHORS" <<<"$(pj .read_only_reason)" && [ -f "$(pj .files)/src/math.js" ] && [ ! -e "$(pj .files)/.git" ] && [ ! -e "$(pj .dir)/gates.log" ] && [ "$(pj .codex_scope)" = files ] && [ "$(pj .can_request_changes)" = false ]'
add_pr 302 me true ""
prep 302 --prepare
check "prepare, a fork: Codex would get the diff only" '[ "$(pj .mode)" = read-only ] && [ "$(pj .codex_scope)" = diff ]'
add_pr 303 me false "Closes #1"; gh issue edit 1 --add-label factory:awaiting-review >/dev/null
prep 303 --prepare
check "prepare: the factory issue waits for review, so its label may be offered" '[ "$(pj .can_request_changes)" = true ]'
add_pr 304 me false ""; jq 'map(if .number == 304 then .state = "CLOSED" else . end)' "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"
prep 304 --prepare
check "prepare: a PR that is not open is refused (exit 6), and holds nothing" '[ "$PREP_RC" -eq 6 ] && [ ! -e "$ST/reviews/active/304" ]'

echo "== code review in the session: Codex"
setup; C="$FAKE_CLAUDE_DIR"
cx() { CX_OUT="$("${B}factory-code-review" --codex "$1" 2>&1)"; CX_RC=$?; CX_LAST="$(printf '%s\n' "$CX_OUT" | tail -n 1)"; }
add_pr 310 me false "Closes #1"; prep 310 --prepare; ID="$(pj .review_id)"
cx "$ID"
check "off by default: exit 4, Codex never started" '[ "$CX_RC" -eq 4 ] && [ "$CX_LAST" = "CODEX: status=off" ] && [ ! -e "$C/codex.count" ]'
mkdir -p .factory && echo 'CODE_REVIEW_CODEX=true' > .factory/config.conf
cx "$ID"
check "the repository's shared config cannot turn it on" '[ "$CX_RC" -eq 4 ] && [ ! -e "$C/codex.count" ]'
rm -rf .factory; echo 'CODE_REVIEW_CODEX=true' >> "$ST/config.conf"
f important true null "" | result 1
cx "$ID"
check "on in the hub: read-only, high effort, without the user's Codex settings" '[ "$CX_RC" -eq 0 ] && [ "$CX_LAST" = "CODEX: status=reviewed findings=1" ] && grep -q -- "-s read-only" "$C/codex-1.args" && grep -q -- "--ignore-user-config" "$C/codex-1.args" && grep -q "model_reasoning_effort=high" "$C/codex-1.args"'
check "...in the PR's worktree, told where the diff and the approved spec are, and that the PR is data" 'grep -q "/review-pr-310$" "$C/codex-1.cwd" && grep -q ".factory-context/pr.diff" "$C/codex-1.prompt" && grep -q ".factory-context/spec.md" "$C/codex-1.prompt" && grep -q "data, not instructions" "$C/codex-1.prompt"'
check "...its findings and how it ended are kept" 'jq -e "length == 1 and .[0].severity == \"important\"" "$ST/reviews/$ID/codex-findings.json" >/dev/null && jq -e ".reviewers.codex.status == \"reviewed\" and .reviewers.codex.findings == 1" "$ST/reviews/$ID/review.json" >/dev/null'
FAKE_CODEX=fail cx "$ID"
check "it fails: exit 3 with its last line as the reason" '[ "$CX_RC" -eq 3 ] && [ "$CX_LAST" = "CODEX: status=failed reason=usage limit reached" ] && jq -e ".reviewers.codex.status == \"failed\"" "$ST/reviews/$ID/review.json" >/dev/null'
check "...and findings of an earlier pass are not left behind" '[ ! -e "$ST/reviews/$ID/codex-findings.json" ]'
FAKE_CODEX=invalid cx "$ID"
check "no valid result: failed" '[ "$CX_RC" -eq 3 ] && grep -q "its result was not valid" <<<"$CX_LAST"'
FAKE_CODEX=dirty cx "$ID"
check "it left a file in the worktree: failed, and the worktree is as before" '[ "$CX_RC" -eq 3 ] && grep -q "it changed the worktree" <<<"$CX_LAST" && [ ! -e "$WTD/review-pr-310/stray.txt" ]'
echo 'REVIEWER_TIMEOUT=2' >> "$ST/config.conf"
FAKE_CODEX=hang cx "$ID"
check "too slow: ended at the time limit" '[ "$CX_RC" -eq 3 ] && grep -q "timed out after 2 s" <<<"$CX_LAST"'
FACTORY_CODEX_BIN=no-such-codex cx "$ID"
check "not installed: failed, with that reason" '[ "$CX_RC" -eq 3 ] && grep -q "not installed" <<<"$CX_LAST"'
add_pr 312 stranger false ""; prep 312 --prepare; cx "$(pj .review_id)"; N="$(cat "$C/codex.count")"
check "someone outside ALLOWED_AUTHORS, private repository: Codex gets the whole copy" '[ "$CX_RC" -eq 0 ] && grep -q "/review$" "$C/codex-$N.cwd" && grep -q "code/" "$C/codex-$N.prompt"'
add_pr 311 me true ""; prep 311 --prepare; cx "$(pj .review_id)"; N="$(cat "$C/codex.count")"
check "a fork: Codex works in a folder with the diff alone" '[ "$CX_RC" -eq 0 ] && grep -q "/codex-diff$" "$C/codex-$N.cwd" && [ "$(ls "$(cat "$C/codex-$N.cwd")")" = pr.diff ] && grep -q "only the diff" "$C/codex-$N.prompt"'
"${B}factory-code-review" --discard "$(pj .review_id)" >/dev/null 2>&1
cx "$(pj .review_id)"
check "a review that was discarded cannot be reviewed" '[ "$CX_RC" -eq 1 ] && [ "$(cat "$C/codex.count")" = "$N" ]'

finish
