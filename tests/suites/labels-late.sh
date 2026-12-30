#!/usr/bin/env bash
# weight: 195
# covers: src/run/labels.ts src/lib/labels.ts src/lib/github.ts src/watch/owed.ts tests/suites/lib/labels-owed.sh
# shellcheck disable=SC2016,SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/labels-owed.sh
. "$(dirname "$0")/lib/labels-owed.sh"

echo "== labels: who took factory:in-progress off"
gone() { gh issue edit 1 --remove-label factory:in-progress >/dev/null; }
looped; refuse "add-label factory:ready-to-implement"; run usage-limit; allow; gone; rm -f "$FACTORY_HUB_DIR/watch/paused-until"; tick
check "you did, while the way back to the queue was owed: it is not ready again" 'settled ""'
looped; refuse "add-label factory:needs-info"; run ask; allow; gone; tick
check "you did, while the hand-back was owed: nothing is changed or said" 'settled "" && [ "$(parks)" = 0 ]'
looped; refuse "issues/1/events|add-label factory:needs-info"; run ask; allow; gone; tick
check "nor when the claim is not known" 'settled "" && [ "$(parks)" = 0 ]'
looped; FAKE_GH_FAIL_LABEL=factory:needs-info run ask
check "GitHub took half of the change: owed" '[ -z "$(labels_of 1)" ] && [ "$(jq -r .owed.add "$(A)")" = factory:needs-info ]'
FAKE_GH_FAIL_LABEL=factory:needs-info tick; check "still" '[ -z "$(labels_of 1)" ] && [ -e "$(A)" ]'
tick; check "and the other half follows" 'settled factory:needs-info && [ "$(parks)" = 1 ]'
# wrapped CASES : gh, with these cases before the fake one.
wrapped() { mkdir "$W/bin"; printf '#!/usr/bin/env bash\nG="%s/fake/gh"; W="%s"; case "$*" in\n%s\nesac\nexec "$G" "$@"\n' "$HERE" "$W" "$1" > "$W/bin/gh"; chmod +x "$W/bin/gh"; PATH="$W/bin:$PATH"; }
looped; wrapped '"issue edit "*"--add-label factory:needs-info"*) [ -e "$W/half" ] || { : > "$W/half"; "$G" issue edit 1 --remove-label factory:in-progress; echo events > "$FAKE_GH_DIR/refuse"; exit 1; } ;;'; run ask
check "half of it, and then GitHub is away: owed" '[ "$(labels_of 1)" = "" ] && [ -e "$(A)" ]'
allow; tick; check "its own change by the time of it" 'settled factory:needs-info && [ "$(parks)" = 1 ]'

echo "== labels: you answer before GitHub has the question"
goes_on() { [ "$RC" -eq 0 ] && settled factory:human-review && [ "$(parks)" = 0 ] && grep -q "Half up\." "$(last_run_dir)/guidance.md"; }
looped; refuse "^issue comment 1"; run ask; allow; next_second; say_on 1 "Half up."; next_second; ready_again 1; run ask 1
check "the label was there: the question does not come after the answer, and the work goes on" goes_on
looped; refuse "add-label factory:needs-info"; run ask; allow; next_second; say_on 1 "Half up."; next_second; tick
check "the label was owed too: it comes, without the question" 'settled factory:needs-info && [ "$(parks)" = 0 ]'
ready_again 1; run ask 1; check "and the answer counts" goes_on
looped; refuse "add-label factory:needs-info"; run ask; allow; next_second; say_on 1 "Half up."; swap_1 in-progress ready-to-implement; run ask 1
check "also when you put the issue back yourself" goes_on
looped; refuse "^issue comment 1"; run ask; allow; next_second; say_on 1 "Me too." stranger; next_second; tick
check "what somebody else writes is no answer: the question is posted" 'settled factory:needs-info && [ "$(parks)" = 1 ]'

echo "== labels: GitHub shows old events right after the claim"
stale='"issue edit "*"--add-label factory:in-progress"*) "$G" api repos/me/demo/issues/1/events > "$W/old"; echo "$STALE" > "$W/left" ;;
"api repos/"*"/issues/1/events"*) n="$(cat "$W/left" 2>/dev/null || echo 0)"; [ "$n" = 0 ] || { echo $((n - 1)) > "$W/left"; cat "$W/old"; exit 0; } ;;'
for STALE in 1 3; do
  export STALE; setup; run ask; next_second; say_on 1 "Half up."; ready_again 1; next_second; wrapped "$stale"; run ask 1
  check "$STALE time(s): the claim of the run before is not taken for its own" '[ "$RC" -eq 0 ] && settled factory:human-review && grep -q "issue #1 -> factory:human-review" <<<"$OUT"'
