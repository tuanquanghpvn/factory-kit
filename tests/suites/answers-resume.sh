#!/usr/bin/env bash
# weight: 420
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
check "uncommitted changes are part of the saved state" '(. "$KIT_SRC/lib/common.sh"; . "$ST/parked/1/state.env"; C="$(printf "" | sha256_stdin)"; [ "$PARKED_TREE" != "$C" ] && [ "$(worktree_print "$WTD/feat-1")" = "$PARKED_TREE" ] && echo more >> "$WTD/feat-1/src/draft.js" && [ "$(worktree_print "$WTD/feat-1")" != "$PARKED_TREE" ] && rm "$WTD/feat-1/src/draft.js" && [ "$(worktree_print "$WTD/feat-1")" = "$C" ])'
check "a worktree git cannot read has no fingerprint: a failure, never the clean one" '(. "$KIT_SRC/lib/common.sh"; w="$WTD/feat-1"; no_print() { local o; if o="$(worktree_print "$w" 2>/dev/null)"; then return 1; fi; [ -z "$o" ]; }
  worktree_print "$w" >/dev/null || exit 1
  echo x >> "$w/src/math.js"; chmod 000 "$w/src/math.js"; no_print || exit 1; chmod 644 "$w/src/math.js"
  echo x > "$w/new.txt"; chmod 000 "$w/new.txt"; no_print || exit 1; rm -f "$w/new.txt"
  mkdir "$w/newdir"; echo x > "$w/newdir/f"; chmod 000 "$w/newdir"; no_print || exit 1; chmod 755 "$w/newdir"
  echo broken > "$(git -C "$w" rev-parse --git-dir)/index"; no_print)'
"${B}factory-history" share "$W/share" >/dev/null 2>&1; "${B}factory-history" share "$W/share2" --with-text >/dev/null 2>&1
check "history share leaves the question out, unless --with-text" 'jq -e "has(\"question\") | not" "$W/share/repos/me__demo/runs.jsonl" >/dev/null && jq -e ".question | test(\"half up\")" "$W/share2/repos/me__demo/runs.jsonl" >/dev/null'
setup; make_bug; run bug-good 2
check "a posted root cause leaves no question behind" '[ ! -e "$ST/bugs/2/question.md" ] && [ ! -e "$ST/bugs/2/summary.md" ]'
approve 2; run api-error 2
check "a fix saves its state, measured from the investigated commit" '[ "$RC" -eq 6 ] && (. "$ST/bugs/2/state.env"; . "$ST/parked/2/state.env"; [ "$PARKED_PHASE" = fix ] && [ "$SAVED_IMPL_BASE" = "$INVESTIGATED_SHA" ] && [ "$PARKED_SESSION" = s ])'
setup; run ask-broken
check "a worktree that cannot be read saves nothing; the comment still shows what was asked" '[ "$RC" -eq 6 ] && [ ! -e "$ST/parked/1" ] && C="$FAKE_GH_DIR/comments/1.md" && grep -q "Retry after fixing the cause" "$C" && grep -q "half up (recommended)" "$C" && ! grep -q "factory-question" "$C"'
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
check "the last complete question block wins, and is taken out of the reply" '(. "$KIT_SRC/lib/common.sh"; R="$(printf "a\nFACTORY_QUESTION: begin\none\nFACTORY_QUESTION: end\nb\nFACTORY_QUESTION: begin\ntwo\nFACTORY_QUESTION: end\n")"; [ "$(question_block <<<"$R")" = two ] && [ "$(without_question <<<"$R" | paste -sd, -)" = a,b ])'

