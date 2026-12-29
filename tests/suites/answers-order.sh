#!/usr/bin/env bash
# weight: 210
# covers: src/run/pick.ts src/run/preflight.ts src/lib/queue.ts src/watch/stop.ts
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

echo "== answers: usage limit, order and back-pressure"
runnable() { "$HERE/unit/ask" runnable 2>/dev/null; }
finished() { batch_status | jq -c "[.batch.finished[] | [.issue, .outcome]]"; }
setup; run limit-mid; run limit-mid
check "after a usage limit the feature continues, no question asked" '[ "$RC" -eq 0 ] && grep -q -- "--resume sess-fake" "$FAKE_CLAUDE_DIR/implementer-2.args" && ! grep -q "handed this issue back" "$FAKE_GH_DIR/comments/1.md"'
check "the news: it goes on where it stopped, not with an answer" 'jq -s -e ".[-2] | .state == \"again\" and .what == \"going on where it stopped\"" "$ST/news.jsonl" >/dev/null'
setup; run reject-limit; L="$RC"; run good; P="$(last_run_dir)/implementer-1.prompt.md"
check "a round is rejected, then the usage limit: resuming names the findings" '[ "$L" -eq 7 ] && [ "$RC" -eq 0 ] && grep -q "handback\.md" "$P" && grep -q "mul ignores the overflow case" "$(last_run_dir)/handback.md"'
setup; run limit-broken
check "a usage limit, and the work cannot be saved: handed back, not left ready" '[ "$RC" -eq 7 ] && [ "$(labels_of 1)" = "factory:needs-info" ] && [ ! -e "$ST/parked/1" ] && grep -q "could not be saved" "$FAKE_GH_DIR/comments/1.md" && ! grep -q "What it asked" "$FAKE_GH_DIR/comments/1.md"'
setup; run good; next_second; add_review me comment "Rename add."; request_changes; run usage-limit
check "a review round goes back as it was, without saved state" '[ "$RC" -eq 7 ] && [ "$(labels_of 1)" = "factory:changes-requested" ] && [ ! -e "$WTD/feat-1" ] && remote_has factory/feat-1 && [ ! -e "$ST/parked/1" ] && ! grep -q "work so far is kept" "$FAKE_GH_DIR/comments/1.md"'
setup; make_bug; run bug-good 2; approve 2; run usage-limit 2
check "a fix keeps its work and waits for the label" '[ "$RC" -eq 7 ] && [ "$(labels_of 2)" = "factory:needs-info" ] && (. "$ST/parked/2/state.env"; [ "$PARKED_PHASE" = fix ] && [ "$PARKED_REASON" = usage_limit ])'
setup; : > "$FAKE_GH_DIR/calls.log"
check "no saved state here: no open questions, and GitHub is not asked" 'OUT="$("$HERE/unit/ask" open-questions 2>&1)" && [ -z "$OUT" ] && [ ! -s "$FAKE_GH_DIR/calls.log" ]'
git push -q origin main:refs/heads/factory/feat-1
check "ready, branch on origin, no state here: not runnable" 'OUT="$(runnable)" && [ -z "$OUT" ]'
N2="$(new_feature two)"; run good
check "a run without a number skips it and takes the next one" '[ "$RC" -eq 0 ] && [ "$(labels_of "$N2")" = "factory:awaiting-review" ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ]'
git remote set-url origin "$W/nowhere"
check "origin cannot be read: nothing is left out" '[ "$(runnable)" = 1 ]'
setup; N2="$(new_feature two)"; make_bug; run bug-good "$BUG_N"; approve "$BUG_N"; run ask "$N2"; ready_again "$N2"
check "runnable: saved work first, then the rest; an approved root cause keeps its branch on origin" 'remote_has "factory/fix-$BUG_N" && [ "$(runnable | paste -sd " " -)" = "$N2 1 $BUG_N" ]'
setup; export FACTORY_BATCH_POLL=0.3 FAKE_SCENARIO=ask
N2="$(new_feature two)"; N3="$(new_feature three)"
FAKE_SLEEP=4 "${B}factory-batch" start --all >/dev/null 2>&1
# Until the second issue builds: the run of the first has then ended.
for _ in $(seq 1 120); do batch_status | jq -e --argjson n "$N2" '.running | any(.issue == $n and ((.stage // "") | startswith("7.")))' >/dev/null && break; sleep 0.5; done
say_on 1 "Half up."; ready_again 1
agents_go; "${B}factory-batch" wait --timeout 180 >/dev/null 2>&1
check "an answered issue runs again in the same batch, before new work" '[ "$(finished)" = "[[1,\"parked\"],[$N2,\"pr_opened\"],[1,\"pr_opened\"],[$N3,\"pr_opened\"]]" ]'
setup; echo MAX_REVIEW=1 >> "$ST/config.conf"; N2="$(new_feature two)"
"${B}factory-batch" start --all >/dev/null 2>&1; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "an open question counts: no new work at MAX_REVIEW" '[ "$(batch_status | jq -c "[.batch.finished[].issue]")" = "[1]" ] && batch_status | jq -r .batch.halted | grep -q "decisions waiting" && grep -q "Decisions waiting for you: 1 / 1  <- FULL: no new work starts" <<<"$("${B}factory-status" 2>/dev/null)" && [ "$("${B}factory-stats" --json | jq -c .now.questions)" = "[1]" ]'
"${B}factory-stats" > "$W/stats.txt" 2>&1
check "the dashboard counts it, and proposes no new run" 'grep -q "Waiting for you .* 1 / 1 .*questions: #1" "$W/stats.txt" && ! grep -q "ready to run" "$W/stats.txt"'
run ask "$N2"; check "the runner counts it too" '[ "$RC" -eq 3 ]'
say_on 1 "Half up."; ready_again 1; gh issue edit "$N2" --remove-label factory:ready-to-implement --add-label factory:awaiting-review; N3="$(new_feature three)"
run ask --dry-run 1; check "at the limit, the answered issue may be named" '[ "$RC" -eq 0 ]'
"${B}factory-batch" start "$N3" >/dev/null 2>&1; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "a new issue is held by the limit, and stays in the queue" '[ "$(finished)" = "[]" ] && [ "$(batch_status | jq -c .batch.queued)" = "[$N3]" ]'
run ask
check "at the limit, a run without a number takes the answered issue" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = "factory:awaiting-review" ] && [ "$(labels_of "$N3")" = "factory:ready-to-implement" ]'
setup; N2="$(new_feature two)"; run ask 1; ready_again 1
"${B}factory-batch" start --all >/dev/null 2>&1; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "a refused resume is tried once, not at every check" '[ "$(finished)" = "[[1,\"refused\"],[$N2,\"pr_opened\"]]" ]'
setup; N2="$(new_feature two)"; run ask 1; ready_again 1
mkdir "$W/bin"; printf '#!/usr/bin/env bash\ncase "$1 $2 $*" in "issue edit "*needs-info*) exit 1 ;; esac\nexec "%s/fake/gh" "$@"\n' "$HERE" > "$W/bin/gh"; chmod +x "$W/bin/gh"
PATH="$W/bin:$PATH" "${B}factory-batch" start --all >/dev/null 2>&1; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "also when its label could not be set, and it is still ready" '[ "$(labels_of 1)" = "factory:ready-to-implement" ] && [ "$(finished)" = "[[1,\"refused\"],[$N2,\"pr_opened\"]]" ]'
setup; N2="$(new_feature two)"; N3="$(new_feature three)"; export FAKE_SCENARIO=good
FAKE_SLEEP=60 "${B}factory-run" 1 > "$W/by-hand.log" 2>&1 & HAND=$!
until_running 1
FAKE_SLEEP=60 "${B}factory-batch" start 1 "$N2" >/dev/null 2>&1; until_running 2; agents_go; wait "$HAND"; "${B}factory-batch" wait --timeout 120 >/dev/null 2>&1
check "an issue that already runs is skipped, the next one starts" '[ "$(finished)" = "[[$N2,\"pr_opened\"]]" ]'
setup; NS=""; for t in two three four five six; do NS="$NS $(new_feature "$t")"; done; N6="${NS##* }"
FAKE_SLEEP=60 "${B}factory-batch" start 1 >/dev/null 2>&1; until_running 1 7.; QL="$ST/batch/$(cat "$ST/batch/current")/queue.lock"
# Another command holds the queue for 3 s, and is killed the second time.
hold_queue() { rm -f "$W/held"; node --disable-warning=ExperimentalWarning -e 'const [lock, held, s] = process.argv.slice(1), fs = require("fs"), db = new (require("node:sqlite").DatabaseSync)(lock + ".db"); db.exec("PRAGMA busy_timeout = 60000; BEGIN EXCLUSIVE"); fs.writeFileSync(held, ""); setTimeout(() => { fs.unlinkSync(held); db.close(); }, s * 1000)' "$QL" "$W/held" "$1" & HOLDER=$!; for _ in $(seq 1 60); do [ -e "$W/held" ] && break; sleep 0.1; done; }
hold_queue 3; "${B}factory-batch" add "$N6" "$N6" >/dev/null 2>&1
check "the queue is changed only once the one who holds it is done; an issue is queued once" '[ ! -e "$W/held" ] && [ "$(batch_status | jq -c .batch.queued)" = "[$N6]" ]'
hold_queue 60; kill -9 "$HOLDER"; wait "$HOLDER" 2>/dev/null
ADDS=""; for n in $NS; do "${B}factory-batch" add "$n" >/dev/null 2>&1 & ADDS="$ADDS $!"; done
# shellcheck disable=SC2086
wait $ADDS
check "its holder was killed: the queue is free, and changes at the same time lose nothing" '[ "$(batch_status | jq -c ".batch.queued | sort")" = "[$(echo $NS | tr " " ",")]" ]'
"${B}factory-batch" stop --now >/dev/null 2>&1; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
setup; run good; N2="$(new_feature two)"; N3="$(new_feature three)"; N4="$(new_feature four)"; run blocked "$N2"; say_on "$N2" "Half up."; ready_again "$N2"
next_second; add_review me comment "Rename add."; request_changes; gh issue edit "$N4" --remove-label factory:ready-to-implement --add-label factory:awaiting-review
echo MAX_REVIEW=1 >> "$ST/config.conf"; export FAKE_SCENARIO=good
"${B}factory-batch" start "$N3" "$N2" 1 >/dev/null 2>&1; "${B}factory-batch" wait --timeout 120 >/dev/null 2>&1
check "at the limit, saved work and review changes behind a new issue still run, then the batch stops" '[ "$(finished)" = "[[$N2,\"pr_opened\"],[1,\"pr_updated\"]]" ] && [ "$(batch_status | jq -c .batch.queued)" = "[$N3]" ] && batch_status | jq -r .batch.halted | grep -q "decisions waiting"'
unset FACTORY_BATCH_POLL

finish
