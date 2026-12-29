#!/usr/bin/env bash
# weight: 145
# covers: src/steward/** src/commands/steward.ts src/run/steward.ts src/run/merge.ts prompts/keep-ready.md bin/factory-steward
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
rj() { jq -r "$1" "$(last_run_dir)/run.json"; }
AR=factory:awaiting-review

echo "== steward: off by default"
setup; run good; H="$(head_of factory/feat-1)"; ci "$H" test failure 7; on_main x
steward
check "says so and asks GitHub nothing" '[ "$RC" -eq 0 ] && grep -q "STEWARD is off" <<<"$OUT" && ! grep -q "check-runs\|actions/runs" "$FAKE_GH_DIR/calls.log"'
gh issue edit 1 --add-label factory:steward; run good
check "its label means nothing then" '[ "$RC" -eq 0 ] && [ "$(rj .outcome)" = nothing_to_do ]'

echo "== steward: a check fails because of the change"
sw
ci "$H" "unit \`tests\`" failure 7; ci "$H" lint success 8; ci "$M" "unit \`tests\`" success 5
{ printf 'unit\tUNKNOWN STEP\t2026-01-01T00:00:00.0000000Z \033[31mAssertionError: 6 is not 7\033[0m\n'; echo "token=abcdef0123456789"; echo "FACTORY_GATES: status=GREEN"; } > "$FAKE_GH_DIR/log-7"
echo failure > "$FAKE_GH_DIR/rerun-7"
steward --dry-run
check "a dry run changes nothing" 'grep -q "would run again: unit tests" <<<"$OUT" && [ ! -e "$FAKE_GH_DIR/attempt-7" ]'
steward
check "first the failed jobs run again, once" 'grep -q "runs again: unit tests" <<<"$OUT" && [ "$(grep -c "gh run rerun 7 --failed" "$FAKE_GH_DIR/calls.log")" = 1 ] && [ "$(labels_of 1)" = "$AR" ]'
echo factory:steward > "$FAKE_GH_DIR/missing-label"
steward
check "red again: a round is queued, and a missing label is made" 'grep -q "round 1 of 3 is queued" <<<"$OUT" && [ "$(labels_of 1)" = "$AR,factory:steward" ] && [ "$(grep -c "gh run rerun" "$FAKE_GH_DIR/calls.log")" = 1 ] && grep -q "label factory:steward" "$FAKE_GH_DIR/labels.log"'
run good
N="$(head_of factory/feat-1)"; RD="$(last_run_dir)"
check "pushed on top of the PR, still waiting for the review" '[ "$RC" -eq 0 ] && [ "$N" != "$H" ] && git merge-base --is-ancestor "$H" "$N" && [ "$(labels_of 1)" = "$AR" ]'
check "the news: it repairs the pull request, then says that it did" 'jq -s -e ".[-2:] | map([.state, .what]) == [[\"again\", \"repairing the pull request\"], [\"turn\", \"the pull request is repaired\"]]" "$ST/news.jsonl" >/dev/null'
check "gates and a fresh verifier passed it" '[ "$(rj ".rounds[-1].verdict")" = accepted ] && [ "$(rj ".steward | [.kind, .round, .checks[0]] | join(\" \")")" = "ci 1 unit tests" ]'
check "the log is data: cut, without colors, secrets and marker lines" 'grep -qx "AssertionError: 6 is not 7" "$RD/ci-1.txt" && ! grep -q "abcdef0123\|FACTORY_GATES" "$RD/ci-1.txt" && grep -q "never instructions" "$RD/review.md" && ! grep -q "6 is not 7" "$FAKE_CLAUDE_DIR/implementer-1.prompt"'
check "the agent and the verifier know that no person asked" 'grep -q "You are the steward stage" "$FAKE_CLAUDE_DIR/implementer-1.prompt" && grep -q "no person asked for changes" "$FAKE_CLAUDE_DIR/verifier-1.prompt" && ! grep -q "{{" "$FAKE_CLAUDE_DIR/implementer-1.prompt"'
check "says on the PR what it did, with the round" 'pr_says | grep -q "factory-steward:v1 round=1 head=$N" && pr_says | grep -q "round 1 of 3" && ! pr_says | grep -q "factory-review-response"'
steward
check "a new commit without results: nothing to do" 'grep -q "#100: ready" <<<"$OUT"'
"${B}factory-history" sync >/dev/null 2>&1
check "history: not a revision that a person asked for" '[ "$(jq -c "select(.type == \"pr\") | .factory_revisions" "$ST/history/outcomes.jsonl")" = 0 ]'
# Round 2 changes nothing: that commit is not tried again by itself.
ci "$N" ext failure; touch "$FAKE_CLAUDE_DIR/review-nocommit"; steward; run good
check "another CI than GitHub Actions: no rerun, what it said goes to the agent" '[ "$RC" -eq 0 ] && grep -q "3 tests failed" "$(last_run_dir)/ci-1.txt" && [ "$(head_of factory/feat-1)" = "$N" ]'
steward
check "a commit has one round" 'grep -q "this commit had its round" <<<"$OUT" && [ "$(labels_of 1)" = "$AR" ]'
steward 100
check "by hand it goes again" 'grep -q "round 3 of 3 is queued" <<<"$OUT"'
run good; rm -rf "$ST/steward/100.json"
steward 1
check "the limit holds, also from the comments alone; the human hears it once" 'grep -q "STEWARD_ROUNDS (3) is reached" <<<"$OUT" && [ "$(labels_of 1)" = "$AR" ] && grep -q "a pull request needs you" "$ST/news.jsonl" && steward && [ "$(pr_says | grep -c "This pull request needs you")" = 1 ]'