done; unset STALE

echo "== labels: the other ends of a run"
looped; refuse "add-label factory:human-review"; run good; C0="$(cat "$FAKE_CLAUDE_DIR"/*.count | paste -sd " " -)"
check "the pull request is open: the run is good, owes the label, and does not say that it is there" '[ "$RC" -eq 0 ] && ! grep -q -- "-> factory:human-review" <<<"$OUT" && [ "$(jq -r .outcome "$(last_run_dir)/run.json")" = pr_opened ] && owes factory:human-review && [ "$(jq length "$FAKE_GH_DIR/prs.json")" = 1 ]'
next_second; add_review me comment "Explain it."; next_second; allow; tick
check "the loop puts it on, and starts nothing for it" 'settled factory:human-review && [ "$(cat "$FAKE_CLAUDE_DIR"/*.count | paste -sd " " -)" = "$C0" ]'
next_second; request_changes; run good
check "what you wrote on the pull request before the label came is worked on" '[ "$RC" -eq 0 ] && jq -e "[.[].body] | any(test(\"Explain it\"))" "$(last_run_dir)/review-items.json" >/dev/null'
looped; refuse "add-label factory:human-review"; run good; sed -i.bak 's/factory:human-review/factory:awaiting-review/' "$(A)"; allow; tick
check "owed by an older version, under the old name: the loop puts on the new one" 'settled factory:human-review'
looped; make_bug; refuse "add-label factory:fix-review"; run bug-good 2
check "a root cause: posted, and owes the label" '[ "$RC" -eq 0 ] && owes factory:fix-review 2 && grep -q "Factory investigated this bug" "$FAKE_GH_DIR/comments/2.md"'
allow; tick; approve 2; run bug-good 2
check "the loop puts it on, and the fix follows the approval" '[ "$RC" -eq 0 ] && settled factory:human-review 2'
looped; refuse "add-label factory:ready-to-implement"; run usage-limit
check "a usage limit: the way back to the queue is owed" '[ "$RC" -eq 7 ] && owes factory:ready-to-implement'
allow; rm -f "$FACTORY_HUB_DIR/watch/paused-until"; tick
check "and made at the next check" 'settled factory:ready-to-implement && [ "$(grep -c "Claude Code reached its usage limit" "$FAKE_GH_DIR/comments/1.md")" = 1 ]'
sw; echo WATCH=true >> "$ST/config.conf"; also_on_main docs/x.md hello; ci "$H" ext failure; ci "$M" ext success; touch "$FAKE_CLAUDE_DIR/review-nocommit"; steward; refuse "remove-label factory:in-progress"; run good
check "a round of the steward: pushed, and owes that its claim goes" '[ "$RC" -eq 0 ] && [ "$(jq -c "[.owed.remove, .owed.add]" "$(A)")" = "[[\"factory:in-progress\"],null]" ] && [ "$(labels_of 1)" = factory:human-review,factory:in-progress ]'
allow; run good; check "taken off by the next run" 'settled factory:human-review'

echo "== labels: a claim that nothing shows"
looped; refuse "add-label factory:(in-progress|needs-info)"; run good
check "GitHub never took the claim: the issue is ready, and its branch is on origin" '[ "$RC" -ne 0 ] && [ "$(labels_of 1)" = factory:ready-to-implement ] && remote_has factory/feat-1 && [ "$(jq -r .owed.add "$(A)")" = factory:needs-info ]'
allow; tick; check "the branch names the run: handed back" 'settled factory:needs-info && [ "$(parks)" = 1 ]'
looped; refuse "issues/1/events|add-label factory:needs-info"; run ask; allow; tick
check "which event the claim was is not known: the branch and one claim are enough" 'settled factory:needs-info'
looped; refuse "issues/1/events|add-label factory:needs-info"; run ask; allow; swap_1 in-progress ready-to-implement; swap_1 ready-to-implement in-progress; tick
check "not with a second claim: kept, and the status shows it" 'owes factory:needs-info && [ "$(parks)" = 0 ] && [ "$(desk | jq ".repos[0].unfinished | length")" = 1 ]'
unset FACTORY_BATCH_POLL

finish
