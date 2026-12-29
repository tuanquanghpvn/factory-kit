#!/usr/bin/env bash
# weight: 420
# covers: src/run/handback.ts src/run/worktree.ts src/run/inputs.ts src/lib/parked.ts src/run/end.ts
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

echo "== answers: hand-back saves the question and where the work stopped"
setup; run ask
PK="$ST/parked/1"; R1="$(basename "$(last_run_dir)")"
check "handed back with a saved state" '[ "$RC" -eq 6 ] && [ "$(labels_of 1)" = "factory:needs-info" ] && (. "$PK/state.env"; [ "$PARKED_PHASE" = feature ] && [ "$PARKED_RUN" = "$R1" ] && [ "$FIRST_RUN" = "$R1" ] && [ "$FIRST_AT" = "$PARKED_AT" ] && [ "$PARKED_REASON" = agent_blocked ] && [ "$PARKED_SESSION" = sess-fake ] && [ "$PARKED_SHA" = "$(git rev-parse factory/feat-1)" ] && [ "$SAVED_TRUNK" = main ] && git merge-base --is-ancestor "$SAVED_IMPL_BASE" "$PARKED_SHA" && [ "$SAVED_IMPL_BASE" != "$PARKED_SHA" ])'
check "the question is in the state, run.json and the comment, once, scrubbed, between markers" 'grep -q "half up (recommended)" "$PK/question.md" && jq -e ".question | test(\"half up\")" "$ST/runs/$R1/run.json" >/dev/null && C="$FAKE_GH_DIR/comments/1.md" && grep -Fxq "<!-- factory-question:begin -->" "$C" && [ "$(grep -c "Round half up" "$C")" = 1 ] && ! grep -q "ops@example.com" "$C" "$PK/question.md" && ! grep -q "FACTORY_QUESTION" "$C"'
check "the comment says how to go on, and release only to start over" 'C="$FAKE_GH_DIR/comments/1.md"; grep -q "continues from where it stopped" "$C" && grep -q "To start over instead: .factory release 1 --to ready" "$C" && ! grep -q "Retry after fixing the cause" "$C"'
check "the prompts ask for the block" 'grep -q "FACTORY_QUESTION: begin" "$FAKE_CLAUDE_DIR/implementer-1.prompt"'
check "the block is not shown in a code fence" '! grep -B1 "^FACTORY_QUESTION: begin" "$FAKE_CLAUDE_DIR/implementer-1.prompt" | grep -q "\`\`\`"'
REL_OUT="$(echo n | factory-release 1 2>&1)"
check "release says what is lost, then removes the state" 'grep -q "saved work" <<<"$REL_OUT" && [ -f "$PK/state.env" ] && factory-release 1 --yes >/dev/null 2>&1 && [ ! -e "$PK" ]'
setup; run blocked
check "without a block the reason is the question" 'grep -qx "rounding mode undecided" "$ST/parked/1/question.md"'
setup; run protected
check "a limit an answer cannot lift: the text says so" 'grep -q "An answer cannot allow this" "$FAKE_GH_DIR/comments/1.md" && [ -f "$ST/parked/1/state.env" ]'
setup; make_bug; run bug-blocked 2
check "an investigation saves its question too" '(. "$ST/bugs/2/investigation.env"; [ "$PARKED_PHASE" = investigate ] && [ -n "$PARKED_TREE" ] && [ -n "$FIRST_AT" ]) && grep -q "empty strings" "$ST/bugs/2/question.md" && grep -q "The investigation stopped" "$ST/bugs/2/reason.md"'
gh issue edit 2 --remove-label factory:needs-info --add-label factory:ready-to-implement; R1="$(basename "$(last_run_dir)")"; run api-error 2
check "handed back again: the first hand-back and the last summary are kept, the question is new" '(. "$ST/bugs/2/investigation.env"; [ "$FIRST_RUN" = "$R1" ] && [ "$PARKED_RUN" != "$R1" ] && [ "$PARKED_REASON" = claude_call_failed ]) && grep -q "Nothing to decide" "$ST/bugs/2/question.md" && grep -q "does not say what empty strings" "$ST/bugs/2/summary.md"'
setup; run ask-dirty
check "uncommitted changes are part of the saved state" '(worktree_print() { "$HERE/unit/ask" worktree-print "$1"; }; . "$ST/parked/1/state.env"; C="$(shasum -a 256 </dev/null | cut -d" " -f1)"; [ "$PARKED_TREE" != "$C" ] && [ "$(worktree_print "$WTD/feat-1")" = "$PARKED_TREE" ] && echo more >> "$WTD/feat-1/src/draft.js" && [ "$(worktree_print "$WTD/feat-1")" != "$PARKED_TREE" ] && rm "$WTD/feat-1/src/draft.js" && [ "$(worktree_print "$WTD/feat-1")" = "$C" ])'
"${B}factory-history" share "$W/share" >/dev/null 2>&1; "${B}factory-history" share "$W/share2" --with-text >/dev/null 2>&1
check "history share leaves the question out, unless --with-text" 'jq -e "has(\"question\") | not" "$W/share/repos/me__demo/runs.jsonl" >/dev/null && jq -e ".question | test(\"half up\")" "$W/share2/repos/me__demo/runs.jsonl" >/dev/null'
setup; make_bug; run bug-good 2
check "a posted root cause leaves no question behind" '[ ! -e "$ST/bugs/2/question.md" ] && [ ! -e "$ST/bugs/2/summary.md" ]'
approve 2; run api-error 2
check "a fix saves its state, measured from the investigated commit" '[ "$RC" -eq 6 ] && (. "$ST/bugs/2/state.env"; . "$ST/parked/2/state.env"; [ "$PARKED_PHASE" = fix ] && [ "$SAVED_IMPL_BASE" = "$INVESTIGATED_SHA" ] && [ "$PARKED_SESSION" = s ])'
setup; run ask-broken
check "a worktree that cannot be read saves nothing; the comment still shows what was asked" '[ "$RC" -eq 6 ] && [ ! -e "$ST/parked/1" ] && C="$FAKE_GH_DIR/comments/1.md" && grep -q "Retry after fixing the cause" "$C" && grep -q "half up (recommended)" "$C" && ! grep -q "factory-question" "$C"'
check "the news: an answer would not go on from there, so it points to the comment" 'jq -s -e "last | .what == \"it has a question for you\" and .you == \"read the last comment on the issue; it says how to go on\"" "$ST/news.jsonl" >/dev/null'
setup; mkdir -p "$ST/parked/1/question.md"; run ask
check "a question that cannot be written: no state either" '[ "$RC" -eq 6 ] && [ ! -e "$ST/parked/1/state.env" ] && grep -q "Retry after fixing the cause" "$FAKE_GH_DIR/comments/1.md"'
setup; make_bug; run bug-protected-plan 2
check "a proposed fix in protected paths: an answer cannot allow it either" '[ "$(jq -r .reason_category "$(last_run_dir)/run.json")" = "check:proposed_fix_protected" ] && grep -q "An answer cannot allow this" "$ST/bugs/2/question.md"'
setup; mkdir -p "$ST/parked/1"; echo old > "$ST/parked/1/question.md"; run verifier-dirty
check "a worktree that cannot be trusted saves nothing and drops what was saved" '[ "$RC" -eq 6 ] && [ ! -e "$ST/parked/1" ] && grep -q "Retry after fixing the cause" "$FAKE_GH_DIR/comments/1.md" && ! grep -q "factory-question" "$FAKE_GH_DIR/comments/1.md"'
setup; mkdir -p "$ST/parked/1"; echo old > "$ST/parked/1/question.md"; run good
check "an opened PR removes the saved state" '[ "$RC" -eq 0 ] && [ ! -e "$ST/parked/1" ]'
setup; export FAKE_SCENARIO=hang
perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV or die' -- "${B}factory-run" 1 > "$W/stop-run.log" 2>&1 &
STOP_PID=$!
for _ in $(seq 1 60); do grep -q sess-fake "$ST"/runs/*/implementer-1.stream.jsonl 2>/dev/null && break; sleep 0.5; done
kill -TERM -- "-$STOP_PID" 2>/dev/null; wait "$STOP_PID" 2>/dev/null
check "stopped inside its first call: the session comes from the stream" '(. "$ST/parked/1/state.env"; [ "$PARKED_REASON" = stopped_by_user ] && [ "$PARKED_SESSION" = sess-fake ])'

echo "== stopped during the hand-back: the label is still set"
setup; make_bug
export FAKE_SCENARIO=bug-good
FAKE_SLEEP=30 FAKE_SLEEP_ROLE=investigator FAKE_GH_SLOW_COMMENT=4 \
  perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV or die' -- "${B}factory-run" 2 > "$W/stop-run.log" 2>&1 &
STOP_PID=$!
for _ in $(seq 1 60); do [ -f "$FAKE_CLAUDE_DIR/investigator.count" ] && break; sleep 0.5; done
sleep 1; kill -TERM -- "-$STOP_PID" 2>/dev/null; sleep 1.5; kill -TERM -- "-$STOP_PID" 2>/dev/null
wait "$STOP_PID" 2>/dev/null
check "a second stop signal does not keep it in-progress" '[ "$(labels_of 2)" = "factory:needs-info" ]'
check "the run is in the history as stopped_by_user" '[ "$(jq -r "select(.issue == 2) | .reason_category" $ST/history/runs.jsonl | tail -n 1)" = stopped_by_user ]'

finish
