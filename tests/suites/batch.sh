#!/usr/bin/env bash
# weight: 200
# covers: src/batch/worker.ts src/batch/queue.ts src/batch/state.ts src/batch/status.ts src/batch/control.ts src/commands/batch.ts src/run/preflight.ts bin/factory-batch
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

echo "== Claude Code does not start -> stops before claiming"
setup
FAKE_CLAUDE_BROKEN=1 run good
check "exit 5, nothing claimed, issue still ready" '[ "$RC" -eq 5 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && ! remote_has factory/feat-1 && [ ! -e $WTD/feat-1 ]'
check "the reason is shown and recorded" 'grep -q "Claude Code did not start: Invalid API key" <<<"$OUT" && [ "$(jq -r .reason_category "$(last_run_dir)/run.json")" = claude_unavailable ]'
CLAUDECODE=1 run good
check "started from inside a Claude session: check and agents still run" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = "factory:awaiting-review" ]'
check "the check is one cheap call" 'grep -q -- "--max-turns 1 --model haiku" "$FAKE_CLAUDE_DIR/check.log"'
rm -f "$FAKE_CLAUDE_DIR/check.log"
gh issue edit 1 --remove-label factory:awaiting-review --add-label factory:ready-to-implement >/dev/null
echo 'CLAUDE_PREFLIGHT=false' >> $ST/config.conf
run good --dry-run
check "CLAUDE_PREFLIGHT=false (and dry runs) skip the check" '[ "$RC" -eq 0 ] && [ ! -e "$FAKE_CLAUDE_DIR/check.log" ]'

echo "== batch: started from a Claude session, runs in the background"
setup
export FACTORY_BATCH_POLL=0.3 FAKE_SCENARIO=good
new_feature "Add sub" >/dev/null
OUT="$(FAKE_CLAUDE_BROKEN=1 "${B}factory-batch" start --all 2>&1)"; RC=$?
check "Claude Code does not start -> batch refused at once, nothing started" '[ "$RC" -ne 0 ] && grep -q "Claude Code did not start: Invalid API key" <<<"$OUT" && [ -z "$(ls $ST/batch | grep -v "^current$")" ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ]'
rm -f "$FAKE_CLAUDE_DIR/check.log"
OUT="$(CLAUDECODE=1 CLAUDE_CODE_ENTRYPOINT=cli FAKE_SLEEP=60 "${B}factory-batch" start --all 2>&1)"; RC=$?
check "start returns at once with a batch id" '[ "$RC" -eq 0 ] && grep -q "batch .* started: every ready issue, one at a time" <<<"$OUT"'
until_running 1
S="$(batch_status)"
check "status: the running issue, its step and time" '[ "$(jq ".running[0].issue" <<<"$S")" = 1 ] && [ -n "$(jq -r ".running[0].stage" <<<"$S")" ] && [ "$(jq -r ".running[0].title" <<<"$S")" = "Add mul" ] && [ "$(jq -c ".batch.queued" <<<"$S")" = "[2]" ]'
check "a second batch is refused while one runs" '! "${B}factory-batch" start --all >/dev/null 2>&1'
ST_TXT="$("${B}factory-status" 2>/dev/null)"
check "factory-status shows what runs on this machine" 'grep -q "On this machine" <<<"$ST_TXT" && grep -q "#1  Add mul" <<<"$ST_TXT"'
agents_go; "${B}factory-batch" wait >/dev/null 2>&1
S="$(batch_status)"
check "both issues done one after the other, PRs opened" '[ "$(jq -r ".batch.state" <<<"$S")" = done ] && [ "$(jq -c "[.batch.finished[] | [.issue, .outcome]]" <<<"$S")" = "[[1,\"pr_opened\"],[2,\"pr_opened\"]]" ] && [ "$(labels_of 2)" = "factory:awaiting-review" ]'
check "one Claude check for the whole batch" '[ "$(wc -l < "$FAKE_CLAUDE_DIR/check.log" | tr -d " ")" = 1 ]'
check "agents started without the Claude session markers" '! grep -q "^CLAUDECODE=" "$FAKE_CLAUDE_DIR/implementer-1.env" && ! grep -q "^CLAUDE_CODE_ENTRYPOINT=" "$FAKE_CLAUDE_DIR/implementer-1.env"'
check "nothing left marked as running" '[ "$(batch_status | jq ".running | length")" = 0 ] && [ -z "$(ls $ST/active)" ]'
echo '{"pid": 1, "run' > "$ST/active/98.json"; echo '{"pid": 1}' > "$ST/active/99.json"; chmod 000 "$ST/active/99.json"
check "status works while a run writes or removes its entry" '"${B}factory-batch" status | grep -q "^Batch " && [ "$(batch_status | jq ".running | length")" = 0 ] && [ -e "$ST/active/98.json" ]'
rm -f "$ST/active/98.json" "$ST/active/99.json"
check "log N shows the issue log" '"${B}factory-batch" log 2 | grep -q "draft PR"'
echo 'ALLOWED_AUTHORS="someone-else"' >> $ST/config.conf
N3="$(new_feature "Add div")"
"${B}factory-batch" start --all >/dev/null 2>&1; "${B}factory-batch" wait >/dev/null 2>&1
check "--all: an issue refused once is not retried forever" '[ "$(batch_status | jq -c "[.batch.finished[] | [.issue, .outcome]]")" = "[[$N3,\"refused\"]]" ]'
sed -i.bak '/someone-else/d' $ST/config.conf
check "the batch records the kit, repository and data folder it runs with" 'M="$ST/batch/$(cat "$ST/batch/current")/meta.json"; [ "$(jq -r .repo "$M")" = "$(pwd -P)" ] && [ "$(jq -r .data "$M")" = "$ST" ] && [ -n "$(jq -r .kit_version "$M")" ]'
mkdir "$W/kitA"; (cd "$KIT_SRC" && tar cf - --exclude=./.git --exclude=./tests .) | (cd "$W/kitA" && tar xf -)
N4="$(new_feature "Add pow")"
(cd src && "$W/kitA/bin/factory-batch" start "$N4" >/dev/null 2>&1); "${B}factory-batch" wait >/dev/null 2>&1
check "a batch keeps the kit it started from (another version on PATH)" 'grep -q "kit: .*kitA" "$ST/batch/$(cat "$ST/batch/current")/issue-$N4.log"'

