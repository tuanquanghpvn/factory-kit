#!/usr/bin/env bash
# weight: 60
# covers: src/watch/mirror.ts src/watch/tick.ts src/run/labels.ts src/run/worktree.ts
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/ai-review-loop.sh
. "$(dirname "$0")/lib/ai-review-loop.sh"

# The pull request shows the label of its issue, and a person can change either.
# tick : a check of the loop that has no room to start anything.
tick() { "${B}factory-watch" tick >/dev/null 2>&1; STATE="$(jq -r '.repos[0].state' "$FACTORY_HUB_DIR/watch/last-tick.json")"; }
on_pr() { gh pr edit 100 --remove-label "factory:$1" --add-label "factory:$2" >/dev/null; }   # FROM TO
# both STATE : the issue, then the pull request, have this one only, since a second ago.
both() {
  local l off=(); for l in ai-review human-review changes-requested in-progress needs-info; do off+=(--remove-label "factory:$l"); done
  gh issue edit 1 "${off[@]}" --add-label "factory:$1"; gh pr edit 100 "${off[@]}" --add-label "factory:$1"; next_second
}
refuse() { printf '%s\n' "$1" > "$FAKE_GH_DIR/refuse"; }   # PATTERN
allow() { rm -f "$FAKE_GH_DIR/refuse"; }

echo "== a run shows its label on the pull request"
lw; echo WATCH_MAX_ACTIVE=0 >> "$FACTORY_HUB_DIR/config.conf"
check "the draft waits for the AI review: both say so" 'is_on ai-review'
add_review me comment "Say what mul does."; to ai-review changes-requested; refuse "^pr edit .*--add-label factory:ai-review"
during eval 'is_on in-progress && SHOWN=yes'; allow
check "the claim" '[ "${SHOWN:-}" = yes ]'
check "GitHub refuses the label of the end there: the run is good, and its issue has it" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = factory:ai-review ] && [ "$(pr_labels)" = factory:in-progress ] && grep -q "could not put factory:ai-review on" <<<"$OUT"'
tick; check "the next check repairs the pull request" 'is_on ai-review'
both needs-info; add_review me comment "Name it plus."; gh issue edit 1 --add-label factory:changes-requested; run good
check "a round that a person asks for beside a hand-back ends in one state" '[ "$RC" -eq 0 ] && is_on ai-review'
next_second; add_review me comment "Rename add."; to ai-review changes-requested; run ask-review
check "the hand-back" 'is_on needs-info'

echo "== a person changes one of the two"
both ai-review; : > "$FAKE_GH_DIR/calls.log"; tick
check "both are the same: nothing is changed, and no events are read" 'is_on ai-review && ! grep -qE "/events|(issue|pr) edit" "$FAKE_GH_DIR/calls.log"'
gh pr edit 100 --add-label factory:human-review; tick
check "human-review on the pull request, beside ai-review: the issue follows, and one state is left" 'is_on human-review'
both human-review; on_pr human-review changes-requested; tick
check "changes-requested on the pull request: the issue follows" 'is_on changes-requested'
both ai-review; to ai-review human-review; tick
check "a change on the issue: the pull request follows" 'is_on human-review'
both ai-review; to ai-review human-review; refuse "^pr edit"; tick
check "the write on the pull request failed: the issue stays" '[ "$(labels_of 1)" = factory:human-review ] && [ "$(pr_labels)" = factory:ai-review ]'
allow; tick; check "...and the next check repairs it" 'is_on human-review'
both human-review; on_pr human-review ai-review; refuse "^issue edit"; tick
check "the write on the issue failed: the pull request keeps what the person put on" '[ "$(labels_of 1)" = factory:human-review ] && [ "$(pr_labels)" = factory:ai-review ]'
allow; tick; check "...and the next check does it" 'is_on ai-review'

echo "== what does not count"
both ai-review; on_pr ai-review in-progress; gh pr edit 100 --add-label factory:needs-info; tick
check "in-progress and needs-info on the pull request, though they are newer" 'is_on ai-review'
both in-progress; on_pr in-progress human-review; tick
check "a label on the pull request while a run has the issue" 'is_on in-progress'
both human-review; FAKE_GH_ACTOR=stranger on_pr human-review changes-requested; tick
check "a label by a stranger" 'is_on human-review'
both human-review; gh pr edit 100 --remove-label factory:human-review; tick
check "a label that was only taken off" 'is_on human-review'

both human-review; FAKE_GH_ACTOR=stranger to human-review changes-requested; tick; run good
check "changes-requested by a stranger on the issue: shown, and that is no request of who runs the loop" 'is_on changes-requested && [ "$RC" -eq 6 ] && grep -q "not applied by someone in ALLOWED_AUTHORS (by .stranger.)" <<<"$OUT"'

echo "== two states on the issue"
both human-review; gh issue edit 1 --add-label factory:ai-review; tick
check "the one added last stays" 'is_on ai-review'
both in-progress; gh issue edit 1 --add-label factory:human-review; tick
check "while a run has it they stay: a round of the steward keeps human-review" '[ "$(labels_of 1)" = factory:in-progress,factory:human-review ] && [ "$(pr_labels)" = factory:in-progress ]'

both needs-info; gh issue edit 1 --add-label factory:changes-requested; on_pr needs-info in-progress; tick
check "a request for changes beside a hand-back: both stay, and the pull request shows the hand-back" '[ "$(labels_of 1)" = factory:needs-info,factory:changes-requested ] && [ "$(pr_labels)" = factory:needs-info ]'
next_second; on_pr needs-info changes-requested; tick
check "...and a request on the pull request after it ends the hand-back" 'is_on changes-requested'

echo "== what is left alone"
both human-review; gh pr edit 100 --add-label factory:verified --add-label mine; to human-review ai-review; tick
check "other labels of the pull request" '[ "$(labels_of 1)" = factory:ai-review ] && [ "$(pr_labels)" = mine,factory:ai-review ] && jq -e "any(.[0].labels[]; .name == \"factory:verified\")" "$FAKE_GH_DIR/prs.json" >/dev/null'
gh pr edit 100 --remove-label mine; both human-review; to human-review ready-to-implement; tick
check "an issue in none of these states" '[ "$(labels_of 1)" = factory:ready-to-implement ] && [ "$(pr_labels)" = factory:human-review ]'
both human-review; gh issue edit 1 --remove-label factory:ready-to-implement; add_pr 205 me false "Closes #1" factory:ai-review; tick
check "a pull request without a factory issue" 'is_on human-review && [ "$(pr_labels 205)" = factory:ai-review ] && ! grep -q "pr edit 205" "$FAKE_GH_DIR/calls.log"'

echo "== labels that cannot get their new names"
rm -f "$ST/labels-named"; refuse "^label list"; tick; allow
check "it holds the loop back, and that is news" 'grep -q "^could not start: " <<<"$STATE" && grep -q "the loop starts nothing new" "$ST/news.jsonl"'

finish
