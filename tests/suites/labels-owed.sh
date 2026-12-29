#!/usr/bin/env bash
# weight: 150
# covers: src/run/labels.ts src/lib/labels.ts src/lib/github.ts src/watch/owed.ts tests/suites/lib/labels-owed.sh
# shellcheck disable=SC2016,SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/labels-owed.sh
. "$(dirname "$0")/lib/labels-owed.sh"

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
setup; mkdir "$W/bin"; printf '#!/usr/bin/env bash\ncase "$*" in "pr create"*) "%s" "$@"; "%s" issue edit 1 --remove-label factory:in-progress; "%s" issue edit 1 --add-label factory:in-progress ;; *) exec "%s" "$@" ;; esac\n' "$HERE/fake/gh" "$HERE/fake/gh" "$HERE/fake/gh" "$HERE/fake/gh" > "$W/bin/gh"; chmod +x "$W/bin/gh"; PATH="$W/bin:$PATH"; run good
check "claimed by another run while this one worked: its end changes no label, and says no other" 'settled factory:in-progress && ! grep -q -- "-> factory:awaiting-review" <<<"$OUT" && grep -q "another run has claimed #1 since" <<<"$OUT"'
setup; export FAKE_SCENARIO=ask FAKE_SLEEP=60; "${B}factory-run" 1 > "$W/run.out" 2>&1 & P1=$!
for _ in $(seq 1 100); do [ -e "$FAKE_CLAUDE_DIR/implementer.count" ] && break; sleep 0.2; done; taken; agents_go; wait "$P1"; unset FAKE_SLEEP
check "nor does its hand-back, which says so only here" 'settled factory:in-progress && [ "$(parks)" = 0 ] && grep -q "Another run has claimed the issue since" "$ST/news.jsonl"'
setup; refuse "issues/1/events"; export FAKE_SCENARIO=ask FAKE_SLEEP=60; "${B}factory-run" 1 > "$W/run.out" 2>&1 & P1=$!
for _ in $(seq 1 100); do [ -e "$FAKE_CLAUDE_DIR/implementer.count" ] && break; sleep 0.2; done; taken; allow; agents_go; wait "$P1"; unset FAKE_SLEEP
check "nor when it does not know which claim was its own, and there were two" 'owes factory:needs-info && [ "$(parks)" = 0 ]'

finish