echo "== batch: stop after the current issue"
setup
export FACTORY_BATCH_POLL=0.3 FAKE_SCENARIO=good
N2="$(new_feature "Add sub")"
FAKE_SLEEP=60 "${B}factory-batch" start 1 "$N2" >/dev/null 2>&1
until_running 1
"${B}factory-batch" stop >/dev/null 2>&1
agents_go; "${B}factory-batch" wait >/dev/null 2>&1
check "running issue finished, next one not started" '[ "$(batch_status | jq -c "[.batch.finished[].issue]")" = "[1]" ] && [ "$(labels_of 1)" = "factory:awaiting-review" ] && [ "$(labels_of "$N2")" = "factory:ready-to-implement" ]'

echo "== batch: parallel, then stop now -> issues handed back"
setup
export FACTORY_BATCH_POLL=0.3 FAKE_SCENARIO=good
N2="$(new_feature "Add sub")"
FAKE_SLEEP=30 "${B}factory-batch" start 1 "$N2" --parallel 2 >/dev/null 2>&1
check "two issues work at the same time, each in its own worktree" 'until_running 2 "7." && [ -d $WTD/feat-1 ] && [ -d "$WTD/feat-$N2" ]'
AGENTS="$(pgrep -f "fake/claude.*$W/")"   # of this world only: other suites may run at the same time
"${B}factory-batch" stop --now >/dev/null 2>&1
"${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
S="$(batch_status)"
check "stopped issues handed back with stopped_by_user" '[ "$(jq -c "[.batch.finished[] | .reason_category] | unique" <<<"$S")" = "[\"stopped_by_user\"]" ] && [ "$(labels_of 1)" = "factory:needs-info" ] && [ "$(labels_of "$N2")" = "factory:needs-info" ]'
check "the agents were stopped too" '[ -n "$AGENTS" ] && ! pgrep -f "fake/claude.*$W/" >/dev/null && [ -z "$(ls $ST/active)" ]'
check "the stop is in the history" '[ "$(jq -r "select(.issue == 1) | .reason_category" $ST/history/runs.jsonl | tail -n 1)" = stopped_by_user ]'

echo "== batch: stops starting issues when the base branch is red or decisions pile up"
BASELINE=full setup
export FACTORY_BATCH_POLL=0.3 FAKE_SCENARIO=good
N2="$(new_feature "Add sub")"
printf 'function add(a, b) { return a - b; }\nmodule.exports = { add };\n' > src/math.js
git commit -q -am "break main"; git push -q origin main
"${B}factory-batch" start --all >/dev/null 2>&1; "${B}factory-batch" wait >/dev/null 2>&1
S="$(batch_status)"
check "red base: one attempt, then the batch stops" '[ "$(jq ".batch.finished | length" <<<"$S")" = 1 ] && jq -r ".batch.halted" <<<"$S" | grep -q "base branch" && [ "$(labels_of "$N2")" = "factory:ready-to-implement" ]'
git revert --no-edit HEAD >/dev/null; git push -q origin main
echo 'MAX_REVIEW=1' >> $ST/config.conf
"${B}factory-batch" start --all >/dev/null 2>&1; "${B}factory-batch" wait >/dev/null 2>&1
S="$(batch_status)"
check "MAX_REVIEW counts runs in flight: one PR, then the batch waits for you" '[ "$(jq -c "[.batch.finished[].outcome]" <<<"$S")" = "[\"pr_opened\"]" ] && jq -r ".batch.halted" <<<"$S" | grep -q "decisions waiting"'
sed -i.bak '/^MAX_REVIEW=1$/d' "$ST/config.conf"; echo 'REVIEWERS="nope"' >> "$ST/config.conf"
"${B}factory-batch" start --all >/dev/null 2>&1; "${B}factory-batch" wait >/dev/null 2>&1
check "a wrong reviewer setting stops it too, and the reason names it" '[ "$(batch_status | jq ".batch.finished | length")" = 1 ] && batch_status | jq -r .batch.halted | grep -q "reviewer setting"'
unset FACTORY_BATCH_POLL

finish
