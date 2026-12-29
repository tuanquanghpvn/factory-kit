#!/usr/bin/env bash
# weight: 215
# covers: src/steward/people.ts src/steward/inspect.ts src/run/steward.ts tests/suites/lib/steward-people.sh
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/steward-people.sh
. "$(dirname "$0")/lib/steward-people.sh"

echo "== steward: a person is reviewing"
sw; ci "$H" ext failure; add_review stranger comment "What is this for?"; steward
check "waits, and says who" 'grep -q "@stranger is reviewing it: waits" <<<"$OUT" && [ "$(labels_of 1)" = "$AR" ]'
sw; ci "$H" ext failure; add_review "lint[bot]" comment "Coverage 80%"; steward
check "a bot is not a person" 'grep -q "round 1 of 3 is queued" <<<"$OUT"'
approved_by me APPROVED; run good
check "a review between the label and the run: called off before the claim" '[ "$RC" -eq 0 ] && [ "$(rj .outcome)" = called_off ] && [ "$(labels_of 1)" = "$AR" ] && [ ! -e "$FAKE_CLAUDE_DIR/implementer.count" ]'
check "the news: paused, and why" 'jq -s -e "last | .kind == \"started\" and .state == \"paused\" and (.what | startswith(\"called off: @me approved it\")) and .you == \"nothing to do\"" "$ST/news.jsonl" >/dev/null'


echo "== steward: what happens while it works"
sw; ci "$H" ext failure; steward; during add_review me comment "Let me look."
check "a person begins to review: nothing is pushed, and the round does not count" 'called_off && [ "$(head_of factory/feat-1)" = "$H" ] && [ "$(jq "[.rounds, .settled] | tostring" "$ST/steward/100.json")" = "\"[0,false]\"" ]'
sw; ci "$H" ext failure; steward; during pr_state CLOSED
check "people close it: nothing is pushed" 'called_off && [ "$(head_of factory/feat-1)" = "$H" ] && grep -q "is closed now" <<<"$OUT"'
sw; ci "$H" ext failure; steward; during someone_pushes
check "someone pushes to it: theirs stays" 'called_off && [ "$(head_of factory/feat-1)" = "$T" ]'
ask() { add_review me review "Rename it."; }
sw; ci "$H" ext failure; steward; during ask
check "changes requested meanwhile: the round is pushed" '[ "$RC" -eq 0 ] && [ "$(rj .outcome)" = pr_updated ] && [ "$(head_of factory/feat-1)" != "$H" ]'
steward
check "and the review comes next, with nothing lost" '[ "$(labels_of 1)" = factory:changes-requested ] && run good && grep -q "Rename it" "$(last_run_dir)/review.md"'
sw; ci "$H" ext failure; steward; pr_state MERGED; run good
check "merged before the run: called off" '[ "$RC" -eq 0 ] && [ "$(rj .outcome)" = called_off ] && [ "$(labels_of 1)" = "$AR" ]'
sw; ci "$H" ext failure; steward; pr_state CLOSED; in_issue 1 '.author.login = "stranger"'; run good
check "refused, and there is no pull request to say it on: the news names the log" '[ "$RC" -eq 6 ] && jq -s -e --arg d "$(last_run_dir)" "last | .what == \"the steward could not start\" and .you == \"read the log on this machine: \(\$d | rtrimstr(\"/\"))\"" "$ST/news.jsonl" >/dev/null'
sw; ci "$H" ext failure; steward; echo STEWARD_ROUNDS=0 >> "$ST/config.conf"; run good
check "no round is left for it: called off, and the human has to look" '[ "$(rj .outcome)" = called_off ] && jq -s -e "last | .state == \"paused\" and .you == \"look at the pull request: the steward had its rounds\"" "$ST/news.jsonl" >/dev/null'
sw; ci "$H" ext failure; steward; run usage-limit
check "a usage limit: back in the queue, not counted" '[ "$RC" -eq 7 ] && grep -q "factory:steward" <<<"$(labels_of 1)" && [ "$(jq .rounds "$ST/steward/100.json")" = 0 ] && [ "$(git rev-parse factory/feat-1)" = "$H" ]'

finish