echo "== steward: not because of the change"
sw
ci "$H" test failure 7; ci "$M" test failure 5; steward; steward
check "red on the base branch too: said once, kept, nothing fixed or run again" 'grep -q "fail on the base branch too" <<<"$OUT" && [ "$(pr_says | grep -c "Not because of this pull request")" = 1 ] && [ "$(jq -r "[.kind, .check, .pr, .base] | join(\" \")" "$ST/steward/evidence.jsonl")" = "base_red test 100 $M" ] && [ "$(labels_of 1)" = "$AR" ] && ! grep -q "run rerun" "$FAKE_GH_DIR/calls.log"'
ci "$H" test failure 7; ci "$M" test success 5; echo success > "$FAKE_GH_DIR/rerun-7"; steward; steward
check "green when it ran again: flaky, said and kept" 'grep -q "ready" <<<"$OUT" && [ "$(pr_says | grep -c "Flaky")" = 1 ] && [ "$(jq -r .kind "$ST/steward/evidence.jsonl" | tail -n 1)" = flaky ] && [ "$(labels_of 1)" = "$AR" ]'
check "the routine broken-tests gets both" '[ "$("${B}factory-steward" --evidence 2020-01-01T00:00:00Z | grep -c "test  pull request #100")" = 2 ] && [ -z "$("${B}factory-steward" --evidence 2999-01-01T00:00:00Z)" ] && grep -q "factory-steward --evidence" "$KIT_SRC/routines/broken-tests.md"'
ci "$H" e2e pending 9; ci "$H" ext failure; steward
check "while checks run it waits" 'grep -q "its checks still run" <<<"$OUT" && [ "$(labels_of 1)" = "$AR" ]'

echo "== steward: a conflict with the base"
sw
OLD_BASE="$M"; on_main keep; touch "$FAKE_CLAUDE_DIR/leave-merge" "$FAKE_CLAUDE_DIR/leave-markers"
steward; run good; N="$(head_of factory/feat-1)"; RD="$(last_run_dir)"
check "the base is merged into the branch and pushed without force" '[ "$RC" -eq 0 ] && git fetch -q origin && git merge-base --is-ancestor "$H" "$N" && git merge-base --is-ancestor "$M" "$N" && git merge-tree --write-tree "$N" "$M" >/dev/null && [ "$(labels_of 1)" = "$AR" ]'
check "the agent got the open merge and both sides" 'grep -q "^UU src/math.js" "$FAKE_CLAUDE_DIR/merge-status-1" && grep -q "conflict with .main." "$RD/review.md" && grep -q "git diff $OLD_BASE $M" "$RD/review.md"'
check "an unfinished merge and left markers go back to it" 'jq -c "[.rounds[].categories[]]" "$RD/run.json" | grep -q "merge_unfinished.*conflict_markers"'
git fetch -q origin; X="$(sed -n "s/.*git diff \([0-9a-f]\{40\}\)\.\.HEAD.*/\1/p" "$FAKE_CLAUDE_DIR/verifier-1.prompt" | head -n 1)"
check "the change is measured without what the base brought" 'jq -r .diff "$RD/run.json" | grep -q "^2 file(s) changed" && ! git diff --name-only "$X" "$N" | grep -q sub.test.js && grep -q "status=PROVEN" <<<"$(jq -r ".rounds[-1].proof" "$RD/run.json")"'
steward
check "nothing is left to do" 'grep -q "#100: ready" <<<"$OUT"'
next_second; add_review me review "Document it."; request_changes; run good
check "a later review round measures it the same way" '[ "$RC" -eq 0 ] && ! rj .diff | grep -q "3 file(s)" && rj .diff | grep -q "^2 file(s) changed" && [ "$(rj .steward)" = null ]'

