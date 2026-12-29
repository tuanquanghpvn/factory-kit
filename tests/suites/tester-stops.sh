#!/usr/bin/env bash
# weight: 240
# covers: src/run/tester.ts src/lib/tester.ts src/lib/app.ts tests/suites/lib/tester.sh
# shellcheck disable=SC2016,SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/tester.sh
. "$(dirname "$0")/lib/tester.sh"

echo "== the app does not start"
tw "APP_START_CMD='sleep 300 & echo \$! >> \$APP_PIDS; wait'" APP_READY_TIMEOUT=1; go good
check "never ready, nor on the base commit: not this change's fault" 'accepted && [ "$(tried) $(calls tester)" = "could_not_check 0" ] && [ "$(starts)" = 2 ] && pr_body | grep -q "not ready after 1 s\. It does not start on the base commit either" && app_gone'
check "the worktree for the base commit is gone" '! git worktree list | grep -q -- "-base" && [ -z "$(ls -d "$WTD"/*-base 2>/dev/null)" ]'
tw 'APP_START_CMD="[ ! -e test/mul.test.js ] || { echo no such table; exit 3; }; exec node app.js"' MAX_ROUNDS=1; go good
check "it starts on the base commit: that is a failure" '[ "$RC" -eq 6 ] && [ "$(tried) $(calls tester)" = "fail 0" ] && grep -q "does start on the base commit" <<<"$(handed)" && grep -q "no such table" <<<"$(handed)" && grep -q "exit code 3" <<<"$(handed)" && app_gone && ! git worktree list | grep -q -- "-base"'
TMP_PRINT="$(mktemp)"; cat > "$TMP_PRINT" <<'JS'
const fence = '`'.repeat(3);
console.log(fence + '\n@someone\n' + 'y'.repeat(3000000));
JS
tw "APP_START_CMD='[ ! -e test/mul.test.js ] || { node $TMP_PRINT; exit 3; }; exec node app.js'" MAX_ROUNDS=1; go good
check "what it printed is cut, and cannot leave its code block" '[ "$RC" -eq 6 ] && [ "$(handed | wc -c)" -lt 60000 ] && grep -qx "\`\`\`\`" <<<"$(handed)" && grep -q "characters left out" <<<"$(handed)"'
rm -f "$TMP_PRINT"
tw; echo "APP_START_CMD='exit 1'" > .factory/config.conf; git commit -qam x; git push -q origin main; echo "APP_START_CMD='node app.js'" >> "$ST/config.conf"; go good
check "your own start command in the hub wins over the repository's" 'accepted && [ "$(starts) $(tried)" = "1 pass" ]'
tw "APP_START_CMD=''"; rm -f .factory/config.conf; git commit -qam "no start command"; git push -q origin main; go good
check "no start command: it follows the skill" 'accepted && [ "$(tried) $(starts)" = "pass 0" ] && grep -q "names no start command" "$C/tester-1.prompt" && ! grep -q "^PORT=" "$C/tester-1.env" && ! grep -q "{{" "$C/tester-1.prompt"'

tw; git worktree add -q --detach "$WTD/feat-1-base" HEAD; go good
check "one that a killed run left is dropped when the worktree is opened" 'accepted && ! git worktree list | grep -q -- "-base"'
tw MAX_ROUNDS=1; says tester-result-1 "$FAIL1"; go good; git worktree add -q --detach "$WTD/feat-1-base" HEAD
OUT="$("${B}factory-release" 1 --yes 2>&1)"
check "and by a release" 'grep -q "feat-1-base" <<<"$OUT" && ! git worktree list | grep -q -- "-base" && [ ! -e "$WTD/feat-1-base" ]'

echo "== stopped in the middle"
tw; FAKE_SLEEP=60 FAKE_SLEEP_ROLE=tester FAKE_SCENARIO=good "${B}factory-run" > "$W/out" 2>&1 & RUN=$!
for _ in $(seq 1 200); do [ -e "$C/tester-1.pid" ] && break; sleep 0.1; done
check "the app runs while the tester does" '[ "$(starts)" = 1 ] && kill -0 "$(cut -d" " -f1 "$APP_PIDS")"'
kill -TERM "$RUN"; wait "$RUN"; RC=$?; RJ="$(last_run_dir)/run.json"
check "the run ends, with the app, its child and the session" '[ "$RC" -ne 0 ] && app_gone && ! kill -0 "$(cat "$C/tester-1.pid")" 2>/dev/null && [ "$(rjq .outcome)" != pr_opened ]'
tw "APP_READY_CMD='false'" APP_READY_TIMEOUT=60; FAKE_SCENARIO=good "${B}factory-run" > "$W/out" 2>&1 & RUN=$!
for _ in $(seq 1 200); do [ -s "$APP_PIDS" ] && break; sleep 0.1; done
kill -TERM "$RUN"; wait "$RUN"; RC=$?
check "stopped while the app starts: the same" '[ "$RC" -ne 0 ] && [ -s "$APP_PIDS" ] && app_gone && [ "$(calls tester)" = 0 ]'
tw; FAKE_SLEEP=60 FAKE_SLEEP_ROLE=tester FAKE_SCENARIO=good "${B}factory-run" > "$W/out" 2>&1 & RUN=$!
for _ in $(seq 1 200); do [ -e "$C/tester-1.pid" ] && break; sleep 0.1; done
kill -KILL "$RUN"; wait "$RUN" 2>/dev/null
check "killed: the app does not outlive the run" 'for _ in 1 2 3; do app_gone && break; done; app_gone'
agents_go

finish
