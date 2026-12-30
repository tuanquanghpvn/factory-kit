#!/usr/bin/env bash
# weight: 100
# covers: src/code-review/** src/commands/code-review.ts src/run/pr.ts src/run/labels.ts src/run/worktree.ts src/commands/batch.ts src/commands/release.ts src/commands/steward.ts src/batch/approve.ts src/lib/kit.ts
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/ai-review-loop.sh
. "$(dirname "$0")/lib/ai-review-loop.sh"

# The way of a draft through the labels: the AI review, the rounds that fix what it found, then the human.
echo "== a draft goes to the AI review when the loop is there to do it"
lw
check "the issue has ai-review only, and nobody is told that it is their turn" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = factory:ai-review ] && [ "$(turns)" = 0 ] && grep -q "An AI reviews it next" <<<"$OUT"'
N2="$(new_feature Two)"; N3="$(new_feature Three)"
echo AI_REVIEW=false >> "$ST/config.conf"; run good "$N2"
check "AI_REVIEW=false: it is the turn of the human, and they hear it" '[ "$(labels_of "$N2")" = factory:human-review ] && [ "$(turns)" = 1 ]'
printf 'AI_REVIEW=true\nWATCH=false\n' >> "$ST/config.conf"; run good "$N3"
check "without the loop too" '[ "$(labels_of "$N3")" = factory:human-review ] && [ "$(turns)" = 2 ]'
echo WATCH=true >> "$ST/config.conf"
next_second; add_review me comment "## Factory code review: old words of the factory."; add_review me comment "Keep it small."
replies 1 looks_good; cr 100 --post
check "a clean review: the turn of the human, on the issue and on the pull request, with one piece of news" '[ "$RC" -eq 0 ] && is_on human-review && [ "$(turns)" = 3 ] && jq -s -e "last | .state == \"turn\" and .issue == 1" "$ST/news.jsonl" >/dev/null'
check "an old review of the factory is not given as the words of a person" 'grep -q "Keep it small" "$C/reviewer-1.earlier" && ! grep -q "old words" "$C/reviewer-1.earlier"'

echo "== a label beside another; words of the human while the AI review waits"
next_second; add_review me comment "Say what mul does."; gh issue edit 1 --add-label factory:changes-requested
during eval 'L="$(labels_of 1)"'
check "two review states: the claim takes both off, and one is on at the end" '[ "$RC" -eq 0 ] && [ "$L" = factory:in-progress ] && [ "$(labels_of 1)" = factory:ai-review ]'
export FAKE_SCENARIO=good; next_second; b review 1 "Rename it, please."; S="$RC"
"${B}factory-batch" wait --timeout 90 >/dev/null 2>&1
check "batch review N TEXT works while the issue is in ai-review" '[ "$S" -eq 0 ] && pr_says | grep -q "Rename it, please" && grep -q "Rename it, please" "$(last_run_dir)/review.md" && [ "$(labels_of 1)" = factory:ai-review ]'
check "batch approve says that a draft is there" '! "${B}factory-batch" approve 1 >"$W/approve.out" 2>&1 && grep -q "draft pull request" "$W/approve.out"'
"${B}factory-release" 1 --yes >/dev/null 2>&1
check "release with a pull request: the turn of the human, and no other state" '[ "$(labels_of 1)" = factory:human-review ]'
echo "^issue view 2 " > "$FAKE_GH_DIR/refuse"; "${B}factory-batch" review 1 2 >/dev/null 2>&1; S=$?; rm "$FAKE_GH_DIR/refuse"
check "batch review 1 2, and the second cannot be read: the first is not changed" '[ "$S" -ne 0 ] && [ "$(labels_of 1)" = factory:human-review ]'
next_second; echo STEWARD=true >> "$ST/config.conf"; on_main x; steward 100; run good 1
check "a round of the steward keeps human-review" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = factory:human-review ] && grep -q "The factory.s steward resolved" "$FAKE_GH_DIR/prs/comments-100.md"'
next_second; on_main y; steward 100; next_second; during gh issue edit 1 --add-label factory:changes-requested
check "changes requested during a round of the steward: that is the one state at its end" '[ "$RC" -eq 0 ] && is_on changes-requested && grep -q "Changes were requested while it worked" <<<"$OUT"'
echo STEWARD=false >> "$ST/config.conf"
next_second; pr_label me; rm -f "$C/reviewer.count"; replies 1 looks_good; cr 100 --post
check "a clean review that only the pull request asked for: changes stay requested, on both" '[ "$RC" -eq 0 ] && [ "$(calls reviewer)" = 1 ] && is_on changes-requested'

gh pr edit 100 --remove-label factory:changes-requested --add-label factory:human-review; to changes-requested human-review; rm -f "$C/reviewer.count"

echo "== a pull request made by hand"
found important "mul has no test" > "$W/f"
add_pr 205 me false "Closes #1" factory:ai-review; replies 1 needs_changes "$(cat "$W/f")"; cr 205 --post
check "it says Closes #1: that issue keeps its label, and the pull request waits for the human" '[ "$RC" -eq 0 ] && is_on human-review && [ "$(pr_labels 205)" = factory:human-review ] && ! grep -q "issue edit 205" "$FAKE_GH_DIR/calls.log"'
add_pr 206 me false "" factory:ai-review; replies 2 cannot_judge; cr 206 --post
check "a review that could not judge: the turn of the human, and it says that no AI reviewed it" '[ "$(pr_labels 206)" = factory:human-review ] && post_says 206 1 "^\*\*Not reviewed by AI\*\*"'
cr 206 --post --when-asked
check "started by the loop, and nothing asks for it any more: nothing is read or posted" '[ "$RC" -eq 6 ] && [ "$(posts 206)" = 1 ] && [ "$(calls reviewer)" = 2 ] && [ "$(jq -r .reason "$RV/review.json")" = not_asked ]'

echo "== --pending: whose label counts"
pending() { "${B}factory-code-review" --pending 2>/dev/null | tr '\n' ' '; }
add_pr 207 stranger false "" factory:ai-review; add_pr 208 me false "" factory:ai-review; add_pr 209 robot false "" factory:ai-review
printf 'FACTORY_ACCOUNT=robot\nALLOWED_AUTHORS="me robot"\n' >> "$ST/config.conf"
check "made by hand: labeled by who decides, not by a stranger or the factory's account" '[ "$(pending)" = "208 " ]'
pr_label stranger; check "on the draft by a stranger: not" '[ "$(pending)" = "208 " ]'
pr_label me; check "on the draft by who decides" '[ "$(pending)" = "100 208 " ]'
pr_label robot; check "...and by the factory's account, as it is the factory's own" '[ "$(pending)" = "100 208 " ]'
pr_label stranger; next_second; FAKE_GH_ACTOR=robot to human-review ai-review
check "the label of the issue counts first" '[ "$(pending)" = "100 208 " ]'
to ai-review in-progress; check "while a run has the issue nothing is asked" '[ "$(pending)" = "208 " ]'
jq '[range(1001; 2102) | {number: ., title: "Other", state: "OPEN", author: {login: "me"}, headRefName: "other-\(.)", labels: []}] + .' "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"
check "with more than a thousand open pull requests too" '[ "$(pending)" = "208 " ]'

finish