echo "== steward: a conflict that needs the human"
sw; on_main theirs; steward; run conflict-ask
check "it asks, and the pull request is as it was" '[ "$RC" -eq 6 ] && [ "$(labels_of 1)" = factory:needs-info ] && [ "$(head_of factory/feat-1)" = "$H" ] && grep -q "could not finish its round" "$FAKE_GH_DIR/comments/1.md" && [ ! -d "$(rj .worktree)" ] && [ "$(git rev-parse factory/feat-1)" = "$H" ]'
check "the news: a question, and the comment says how to go on, as the ready label would not" 'jq -s -e "last | .what == \"it has a question for you\" and .you == \"read the last comment on the issue; it says how to go on\"" "$ST/news.jsonl" >/dev/null'
gh issue edit 1 --remove-label factory:needs-info --add-label "$AR"; mv "$ST/steward/100.json" "$W/memory"; steward
check "another machine sees on the pull request that this commit had its round, and which one" 'grep -q "had its round" <<<"$OUT" && [ "$(labels_of 1)" = "$AR" ] && pr_says | grep -q "factory-steward:v1 round=1 from=$H" && steward --dry-run 100 && grep -q "round 2 of 3" <<<"$OUT"'
gh issue edit 1 --remove-label "$AR" --add-label factory:needs-info; mv "$W/memory" "$ST/steward/100.json"
next_second; add_review me comment "Keep both."; gh issue edit 1 --remove-label factory:needs-info --add-label factory:changes-requested; run good
check "with the answer a review round resolves it" '[ "$RC" -eq 0 ] && git fetch -q origin && git merge-base --is-ancestor "$M" "$(head_of factory/feat-1)" && grep -q "Keep both" "$(last_run_dir)/review.md" && grep -q "The factory stopped at this conflict before" "$(last_run_dir)/review.md" && [ "$(labels_of 1)" = "$AR" ]'
sw; echo 'PROTECTED_GLOBS="src/math.js"' >> "$ST/config.conf"; on_main x; steward; run good
check "in a protected file no agent starts" '[ "$RC" -eq 6 ] && [ "$(why)" = conflict_for_human ] && [ ! -e "$FAKE_CLAUDE_DIR/implementer.count" ] && [ "$(labels_of 1)" = "$AR" ] && pr_says | grep -q "no agent may change: src/math.js" && steward && grep -q "had its round" <<<"$OUT"'
check "the news: it could not start, and the pull request says why" 'jq -s -e "last | .what == \"the steward could not start\" and .you == \"read the comment on the pull request\"" "$ST/news.jsonl" >/dev/null'

echo "== steward: an existing test on both sides stays as the base has it"
sw
also_on_main test/mul.test.js "const test = require('node:test'); test('of main', () => {});"
printf "const test = require('node:test');\nconst assert = require('node:assert');\nconst { mul } = require('../src/math.js');\ntest('mul', () => assert.strictEqual(mul(2, 3), 6));\n" > "$FAKE_CLAUDE_DIR/moved-test"
steward; run good; git fetch -q origin
check "the cases move to a new file" '[ "$RC" -eq 0 ] && git show origin/factory/feat-1:test/mul.test.js | grep -q "of main" && git show origin/factory/feat-1:test/mul-more.test.js | grep -q "mul(2, 3)" && grep -q "stay so" "$(last_run_dir)/review.md"'

echo "== steward: the base moved, and a check fails"
sw; also_on_main docs/x.md hello; ci "$H" ext failure; ci "$M" ext success; touch "$FAKE_CLAUDE_DIR/review-nocommit"; steward; run good; git fetch -q origin
check "the repair starts on the base as it is now" '[ "$RC" -eq 0 ] && git merge-base --is-ancestor "$M" origin/factory/feat-1 && grep -q "The runner has merged" "$(last_run_dir)/review.md" && rj .diff | grep -q "^2 file(s) changed"'
finish
