#!/usr/bin/env bash
# weight: 60
# covers: src/code-review/** src/commands/code-review.ts
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/ai-review-loop.sh
. "$(dirname "$0")/lib/ai-review-loop.sh"

# A review of the loop that does not come to its end, and what others do while it reads.
failed() { jq -r .failed "$ST/reviews/tries/100.json"; }
refuse() { printf '%s\n' "$1" > "$FAKE_GH_DIR/refuse"; echo "$2" > "$FAKE_GH_DIR/refuse-times"; }   # PATTERN TIMES

echo "== three failed tries on a commit"
lw; SCENARIO=usage-limit cr 100 --post
check "a usage limit is no failed try, and the label stays" '[ "$RC" -eq 7 ] && [ "$(labels_of 1)" = factory:ai-review ] && [ "$(failed)" = 0 ]'
rm -rf "$FACTORY_HUB_DIR/watch/paused-until"; mkdir -p "$WTD/review-pr-100/in-the-way"; cr 100 --post
check "a setup that fails is one" '[ "$RC" -eq 1 ] && [ "$(failed)" = 1 ] && [ "$(calls reviewer)" = 1 ]'
rm -rf "$WTD/review-pr-100"; SCENARIO=api-error cr 100 --post
check "a call that fails too, and nothing is posted yet" '[ "$RC" -eq 1 ] && [ "$(failed)" = 2 ] && [ "$(posts)" = 0 ] && [ "$(labels_of 1)" = factory:ai-review ]'
SCENARIO=api-error cr 100 --post
check "the third: the turn of the human, and the pull request says that no AI reviewed it" '[ "$RC" -eq 1 ] && is_on human-review && [ "$(posts)" = 1 ] && post_says 100 1 "\*\*Not reviewed by AI\*\*" && [ "$(turns)" = 1 ]'
next_second; to human-review ai-review; replies 4 looks_good; cr 100 --post
check "the label put on again: it is reviewed" '[ "$RC" -eq 0 ] && is_on human-review && [ "$(posts)" = 2 ] && ! post_says 100 2 "Not reviewed by AI"'

echo "== GitHub refuses the review once"
next_second; to human-review ai-review; replies 5 needs_changes "$(found important "mul has no test")"; refuse "^api .*/reviews --method POST" 2; N="$(calls reviewer)"; cr 100 --post
check "not posted: the label stays, and it counts" '[ "$RC" -eq 1 ] && [ "$(posts)" = 2 ] && [ "$(labels_of 1)" = factory:ai-review ] && [ "$(failed)" = 1 ]'
cr 100 --post
check "the next try posts what was read, without a new session" '[ "$RC" -eq 0 ] && [ "$(calls reviewer)" = $((N + 1)) ] && [ "$(posts)" = 3 ] && grep -q "mul has no test" "$FAKE_GH_DIR/prs/review-100-3.json" && post_says 100 3 ", .0.25\." && is_on changes-requested'

echo "== what others do while it reads"
pushed() { someone_pushes; git fetch -q origin; }   # refs/pull/100/head is not there: the review finds the commit by this
next_second; to changes-requested ai-review; while_it_reads pushed
check "a push: nothing is posted, the label stays, and it is no failed try" '[ "$RC" -eq 6 ] && [ "$(posts)" = 3 ] && [ "$(labels_of 1)" = factory:ai-review ] && [ "$(failed)" = 0 ]'
while_it_reads pr_state CLOSED
check "the pull request is closed: nothing is posted" '[ "$RC" -eq 6 ] && [ "$(posts)" = 3 ] && [ "$(failed)" = 0 ]'
pr_state OPEN
other() { next_second; jq -n --arg b "<!-- factory-ai-review:v1 round=1 head=$T result=clean -->" '{event: "COMMENT", body: $b, comments: []}' > "$W/other.json"; gh api repos/me/demo/pulls/100/reviews --method POST --input "$W/other.json" >/dev/null; }
next_second; to ai-review changes-requested; to changes-requested ai-review; while_it_reads other
check "another machine posts its review first: this one posts nothing" '[ "$RC" -eq 6 ] && [ "$(posts)" = 4 ] && [ "$(failed)" = 0 ]'
N="$(calls reviewer)"; cr 100 --post
check "...and the next check only sets the label that the other one names" '[ "$RC" -eq 0 ] && [ "$(calls reviewer)" = "$N" ] && [ "$(posts)" = 4 ] && is_on human-review'
next_second; to human-review ai-review; while_it_reads to ai-review human-review; K="$(posts)"
check "a person sets human-review: the review is posted, and their label stands" '[ "$RC" -eq 0 ] && [ "$K" = 5 ] && post_line 100 5 1 | grep -q "result=changes" && is_on human-review'

echo "== killed between the post and the label"
next_second; to human-review ai-review; N="$(calls reviewer)"; T0="$(turns)"; mkdir -p "$W/bin"
printf '#!/usr/bin/env bash\ncase "$*" in "issue edit 1 "*) kill -KILL "$PPID"; exit 1 ;; esac\nexec "%s/fake/gh" "$@"\n' "$HERE" > "$W/bin/gh"; chmod +x "$W/bin/gh"
P="$PATH"; PATH="$W/bin:$PATH"; cr 100 --post; PATH="$P"
check "the review is posted, and the label is as it was" '[ "$RC" -ne 0 ] && [ "$(posts)" = 6 ] && [ "$(labels_of 1)" = factory:ai-review ]'
cr 100 --post
check "the next check sets the label, without a new session or review" '[ "$RC" -eq 0 ] && [ "$(calls reviewer)" = $((N + 1)) ] && [ "$(posts)" = 6 ] && is_on changes-requested && [ "$(turns)" = "$T0" ]'

echo "== a label on the pull request, and a review of another machine before the session"
next_second; to changes-requested ai-review; next_second; gh pr edit 100 --remove-label factory:changes-requested --add-label factory:ai-review
on_pr() { next_second; gh pr edit 100 --remove-label factory:ai-review --add-label "factory:$1"; }
while_it_reads on_pr human-review
check "a person sets human-review on the pull request while it reads: their label stands on both" '[ "$RC" -eq 0 ] && post_line 100 7 1 | grep -q "result=changes" && is_on human-review'
next_second; to human-review ai-review; next_second; N="$(calls reviewer)"; K="$(posts)"
jq -n --arg b "<!-- factory-ai-review:v1 round=1 head=$T result=clean -->" '{event: "COMMENT", body: $b, comments: []}' > "$W/other.json"
echo "SETUP_CMD=\"gh api repos/me/demo/pulls/100/reviews --method POST --input $W/other.json\"" >> "$ST/config.conf"; cr 100 --post --when-asked
check "another machine posts while the gates run: no session is paid for" '[ "$RC" -eq 6 ] && [ "$(calls reviewer)" = "$N" ] && [ "$(posts)" = $((K + 1)) ] && [ "$(jq -r .reason "$RV/review.json")" = reviewed_elsewhere ] && [ "$(failed)" = 0 ]'

finish
