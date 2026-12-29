#!/usr/bin/env bash
# weight: 145
# covers: src/run/handback.ts src/run/worktree.ts src/run/inputs.ts src/lib/parked.ts src/run/agent.ts prompts/resume.md
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

echo "== answers: a feature continues where it stopped"
setup; run ask
IB="$(. "$ST/parked/1/state.env"; echo "$SAVED_IMPL_BASE")"; H1="$(git rev-parse factory/feat-1)"
say_on 1 "Round half up."; say_on 1 "Round down." stranger; ready_again 1
run ask
P="$FAKE_CLAUDE_DIR/implementer-2.prompt"; G="$(last_run_dir)/guidance.md"
check "same branch and worktree, saved session, PR opened, state gone" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = "factory:awaiting-review" ] && git merge-base --is-ancestor "$H1" factory/feat-1 && grep -q -- "--resume sess-fake" "$FAKE_CLAUDE_DIR/implementer-2.args" && [ ! -e "$ST/parked/1" ]'
check "the news: it goes on where it stopped" 'jq -s -e ".[-2] | .state == \"again\" and .what == \"going on where it stopped\"" "$ST/news.jsonl" >/dev/null'
check "claimed once, measured from the first base" '[ "$(git log --format=%s origin/main..factory/feat-1 | grep -c "^factory: claim")" = 1 ] && jq -r ".[0].body" "$FAKE_GH_DIR/prs.json" | grep -q "impl_base=$IB " && grep -q "PROVE_TEST: status=PROVEN" "$FAKE_GH_DIR/prs/body.md" && [ ! -e "$(last_run_dir)/baseline.log" ]'
check "the prompt stands on its own: inputs, rules, commits, question and answer" 'grep -q "2026-12-12-mul-design.md" "$P" && grep -q "protected paths" "$P" && grep -q "$(git log -1 --format=%s "$H1")" "$P" && grep -q "guidance.md" "$P" && grep -q "half up (recommended)" "$G" && grep -q "Round half up\." "$G" && ! grep -q "Round down" "$G"'
check "...and quotes the path of the gates" 'grep -Fq "bash \"$KIT_GATES\" full" "$P"'
check "run.json says what it continued" 'jq -e ".resumed.run != null and .resumed.answers == 1" "$(last_run_dir)/run.json" >/dev/null'
setup; run ask; say_on 1 "Half up."; ready_again 1; FAKE_NO_RESUME=1 run ask
check "a session that does not open: a fresh one gets the same prompt" '[ "$RC" -eq 0 ] && ! grep -q -- "--resume" "$FAKE_CLAUDE_DIR/implementer-3.args" && cmp -s "$FAKE_CLAUDE_DIR/implementer-2.prompt" "$FAKE_CLAUDE_DIR/implementer-3.prompt"'
setup; run ask; say_on 1 "Half up."; ready_again 1; run reject-once
check "a later round of a resumed run still names the answers" '[ "$RC" -eq 0 ] && grep -q "This is round 2; sent back: checks 0/3, verifier 1/3" "$FAKE_CLAUDE_DIR/implementer-3.prompt" && grep -q "guidance.md" "$FAKE_CLAUDE_DIR/implementer-3.prompt"'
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
setup; echo "MAX_ROUNDS=1" >> "$ST/config.conf"; run dirty
check "out of rounds: the state keeps why, with the last findings" '[ "$(. "$ST/parked/1/state.env"; echo "$PARKED_REASON")" = rounds_exhausted ] && [ "$(grep -c "Uncommitted changes remain" "$ST/parked/1/reason.md")" = 1 ]'
ready_again 1; run api-error
check "a run that ends before its agent replied keeps those findings" '[ "$(. "$ST/parked/1/state.env"; echo "$PARKED_REASON")" = claude_call_failed ] && grep -q "Uncommitted changes remain" "$ST/parked/1/reason.md"'
ready_again 1; run dirty; P="$(grep -l "This continues work" "$FAKE_CLAUDE_DIR"/implementer-*.prompt | tail -n 1)"
check "ready alone: the prompt names the hand-back, which has the last findings" '[ "$RC" -eq 0 ] && grep -q "\.factory-context/handback\.md" "$P" && grep -q "Uncommitted changes remain" "$(last_run_dir)/handback.md"'
check "neither the verifier nor the guidance gets them" '! grep -q "handback.md" "$FAKE_CLAUDE_DIR"/verifier-*.prompt && ! grep -q "Uncommitted changes remain" "$(last_run_dir)/guidance.md"'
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

finish
