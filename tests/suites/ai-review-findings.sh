#!/usr/bin/env bash
# weight: 110
# covers: src/code-review/** src/commands/code-review.ts src/run/pr.ts src/run/labels.ts src/run/worktree.ts
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/ai-review-loop.sh
. "$(dirname "$0")/lib/ai-review-loop.sh"

echo "== findings: a round for each review, and the last review goes to the human"
lw; found important "mul has no test" > "$W/f"; replies 1 needs_changes "$(cat "$W/f")"; cr 100 --post
check "something to fix: changes-requested, and no news for the human" '[ "$RC" -eq 0 ] && is_on changes-requested && [ "$(turns)" = 0 ]'
next_second; run good
check "after the round it waits for the AI review again" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = factory:ai-review ] && [ "$(turns)" = 0 ] && pr_says | grep -q "An AI reviews it next"'
next_second; replies 2 needs_changes "$(cat "$W/f")"; cr 100 --post; next_second; run good; next_second
replies 3 needs_changes "$(cat "$W/f")"; cr 100 --post
check "the third review with findings: the turn of the human" '[ "$(post_line 100 3 2)" = "🤖 **AI review** · round 3/3" ] && is_on human-review && [ "$(turns)" = 1 ]'
next_second; add_review me comment "Say what mul does."; to human-review changes-requested; next_second; run good; next_second
replies 4 needs_changes "$(cat "$W/f")"; cr 100 --post
check "the human asked for changes: the next review is round 1" '[ "$(post_line 100 4 2)" = "🤖 **AI review** · round 1/3" ] && is_on changes-requested'
next_second; printf 'x' > "$C/review-nocommit"; H="$(head_of factory/feat-1)"; run good; next_second
replies 5 needs_changes "$(found important "still no test" 1.1)"; cr 100 --post
check "a round without a commit: the same head is reviewed again" '[ "$(head_of factory/feat-1)" = "$H" ] && [ "$(posts)" = 5 ] && [ "$(post_line 100 5 2)" = "🤖 **AI review** · round 2/3" ]'

echo "== what the agent declined and the review repeats"
next_second; run good; next_second
jq '(.[] | select(.number == 100) | .comments[-1].body) |= sub("2.1=[a-z]+"; "2.1=declined")' "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"
echo AI_REVIEW_ROUNDS=9 >> "$ST/config.conf"; replies 6 needs_changes "$(found important "still no test" 2.1)"; cr 100 --post
check "is for the human to settle" 'head -n 1 <<<"$(post_line 100 6 1)" | grep -q "round=3 .* result=human" && is_on human-review'

echo "== the label on the pull request only, while its issue waits for the human"
next_second; pr_label me; replies 7 needs_changes "$(cat "$W/f")"; cr 100 --post
check "something to fix: the issue goes to changes-requested too" '[ "$RC" -eq 0 ] && is_on changes-requested'
run ask-review; S="$(labels_of 1)"; next_second; to needs-info changes-requested; echo x > "$WTD/feat-1/stray.txt"; run good
check "that starts a round. After its hand-back, with something in the worktree that is not on the pull request: refused before the claim" '[ "$S" = factory:needs-info ] && [ "$RC" -eq 6 ] && [ "$(jq -r .reason_category "$(last_run_dir)/run.json")" = worktree_changed ] && [ "$(labels_of 1)" = factory:changes-requested ]'
rm "$WTD/feat-1/stray.txt"; during gh issue edit 1 --add-label factory:changes-requested
check "without that the next round goes on. Changes requested while it works stay as the one state" '[ "$RC" -eq 0 ] && is_on changes-requested && [ "$(jq -r .outcome "$(last_run_dir)/run.json")" = pr_updated ] && ! grep -q "An AI reviews it next;" <<<"$OUT"'

finish
