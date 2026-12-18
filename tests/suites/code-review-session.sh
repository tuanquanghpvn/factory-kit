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

finish
