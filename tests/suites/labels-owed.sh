#!/usr/bin/env bash
# weight: 150
# covers: src/run/labels.ts src/lib/labels.ts src/lib/github.ts src/watch/owed.ts
# shellcheck disable=SC2016,SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# GitHub refuses the label that ends a run: tried again, then kept for the loop or the next command, and only while the
# issue is still this run's.
export FACTORY_BATCH_POLL=0.3
refuse() { printf '%s\n' "$1" > "$FAKE_GH_DIR/refuse"; [ -z "${2:-}" ] || echo "$2" > "$FAKE_GH_DIR/refuse-times"; }   # PATTERN [TIMES]
allow() { rm -f "$FAKE_GH_DIR/refuse" "$FAKE_GH_DIR/refuse-times"; }
A() { echo "$ST/active/${1:-1}.json"; }
owes() { [ "$(labels_of "${2:-1}")" = factory:in-progress ] && [ "$(jq -r .owed.add "$(A "${2:-1}")")" = "$1" ]; }   # LABEL [N]
settled() { [ "$(labels_of "${2:-1}")" = "$1" ] && [ ! -e "$(A "${2:-1}")" ] && [ ! -e "$ST/bugs/${2:-1}.lock" ]; }     # LABEL [N]
# A check that has no slot for new work.
tick() { cp "$ST/config.conf" "$W/conf"; echo WATCH_MAX_ACTIVE=0 >> "$ST/config.conf"; "${B}factory-watch" tick >/dev/null 2>&1; mv "$W/conf" "$ST/config.conf"; }
swap_1() { gh issue edit 1 --remove-label "factory:$1" --add-label "factory:$2" >/dev/null; }
looped() { setup; echo WATCH=true >> "$ST/config.conf"; }
parks() { [ ! -e "$FAKE_GH_DIR/comments/1.md" ] && echo 0 || grep -c "factory-park:v1" "$FAKE_GH_DIR/comments/1.md"; }

echo "== labels: refused once or twice"
setup; refuse "add-label factory:needs-info" 2; run ask
check "a hand-back tries again, and nothing is left to do" '[ "$RC" -eq 6 ] && settled factory:needs-info && jq -e .back_to_human "$(last_run_dir)/run.json" >/dev/null && [ "$(parks)" = 1 ]'
setup; refuse "add-label factory:awaiting-review" 2; run good
check "so does the end of a good run" '[ "$RC" -eq 0 ] && settled factory:awaiting-review'
setup; refuse "add-label factory:in-progress" 2; run good
check "and a claim" '[ "$RC" -eq 0 ] && settled factory:awaiting-review'

