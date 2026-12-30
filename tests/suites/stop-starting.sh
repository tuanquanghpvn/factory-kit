#!/usr/bin/env bash
# weight: 55
# covers: src/lib/stop.ts src/commands/stop.ts src/run/end.ts bin/factory-stop
# shellcheck disable=SC2016,SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# A stop that comes while something is about to start: nothing works on after it.
export FACTORY_BATCH_POLL=0.3 FAKE_SCENARIO=good

# stop_at WHEN : the next run is asked to stop at that moment: prompt (its prompt is written) or start (the agent's
# process is made right after the signal, which so never reaches it).
stop_at() {
  cat > "$W/stop-at.mjs" <<'JS'
import cp from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
if (/factory-run$/.test(process.argv[1] ?? '')) {
  const { spawn } = cp;
  const { writeFileSync } = fs;
  const stop = () => process.kill(process.pid, 'SIGTERM');
  if (process.env.STOP_AT === 'start') cp.spawn = (command, args, ...rest) => { if (args.includes('stream-json')) stop(); return spawn(command, args, ...rest); };
  else fs.writeFileSync = (file, ...rest) => { writeFileSync(file, ...rest); if (/implement[^/]*prompt/.test(String(file))) stop(); };
  syncBuiltinESMExports();
}
JS
  export STOP_AT="$1" NODE_OPTIONS="--import $W/stop-at.mjs"
}
# The agent would work for a minute; the limit below leaves room for a machine that is busy.
stopped_run() { local t; t="$(date +%s)"; FAKE_SLEEP=60 run good 1; TOOK=$(( $(date +%s) - t )); unset STOP_AT NODE_OPTIONS; }
no_agent() { ! pgrep -f "fake/claude.*$W/" >/dev/null; }
handed_back() { [ "$RC" -eq 143 ] && [ "$(labels_of 1)" = factory:needs-info ] && [ "$(why)" = stopped_by_user ] && [ ! -e "$ST/active/1.json" ]; }

echo "== stop: a run that is about to start its agent"
setup; stop_at prompt; stopped_run
check "asked before the agent starts: it does not start" 'handed_back && [ ! -e "$FAKE_CLAUDE_DIR/implementer.count" ]'
setup; stop_at start; stopped_run
check "asked while the agent starts: the agent is ended, not waited for" 'handed_back && [ "$TOOK" -lt 50 ] && no_agent'

echo "== stop: a run whose reviewer works in the side worktree"
with_claude claude; FAKE_SLEEP=60 FAKE_SLEEP_ROLE=reviewer "${B}factory-run" 1 > "$W/out" 2>&1 & RUN=$!
until_so '[ -e "$W/claude/reviewer.count" ]'; THERE="$(git worktree list | grep -c -- "-side")"; kill -TERM "$RUN"; wait "$RUN"; RC=$?
check "the side worktree goes too, and git does not name it" 'handed_back && no_agent && [ "$THERE" = 1 ] && [ ! -e "$WTD/feat-1-side" ] && ! git worktree list | grep -q -- "-side"'
git worktree add -q --detach "$WTD/feat-1-side" HEAD; OUT="$("${B}factory-release" 1 --yes 2>&1)"
check "one that a killed run left is named and dropped by a release" 'grep -q "feat-1-side" <<<"$OUT" && [ ! -e "$WTD/feat-1-side" ] && ! git worktree list | grep -q -- "-side"'

# at_call PATTERN COMMAND : COMMAND runs once, right before gh is called with something that matches.
at_call() {
  mkdir -p "$W/bin"
  printf '#!/usr/bin/env bash\ncase "$*" in %s) if (set -C; : > "%s") 2>/dev/null; then %s >/dev/null 2>&1; fi ;; esac\nexec "%s" "$@"\n' "$1" "$W/asked" "$2" "$HERE/fake/gh" > "$W/bin/gh"
  chmod +x "$W/bin/gh"; PATH="$W/bin:$PATH"
}
ended() { until_so '[ ! -e "$ST/batch/worker.lock" ] && grep -qx done "$ST"/batch/*/state' && no_agent && [ "$(batch_status | jq ".running | length")" = 0 ]; }
untouched() { [ -e "$W/asked" ] && [ "$(labels_of 1)" = factory:ready-to-implement ] && [ ! -e "$FAKE_CLAUDE_DIR/implementer.count" ]; }

echo "== stop: a batch that is about to start a run"
# Only a call of the worker itself counts.
setup; at_call '"issue list"*' "{ [ \"\$PPID\" = \"\$(cat \"$ST/batch/worker.lock/pid\")\" ] && \"${B}factory-batch\" stop --now || rm \"$W/asked\"; }"
FAKE_SLEEP=20 "${B}factory-batch" start 1 >/dev/null 2>&1
check "asked while the batch looks at the next issue: its run does not start" 'ended && untouched && [ "$(batch_status | jq ".batch.finished | length")" = 0 ]'

echo "== stop: a check of the loop that is about to start something"
looped() { setup; echo WATCH=true >> "$ST/config.conf"; at_call "$1" "\"${B}factory-stop\" $2"; FAKE_SLEEP="$3" "${B}factory-watch" tick >/dev/null 2>&1; }
looped '"issue list"*' --now 20
check "factory stop --now during a check: no batch starts" 'untouched && [ ! -e "$ST/batch/current" ] && jq -e "[.repos[].started // [] | length] | add == 0" "$FACTORY_HUB_DIR/watch/last-tick.json" >/dev/null'
looped '"auth status"*' --now 20
check "and one that is just starting is stopped" 'ended && [ -e "$W/asked" ] && [ "$(labels_of 1)" != factory:in-progress ] && [ -e "$ST/batch/$(cat "$ST/batch/current")/stop-now" ]'
looped '"auth status"*' "" 1
check "factory stop without --now: what has just started finishes, and nothing after it" 'ended && B1="$ST/batch/$(cat "$ST/batch/current")" && [ -e "$B1/stop" ] && [ ! -e "$B1/stop-now" ]'
at_loop() { setup; echo WATCH=true >> "$ST/config.conf"; at_call "$1" "\"${B}factory-loop\" stop --now"; FAKE_SLEEP=20 "${B}factory-watch" tick >/dev/null 2>&1; }
at_loop '"issue list"*'
check "factory loop stop --now during a check: no batch starts" 'untouched && [ ! -e "$ST/batch/current" ]'
at_loop '"auth status"*'
check "and one that is just starting is stopped" 'ended && [ "$(labels_of 1)" != factory:in-progress ] && [ -e "$ST/batch/$(cat "$ST/batch/current")/stop-now" ]'
setup; echo WATCH=true >> "$ST/config.conf"; gh issue edit 1 --remove-label factory:ready-to-implement
add_pr 7 me false "x" factory:review-requested; at_call '"pr list"*|"issue list"*' "\"${B}factory-stop\" --now"; "${B}factory-watch" tick >/dev/null 2>&1; sleep 2
check "a code review neither" '[ -e "$W/asked" ] && [ ! -e "$ST/reviews/watch-pr7.log" ] && [ ! -e "$ST/reviews/active/7/pid" ]'
unset FACTORY_BATCH_POLL
finish