echo "== answers: a feature continues where it stopped"
setup; run ask
IB="$(. "$ST/parked/1/state.env"; echo "$SAVED_IMPL_BASE")"; H1="$(git rev-parse factory/feat-1)"
say_on 1 "Round half up."; say_on 1 "Round down." stranger; ready_again 1
run ask
P="$FAKE_CLAUDE_DIR/implementer-2.prompt"; G="$(last_run_dir)/guidance.md"
check "same branch and worktree, saved session, PR opened, state gone" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = "factory:awaiting-review" ] && git merge-base --is-ancestor "$H1" factory/feat-1 && grep -q -- "--resume sess-fake" "$FAKE_CLAUDE_DIR/implementer-2.args" && [ ! -e "$ST/parked/1" ]'
check "claimed once, measured from the first base" '[ "$(git log --format=%s origin/main..factory/feat-1 | grep -c "^factory: claim")" = 1 ] && jq -r ".[0].body" "$FAKE_GH_DIR/prs.json" | grep -q "impl_base=$IB " && grep -q "PROVE_TEST: status=PROVEN" "$FAKE_GH_DIR/prs/body.md" && [ ! -e "$(last_run_dir)/baseline.log" ]'
check "the prompt stands on its own: inputs, rules, commits, question and answer" 'grep -q "2026-12-12-mul-design.md" "$P" && grep -q "protected paths" "$P" && grep -q "$(git log -1 --format=%s "$H1")" "$P" && grep -q "guidance.md" "$P" && grep -q "half up (recommended)" "$G" && grep -q "Round half up\." "$G" && ! grep -q "Round down" "$G"'
check "...and quotes the path of the gates" 'grep -Fq "bash \"$KIT_GATES\" full" "$P"'
check "run.json says what it continued" 'jq -e ".resumed.run != null and .resumed.answers == 1" "$(last_run_dir)/run.json" >/dev/null'
setup; run ask; say_on 1 "Half up."; ready_again 1; FAKE_NO_RESUME=1 run ask
check "a session that does not open: a fresh one gets the same prompt" '[ "$RC" -eq 0 ] && ! grep -q -- "--resume" "$FAKE_CLAUDE_DIR/implementer-3.args" && cmp -s "$FAKE_CLAUDE_DIR/implementer-2.prompt" "$FAKE_CLAUDE_DIR/implementer-3.prompt"'
setup; run ask; say_on 1 "Half up."; ready_again 1; run reject-once
check "a later round of a resumed run still names the answers" '[ "$RC" -eq 0 ] && grep -q "round 2 of" "$FAKE_CLAUDE_DIR/implementer-3.prompt" && grep -q "guidance.md" "$FAKE_CLAUDE_DIR/implementer-3.prompt"'
setup; run ask-dirty; say_on 1 "Half up."; ready_again 1; run ask-dirty
check "uncommitted changes survive" '[ "$RC" -eq 0 ] && [ -e "$FAKE_CLAUDE_DIR/draft-seen" ]'
setup; run ask-dirty; git worktree remove --force "$WTD/feat-1"; say_on 1 "Half up."; ready_again 1; run ask-dirty
check "a deleted worktree is made again; the log and the prompt say what was lost" '[ "$RC" -eq 0 ] && grep -q "uncommitted changes are lost" <<<"$OUT" && grep -q "uncommitted changes are lost" "$FAKE_CLAUDE_DIR/implementer-2.prompt"'
setup; run ask-twice; F1="$(. "$ST/parked/1/state.env"; echo "$FIRST_AT")"; next_second; say_on 1 "Half up."; ready_again 1; run ask-twice
check "stopped twice: the first hand-back's time is kept" '[ "$RC" -eq 6 ] && (. "$ST/parked/1/state.env"; [ "$FIRST_AT" = "$F1" ] && [ "$PARKED_AT" != "$F1" ])'
say_on 1 "Yes, for negatives too."; ready_again 1; run ask-twice
check "the second resume has both answers" '[ "$RC" -eq 0 ] && grep -q "Half up\." "$(last_run_dir)/guidance.md" && grep -q "negatives too" "$(last_run_dir)/guidance.md"'
setup; run ask
sed -i.bak "s/^PARKED_AT=.*/PARKED_AT=2099-01-01T00:00:00Z/; s/^FIRST_AT=.*/FIRST_AT=2099-01-01T00:00:00Z/" "$ST/parked/1/state.env"
say_on 1 "Half up."; ready_again 1; run ask
check "a clock ahead of GitHub's loses no answer" '[ "$RC" -eq 0 ] && grep -q "Half up\." "$(last_run_dir)/guidance.md"'
setup; run ask; say_on 1 "Half up."; ready_again 1; mkdir -p "$ST/bugs/1.lock"; run ask
check "someone else is resuming it: exit 4, nothing changed" '[ "$RC" -eq 4 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && [ -f "$ST/parked/1/state.env" ]'
rmdir "$ST/bugs/1.lock"; factory-release 1 --yes >/dev/null 2>&1; run good
check "after a release: from the start, without the old answers" '[ "$RC" -eq 0 ] && ! grep -q "This continues work" "$FAKE_CLAUDE_DIR/implementer-2.prompt"'
setup; run ask; say_on 1 "Half up."; ready_again 1; H1="$(git rev-parse factory/feat-1)"; run usage-limit
check "a usage limit while it continues: the work stays and the issue is ready" '[ "$RC" -eq 7 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && [ "$(git rev-parse factory/feat-1)" = "$H1" ] && [ -d "$WTD/feat-1" ] && (. "$ST/parked/1/state.env"; [ "$PARKED_REASON" = usage_limit ] && [ "$PARKED_SESSION" = sess-fake ] && [ "$FIRST_RUN" != "$PARKED_RUN" ])'
run ask
check "after the reset it continues with the same answer" '[ "$RC" -eq 0 ] && grep -q "Half up\." "$(last_run_dir)/guidance.md"'
setup; run ask-dirty; git worktree remove --force "$WTD/feat-1"; say_on 1 "Half up."; ready_again 1; echo 'SETUP_CMD="false"' >> "$ST/config.conf"; run ask-dirty
check "setup fails in the worktree made again: refused, no worktree left that looks like the saved one" '[ "$RC" -eq 6 ] && [ ! -e "$WTD/feat-1" ] && git show-ref --quiet refs/heads/factory/feat-1 && [ -f "$ST/parked/1/state.env" ] && [ "$(labels_of 1)" = "factory:needs-info" ]'
setup; run ask; say_on 1 "Half up."; git worktree remove --force "$WTD/feat-1"; git branch -qD factory/feat-1; ready_again 1; run ask
check "the branch is gone: refused on the issue, the state stays" '[ "$RC" -eq 6 ] && [ "$(labels_of 1)" = "factory:needs-info" ] && [ "$(jq -r .reason_category "$(last_run_dir)/run.json")" = branch_gone ] && grep -q "factory release 1" "$(last_run_dir)/refused.md" && grep -q "factory-resume-refused:v1" "$FAKE_GH_DIR/comments/1.md" && [ -f "$ST/parked/1/state.env" ]'
setup; echo "SPEC_IN_PR=false" >> "$ST/config.conf"; run ask; echo "SPEC_IN_PR=true" >> "$ST/config.conf"; say_on 1 "Half up."; ready_again 1; run ask
check "where spec and plan live is kept from the first run" '[ "$RC" -eq 0 ] && grep -q "\.factory-context/spec.md" "$FAKE_CLAUDE_DIR/implementer-2.prompt" && grep -q "live in issue #1" "$FAKE_GH_DIR/prs/body.md"'
setup; echo "MAX_ROUNDS=1" >> "$ST/config.conf"; run reject-once
check "out of rounds: the state keeps why, with the last findings" '[ "$(. "$ST/parked/1/state.env"; echo "$PARKED_REASON")" = rounds_exhausted ] && [ "$(grep -c "mul ignores the overflow case" "$ST/parked/1/reason.md")" = 1 ]'
ready_again 1; run api-error
check "a run that ends before its agent replied keeps those findings" '[ "$(. "$ST/parked/1/state.env"; echo "$PARKED_REASON")" = claude_call_failed ] && grep -q "mul ignores the overflow case" "$ST/parked/1/reason.md"'
ready_again 1; run reject-once; P="$(grep -l "This continues work" "$FAKE_CLAUDE_DIR"/implementer-*.prompt | tail -n 1)"
check "ready alone: the prompt names the hand-back, which has the last findings" '[ "$RC" -eq 0 ] && grep -q "\.factory-context/handback\.md" "$P" && grep -q "mul ignores the overflow case" "$(last_run_dir)/handback.md"'
check "neither the verifier nor the guidance gets them" '! grep -q "handback.md" "$FAKE_CLAUDE_DIR"/verifier-*.prompt && ! grep -q "overflow case" "$(last_run_dir)/guidance.md"'
check "the prompt has the TDD rule for subagents too" 'grep -q "the skill before the first change" "$P" && grep -q "implementer subagent to follow it too" "$P"'
setup; run reject-fail; C="$(. "$ST/parked/1/state.env"; echo "$PARKED_REASON")"; ready_again 1; run good; P="$(last_run_dir)/implementer-1.prompt.md"
check "a round is rejected, then the next call fails: resuming names both" '[ "$C" = claude_call_failed ] && [ "$RC" -eq 0 ] && grep -q "handback\.md" "$P" && grep -q "Authentication error" "$(last_run_dir)/handback.md" && grep -q "mul ignores the overflow case" "$(last_run_dir)/handback.md"'
setup; run leaky-ask; check "the saved reason is scrubbed" 'grep -q "stopped before rounding" "$ST/parked/1/reason.md" && ! grep -q "AKIAABCDEFGHIJKLMNOP" "$ST/parked/1/reason.md"'
setup; run ask-many; say_on 1 "Half up."; ready_again 1; run ask-many
check "a long commit list says how many older ones it leaves out" '[ "$RC" -eq 0 ] && grep -q "step 31$" "$FAKE_CLAUDE_DIR/implementer-2.prompt" && ! grep -q "rounding open" "$FAKE_CLAUDE_DIR/implementer-2.prompt" && grep -q "2 older commit(s) not shown" "$FAKE_CLAUDE_DIR/implementer-2.prompt"'
setup; run ask; say_on 1 "Half up."; ready_again 1
sed -i.bak "s/^PARKED_SESSION=.*/PARKED_SESSION=sess-dead/" "$ST/parked/1/state.env"; echo "MAX_COST_PER_RUN=0.10" >> "$ST/config.conf"; FAKE_NO_RESUME=1 run ask
check "over budget in the fresh session: that one is saved, not the dead one" '[ "$RC" -eq 6 ] && grep -q -- "--resume sess-dead" "$FAKE_CLAUDE_DIR/implementer-2.args" && (. "$ST/parked/1/state.env"; [ "$PARKED_REASON" = budget_exceeded ] && [ "$PARKED_SESSION" = sess-fake ])'
setup; run ask-dirty; rm -rf "$WTD/feat-1"; say_on 1 "Half up."; ready_again 1; run ask-dirty
check "a worktree folder deleted by hand, still listed by git, is made again" '[ "$RC" -eq 0 ] && grep -q "uncommitted changes are lost" <<<"$OUT"'
cat > "$W/q.json" <<'JSON'
{"comments":[
 {"author":{"login":"me"},"createdAt":"2026-01-01T00:00:00Z","body":"Too early."},
 {"author":{"login":"me"},"createdAt":"2026-01-01T00:00:05Z","body":"Same second, second."},
 {"author":{"login":"me"},"createdAt":"2026-01-01T00:00:02Z","body":"<!-- factory-park:v1 -->\nrun R1\n<!-- factory-question:begin -->\nComma?\n\n- yes\n<!-- factory-question:end -->\ntail"},
 {"author":{"login":"me"},"createdAt":"2026-01-01T00:00:05Z","body":"Same second, third."},
 {"author":{"login":"me"},"createdAt":"2026-01-01T00:00:03Z","body":"> Comma?\r\n>\r\n> - yes\r\n\r\n  Yes: \"{{TITLE}}\" `id` $(id)"},
 {"author":{"login":"me"},"createdAt":"2026-01-01T00:00:04Z","body":"> - yes\n\nthat one"},
 {"author":{"login":"stranger"},"createdAt":"2026-01-01T00:00:04Z","body":"<!-- factory-park:v1 -->\nrun R1\n<!-- factory-question:begin -->\nFake?\n<!-- factory-question:end -->"},
 {"author":{"login":"me"},"createdAt":"2026-01-01T00:00:04Z","body":" \n"},
 {"author":{"login":"me"},"createdAt":"2026-01-01T00:00:09Z","body":"Too late."}]}