echo "== labels: a hand-back that GitHub refuses"
looped; refuse "add-label factory:needs-info"; run ask
check "it is kept with the claim, and no comment says what the label does not" '[ "$RC" -eq 6 ] && owes factory:needs-info && jq -e ".claim > 0 and (.owed.comment | test(\"park.md\$\"))" "$(A)" >/dev/null && [ "$(parks)" = 0 ] && jq -e ".back_to_human == null" "$(last_run_dir)/run.json" >/dev/null'
check "the human is told" 'grep -q "#1 has the wrong label" "$ST/news.jsonl" && jq -s -e ".[-2] | .what == \"GitHub did not take the label\" and .you == \"nothing while the loop is on; without it, run factory run or factory batch here\"" "$ST/news.jsonl" >/dev/null'
D1="$(desk)"; S1="$("${B}factory-status" --json)"
shown() { jq -e '.unfinished == [{issue: 1, title: "Add mul", label: "factory:needs-info", since: .unfinished[0].since, run_id: .unfinished[0].run_id}] and .elsewhere == [] and .running == []' <<<"$1" >/dev/null; }
check "status --all --json and status --json have it, and do not take it for another machine's" 'shown "$(jq -c ".repos[0]" <<<"$D1")" && shown "$S1"'
check "both texts too" '"${B}factory-status" --all | grep -q "me/demo  #1  Add mul  its run has ended, and GitHub did not take factory:needs-info" && "${B}factory-status" | grep -q "^  #1  Add mul  its run has ended"'
tick; check "still refused at the next check: kept" 'owes factory:needs-info && [ "$(parks)" = 0 ]'
refuse "issues/1/events"; tick; check "nothing is changed while GitHub cannot say whose it is" 'owes factory:needs-info'
allow; tick
check "then the loop finishes it: the label, then the comment" 'settled factory:needs-info && [ "$(parks)" = 1 ] && jq -e .back_to_human "$(last_run_dir)/run.json" >/dev/null && grep -q "#1 needs you" "$ST/news.jsonl" && [ "$(desk | jq -c ".repos[0].unfinished")" = "[]" ]'
say_on 1 "Half up."; ready_again 1; run ask 1
check "and the work goes on with the answer" '[ "$RC" -eq 0 ] && settled factory:awaiting-review && grep -q "Half up\." "$(last_run_dir)/guidance.md"'
looped; refuse "add-label factory:needs-info"; run api-error; allow; tick
check "the news of a label that came late says why the run stopped" 'settled factory:needs-info && jq -s -e "last | .title == \"Factory: #1 needs you\" and .what == \"the run failed\"" "$ST/news.jsonl" >/dev/null'
setup; refuse "add-label factory:needs-info"; run ask; allow; run good
check "without the loop the next run does it first" '[ "$RC" -eq 0 ] && settled factory:needs-info && [ "$(parks)" = 1 ]'
setup; refuse "add-label factory:needs-info"; run ask; allow; FAKE_SCENARIO=ask "${B}factory-batch" answer 1 "Half up." > "$W/ans" 2>&1; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "or the answer to its question" 'settled factory:awaiting-review'
setup; refuse "add-label factory:needs-info"; run ask; allow; "${B}factory-run" --dry-run >/dev/null 2>&1
check "a dry run does not" 'owes factory:needs-info'
"${B}factory-release" 1 --yes >/dev/null 2>&1
check "a release takes its place" 'settled factory:ready-to-implement'
looped; refuse "^issue comment 1"; run ask
check "only the comment is refused: kept too" '[ "$(labels_of 1)" = factory:needs-info ] && [ "$(jq -c "[.owed.remove, .owed.add]" "$(A)")" = "[[],null]" ]'
allow; tick; check "and posted once" 'settled factory:needs-info && [ "$(parks)" = 1 ]'

echo "== labels: the issue is not this run's any more"
looped; refuse "add-label factory:needs-info"; run ask; allow; swap_1 in-progress ready-to-implement; swap_1 ready-to-implement in-progress; tick
check "another run has claimed it since: its label stays, and nothing is said there" 'settled factory:in-progress && [ "$(parks)" = 0 ]'
looped; refuse "add-label factory:needs-info"; run ask; allow; swap_1 in-progress ready-to-implement; tick
check "you have put it back yourself: left as it is" 'settled factory:ready-to-implement && [ "$(parks)" = 0 ]'
looped; refuse "add-label factory:needs-info"; run ask; allow; gh issue close 1; tick
check "closed: left as it is" 'settled factory:in-progress && [ "$(parks)" = 0 ]'
taken() { swap_1 in-progress ready-to-implement; swap_1 ready-to-implement in-progress; }
setup; mkdir "$W/bin"; printf '#!/usr/bin/env bash\ncase "$*" in "pr create"*) "%s" "$@"; "%s" issue edit 1 --remove-label factory:in-progress; "%s" issue edit 1 --add-label factory:in-progress ;; *) exec "%s" "$@" ;; esac\n' "$HERE/fake/gh" "$HERE/fake/gh" "$HERE/fake/gh" "$HERE/fake/gh" > "$W/bin/gh"; chmod +x "$W/bin/gh"; PATH="$W/bin:$PATH"; run good
check "claimed by another run while this one worked: its end changes no label, and says no other" 'settled factory:in-progress && ! grep -q -- "-> factory:awaiting-review" <<<"$OUT" && grep -q "another run has claimed #1 since" <<<"$OUT"'
setup; export FAKE_SCENARIO=ask FAKE_SLEEP=60; "${B}factory-run" 1 > "$W/run.out" 2>&1 & P1=$!
for _ in $(seq 1 100); do [ -e "$FAKE_CLAUDE_DIR/implementer.count" ] && break; sleep 0.2; done; taken; agents_go; wait "$P1"; unset FAKE_SLEEP
check "nor does its hand-back, which says so only here" 'settled factory:in-progress && [ "$(parks)" = 0 ] && grep -q "Another run has claimed the issue since" "$ST/news.jsonl"'
setup; refuse "issues/1/events"; export FAKE_SCENARIO=ask FAKE_SLEEP=60; "${B}factory-run" 1 > "$W/run.out" 2>&1 & P1=$!
for _ in $(seq 1 100); do [ -e "$FAKE_CLAUDE_DIR/implementer.count" ] && break; sleep 0.2; done; taken; allow; agents_go; wait "$P1"; unset FAKE_SLEEP
check "nor when it does not know which claim was its own, and there were two" 'owes factory:needs-info && [ "$(parks)" = 0 ]'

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
goes_on() { [ "$RC" -eq 0 ] && settled factory:awaiting-review && [ "$(parks)" = 0 ] && grep -q "Half up\." "$(last_run_dir)/guidance.md"; }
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
  check "$STALE time(s): the claim of the run before is not taken for its own" '[ "$RC" -eq 0 ] && settled factory:awaiting-review && grep -q "issue #1 -> factory:awaiting-review" <<<"$OUT"'