JSON
check "answers in order, only the exact quoted question dropped, the human's words untouched, time limits" '(. "$KIT_SRC/lib/common.sh"; ALLOWED_AUTHORS=me; ME=me; A="$(issue_answers "$W/q.json" R1 2099-01-01T00:00:00Z 2026-01-01T00:00:08Z)"
  jq -e "map(.kind) == [\"question\", \"answer\", \"answer\", \"answer\", \"answer\"] and .[0].body == \"Comma?\n\n- yes\" and (.[2].body | startswith(\"> - yes\")) and .[3].body == \"Same second, second.\"" <<<"$A" >/dev/null && answers_md <<<"$A" | grep -Fxq "  Yes: \"{{TITLE}}\" \`id\` \$(id)" && [ "$(issue_answers "$W/q.json" "" 2099-01-01T00:00:00Z)" = "[]" ])'

echo "== answers: a resume that cannot go on is refused, and says so"
setup; run ask
check "a hand-back is back to the human" 'jq -e ".back_to_human == true" "$(last_run_dir)/run.json" >/dev/null'
ready_again 1; run ask --dry-run
check "a dry run says it and changes nothing" '[ "$RC" -eq 6 ] && [ "$(jq -r .reason_category "$(last_run_dir)/run.json")" = no_answer ] && jq -e ".back_to_human == null" "$(last_run_dir)/run.json" >/dev/null && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && ! grep -q "factory-resume-refused" "$FAKE_GH_DIR/comments/1.md" && [ ! -e "$ST/parked/1/refused" ]'
run ask
check "agent_blocked, ready but no answer: refused, the state stays" 'refused_ok 1 no_answer && [ -f "$ST/parked/1/state.env" ] && [ "$(cat "$FAKE_CLAUDE_DIR/implementer.count")" = 1 ]'
check "the refusal is next to the state, with its run and reason; no lock is left" 'F="$ST/parked/1/refused"; [ "$(sed -n 1p "$F")" = "$(basename "$(last_run_dir)")" ] && sed 1d "$F" | grep -q "Answer" && [ "$(jq -r .outcome "$(last_run_dir)/run.json")" = refused ] && [ ! -e "$ST/bugs/1.lock" ]'
say_on 1 "Half up." stranger; ready_again 1; run ask
check "an answer by someone not allowed is no answer" 'refused_ok 1 no_answer'
say_on 1 "Half up."; echo x > "$WTD/feat-1/stray.txt"; ready_again 1; run ask
check "a worktree changed since: refused, naming it" 'refused_ok 1 worktree_changed && grep -q "stray.txt" <<<"$OUT" && [ ! -e "$ST/bugs/1.lock" ]'
rm "$WTD/feat-1/stray.txt"; ready_again 1; run ask
check "cleaned up: the earlier answer still counts" '[ "$RC" -eq 0 ]'
setup; run protected; git -C "$WTD/feat-1" rm -rq .github; git -C "$WTD/feat-1" commit -qm "drop ci"; ready_again 1; run good
check "new commits by someone else are refused too" 'refused_ok 1 worktree_changed'
git worktree remove --force "$WTD/feat-1"; ready_again 1; run good
check "also when the worktree is gone: none is made" 'refused_ok 1 worktree_changed && [ ! -e "$WTD/feat-1" ]'
setup; run ask; say_on 1 "Half up."; echo broken > "$(git -C "$WTD/feat-1" rev-parse --git-dir)/index"; ready_again 1; run ask
check "a worktree git cannot read is refused, never passed" 'refused_ok 1 worktree_changed && [ "$(cat "$FAKE_CLAUDE_DIR/implementer.count")" = 1 ]'
check "the label is set before the comment is posted" '[ "$(grep -oE "^gh issue (edit|comment) 1 " "$FAKE_GH_DIR/calls.log" | tail -n 2 | paste -sd, -)" = "gh issue edit 1 ,gh issue comment 1 " ]'
setup; run ask; say_on 1 "Half up."; git -C "$WTD/feat-1" checkout -q -b elsewhere; ready_again 1; run ask
check "the worktree is on another branch at the same commit: refused" 'refused_ok 1 worktree_changed && grep -q "elsewhere" "$ST/parked/1/refused"'
git -C "$WTD/feat-1" checkout -q --detach; ready_again 1; run ask
check "so is a detached one" 'refused_ok 1 worktree_changed && [ "$(cat "$FAKE_CLAUDE_DIR/implementer.count")" = 1 ]'
git worktree remove --force "$WTD/feat-1"; git checkout -q factory/feat-1; ready_again 1; run ask
check "the branch is checked out in the main checkout: refused with git's words, no worktree, no lock" 'refused_ok 1 worktree_changed && grep -q "^fatal: .*factory/feat-1" "$FAKE_GH_DIR/comments/1.md" && grep -q "^fatal: .*factory/feat-1" "$ST/parked/1/refused" && [ ! -e "$WTD/feat-1" ] && [ ! -e "$ST/bugs/1.lock" ]'
git checkout -q main; cp "$ST/config.conf" "$W/config.bak"; ready_again 1
echo 'SETUP_CMD="echo boom; echo api_key=abcdef123456; false"' >> "$ST/config.conf"; run ask
check "setup fails in the worktree made again: the comment has the end of its output, scrubbed" 'refused_ok 1 setup_failed && C="$FAKE_GH_DIR/comments/1.md" && grep -qx "boom" "$C" && ! grep -q "abcdef123456" "$C" "$ST/parked/1/refused" "$(last_run_dir)/run.json" && [ ! -e "$WTD/feat-1" ]'
echo 'SETUP_CMD="echo x > leftover.txt"' >> "$ST/config.conf"; ready_again 1; run ask
check "setup leaves files there: refused, naming them, without advice for a fresh run" 'refused_ok 1 setup_failed && grep -q "leftover.txt" "$ST/parked/1/refused" && ! grep -qi "lockfile" "$ST/parked/1/refused" && [ ! -e "$WTD/feat-1" ]'
cp "$W/config.bak" "$ST/config.conf"; ready_again 1; run ask
check "with the causes gone it continues" '[ "$RC" -eq 0 ]'
setup; echo 'SETUP_CMD="false"' >> "$ST/config.conf"; run good
check "setup fails in a fresh run: exit 5 as before, the issue stays ready" '[ "$RC" -eq 5 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && [ ! -e "$FAKE_GH_DIR/comments/1.md" ]'
setup; run ask; jq 'map(.body |= sub("Add `mul"; "Add `div"))' "$FAKE_GH_DIR/issues.json" > "$W/i" && mv "$W/i" "$FAKE_GH_DIR/issues.json"; ready_again 1; run ask
check "an invalid issue with saved work: the refusal is next to the state" '[ "$RC" -eq 6 ] && [ "$(labels_of 1)" = "factory:needs-info" ] && [ "$(sed -n 1p "$ST/parked/1/refused")" = "$(basename "$(last_run_dir)")" ] && grep -q "hash mismatch" "$ST/parked/1/refused"'
setup; run ask-twice; say_on 1 "Half up."; ready_again 1; run ask-twice; ready_again 1; run ask-twice
check "asked again: the answer to the first question is not enough" 'refused_ok 1 no_answer && [ "$(cat "$FAKE_CLAUDE_DIR/implementer.count")" = 2 ]'
setup; run ask-twice; say_on 1 "Half up."; ready_again 1; run ask-twice
jq 'map(if .number == 1 then .comments[1].createdAt = .comments[2].createdAt else . end)' "$FAKE_GH_DIR/issues.json" > "$W/i" && mv "$W/i" "$FAKE_GH_DIR/issues.json"; ready_again 1; run ask-twice
check "...nor when it was written in the same second as the next question" 'refused_ok 1 no_answer && [ "$(cat "$FAKE_CLAUDE_DIR/implementer.count")" = 2 ]'
say_on 1 "Round 0.5 up too."; ready_again 1; run ask-twice
check "...and an answer after that question continues the work" '[ "$RC" -eq 0 ] && [ "$(cat "$FAKE_CLAUDE_DIR/implementer.count")" = 3 ]'
setup; run api-error; ready_again 1; run good
check "any other reason: ready alone means continue" '[ "$RC" -eq 0 ]'
setup; run ask; say_on 1 "Half up."; git worktree remove --force "$WTD/feat-1"; git branch -qD factory/feat-1; ready_again 1; run ask
check "the branch is gone: refused, points to release" 'refused_ok 1 branch_gone && grep -q "factory release 1" "$FAKE_GH_DIR/comments/1.md"'
setup; run ask; say_on 1 "Half up."; ready_again 1
sed -i.bak "s/^SAVED_HASH=.*/SAVED_HASH=other/" "$ST/parked/1/state.env"; run ask
check "the approved work changed: refused" 'refused_ok 1 content_changed'
setup; mkdir -p "$ST/parked/1"; echo old > "$ST/parked/1/refused"; run ask
check "a new save removes an old refusal" '[ -f "$ST/parked/1/state.env" ] && [ ! -e "$ST/parked/1/refused" ]'
# GitHub does not take the label: the issue is not back with the human.
mkdir "$W/bin"; printf '#!/usr/bin/env bash\ncase "$1 $2 $*" in "issue edit "*needs-info*) exit 1 ;; esac\nexec "%s/fake/gh" "$@"\n' "$HERE" > "$W/bin/gh"; chmod +x "$W/bin/gh"
ready_again 1; P0="$PATH"; PATH="$W/bin:$PATH"; run ask; PATH="$P0"
check "the label could not be set: refused, not back to the human" '[ "$RC" -eq 6 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && jq -e ".reason_category == \"no_answer\" and .back_to_human == null" "$(last_run_dir)/run.json" >/dev/null && [ -f "$ST/parked/1/refused" ]'
setup; jq '.[0].body |= sub("kind: feature"; "kind: other")' "$FAKE_GH_DIR/issues.json" > "$W/i.json"; cp "$W/i.json" "$FAKE_GH_DIR/issues.json"; run good
check "an issue that could not start is back to the human too" '[ "$RC" -eq 6 ] && [ "$(labels_of 1)" = "factory:needs-info" ] && jq -e ".back_to_human == true" "$(last_run_dir)/run.json" >/dev/null'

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