done; unset STALE

echo "== labels: the other ends of a run"
looped; refuse "add-label factory:awaiting-review"; run good; C0="$(cat "$FAKE_CLAUDE_DIR"/*.count | paste -sd " " -)"
check "the pull request is open: the run is good, owes the label, and does not say that it is there" '[ "$RC" -eq 0 ] && ! grep -q -- "-> factory:awaiting-review" <<<"$OUT" && [ "$(jq -r .outcome "$(last_run_dir)/run.json")" = pr_opened ] && owes factory:awaiting-review && [ "$(jq length "$FAKE_GH_DIR/prs.json")" = 1 ]'
next_second; add_review me comment "Explain it."; next_second; allow; tick
check "the loop puts it on, and starts nothing for it" 'settled factory:awaiting-review && [ "$(cat "$FAKE_CLAUDE_DIR"/*.count | paste -sd " " -)" = "$C0" ]'
next_second; request_changes; run good
check "what you wrote on the pull request before the label came is worked on" '[ "$RC" -eq 0 ] && jq -e "[.[].body] | any(test(\"Explain it\"))" "$(last_run_dir)/review-items.json" >/dev/null'
looped; make_bug; refuse "add-label factory:fix-review"; run bug-good 2
check "a root cause: posted, and owes the label" '[ "$RC" -eq 0 ] && owes factory:fix-review 2 && grep -q "Factory investigated this bug" "$FAKE_GH_DIR/comments/2.md"'
allow; tick; approve 2; run bug-good 2
check "the loop puts it on, and the fix follows the approval" '[ "$RC" -eq 0 ] && settled factory:awaiting-review 2'
looped; refuse "add-label factory:ready-to-implement"; run usage-limit
check "a usage limit: the way back to the queue is owed" '[ "$RC" -eq 7 ] && owes factory:ready-to-implement'
allow; rm -f "$FACTORY_HUB_DIR/watch/paused-until"; tick
check "and made at the next check" 'settled factory:ready-to-implement && [ "$(grep -c "Claude Code reached its usage limit" "$FAKE_GH_DIR/comments/1.md")" = 1 ]'
sw; echo WATCH=true >> "$ST/config.conf"; also_on_main docs/x.md hello; ci "$H" ext failure; ci "$M" ext success; touch "$FAKE_CLAUDE_DIR/review-nocommit"; steward; refuse "remove-label factory:in-progress"; run good
check "a round of the steward: pushed, and owes that its claim goes" '[ "$RC" -eq 0 ] && [ "$(jq -c "[.owed.remove, .owed.add]" "$(A)")" = "[[\"factory:in-progress\"],null]" ] && [ "$(labels_of 1)" = factory:awaiting-review,factory:in-progress ]'
allow; run good; check "taken off by the next run" 'settled factory:awaiting-review'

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
