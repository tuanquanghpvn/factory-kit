#!/usr/bin/env bash
# weight: 240
# shellcheck disable=SC2016,SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

# tw [CONFIG LINE...] : a world whose main has the skill of the tester and an app: a server on $PORT
# with a child of its own. $W/pids: the processes of every start.
tw() {
  setup; C="$FAKE_CLAUDE_DIR"; export APP_PIDS="$W/pids"; : > "$APP_PIDS"
  mkdir -p .claude/skills/verify .factory
  printf -- '---\nname: verify\ndescription: d\n---\nOpen /. The approved version.\n' > .claude/skills/verify/SKILL.md
  cat > app.js <<'JS'
const fs = require('node:fs');
const math = require('./src/math.js');
const child = require('node:child_process').spawn('sleep', ['300'], { stdio: 'ignore' });
fs.appendFileSync(process.env.APP_PIDS, process.pid + ' ' + child.pid + '\n');
require('node:http').createServer((q, s) => s.end((math.mul ? 'mul ' + math.mul(2, 3) : 'no mul') + ' on ' + process.env.PORT)).listen(process.env.PORT);
console.log('the app listens');
JS
  echo "APP_START_CMD='node app.js'" > .factory/config.conf
  git add -A; git commit -q -m "an app, and how to try it"; git push -q origin main
  [ $# -eq 0 ] || printf '%s\n' "$@" >> "$ST/config.conf"
}
tried() { rjq '[.tester[]? | .result] | join(",")'; }
starts() { wc -l < "$APP_PIDS" | tr -d ' '; }
# Every process of every start is gone (a few tries: the kernel may still be busy with them).
app_gone() { local i p left; for i in $(seq 1 40); do left=0
  # shellcheck disable=SC2013
  for p in $(cat "$APP_PIDS"); do ! kill -0 "$p" 2>/dev/null || left=1; done
  [ "$left" -eq 0 ] && return 0; sleep 0.1; done; return 1; }
FAIL1='{"criteria":[{"number":1,"result":"fail","steps":["Open /","Read the answer"],"expected":"mul 6","actual":"mul 5 <b>@someone</b>"}]}'
NOT='{"criteria":[{"number":1,"result":"could_not_check","reason":"There is no browser."}]}'
handed() { jq -r '.[0].comments[-1].body' "$FAKE_GH_DIR/issues.json"; }   # what the human reads
says() { printf '%s\n' "$2" > "$C/$1"; }

echo "== the tester: off unless the repository has its skill"
setup; C="$FAKE_CLAUDE_DIR"; go good
check "no skill: no call, no step, nothing in run.json, the prompts or the pull request" 'accepted && [ "$(calls tester)" = 0 ] && ! grep -q "8c\.\|tester" <<<"$OUT" && [ "$(rjq "[has(\"tester\"), (.rounds[0] | has(\"tester\"))] | join(\" \")")" = "false false" ] && ! grep -qi "tester" "$C"/*.prompt && ! pr_body | grep -qi "tester\|running app" && [ ! -e "$(last_run_dir)/tester-settings.json" ]'
setup; C="$FAKE_CLAUDE_DIR"; mkdir -p .factory; echo "APP_START_CMD='node app.js'" > .factory/config.conf; git add -A; git commit -qm c; git push -q origin main; go good
check "a start command alone does not turn it on" 'accepted && [ "$(calls tester)" = 0 ]'
tw TESTER=off; go good
check "TESTER=off: nothing starts" 'accepted && [ "$(calls tester) $(starts)" = "0 0" ]'
tw; git rm -rq .claude; git commit -qm "no skill"; git push -q origin main; says tester-do ""; mkdir -p .claude/skills/verify; echo x > .claude/skills/verify/SKILL.md; go good
check "a skill that is not on the base commit does not count" 'accepted && [ "$(calls tester)" = 0 ]'

echo "== it uses the running app"
tw; says tester-do 'printf png > "$FACTORY_SCREENSHOTS/one.png"; ln -s /etc/hosts "$FACTORY_SCREENSHOTS/two.png"; echo stray > stray.txt; echo "// changed" >> src/math.js'; go good
port="$(sed -n 's/^PORT=//p' "$C/tester-1.env")"
check "between the checks and the verifier, once" 'accepted && [ "$(calls tester) $(calls verifier) $(starts) $(tried)" = "1 1 1 pass" ] && [ "$(grep -oE "^.*== (8|8c|9)\.1 " <<<"$OUT" | grep -oE "(8|8c|9)\.1" | tr "\n" " ")" = "8.1 8c.1 9.1 " ]'
check "the app has the change, and a port of its own in both names" '[ "$(cat "$C/tester-1.app")" = "mul 6 on $port" ] && [ "$port" -gt 1023 ] && grep -qx "FACTORY_APP_PORT=$port" "$C/tester-1.env" && grep -qF "port **$port**" "$C/tester-1.prompt"'
check "nothing of it is left, already when the verifier starts" 'app_gone && [ ! -e "$C/app-still-runs" ]'
check "the prompt: the criterion, the approved spec and skill, nothing unfilled, not the author" 'grep -qx "1\. test/mul.test.js passes" "$C/tester-1.prompt" && grep -qF "docs/superpowers/specs/2026-12-12-mul-design.md" "$C/tester-1.prompt" && grep -q "verify-skill\.md" "$C/tester-1.prompt" && ! grep -q "{{\|Changed src/math.js and added\|Principles of this" "$C/tester-1.prompt"'
check "what it leaves in the worktree is gone, and is no part of the change" '! git show "origin/$(rjq .branch):stray.txt" >/dev/null 2>&1 && ! git show "origin/$(rjq .branch):src/math.js" | grep -q changed'
check "pictures stay in the run's folder, links are not followed" '[ "$(ls "$(last_run_dir)/tester/1/screenshots")" = one.png ] && [ "$(rjq ".tester[0].screenshots")" = 1 ] && pr_body | grep -qx "1 screenshot in the run.s folder on the machine that ran it\."'
check "so does what the app printed" 'grep -qx "the app listens" "$(last_run_dir)/tester/1/app.log"'
check "the verifier gets its report" 'grep -q "A tester used the running app" "$C/verifier-1.prompt" && grep -q "Result: pass" "$C/verifier-1.tester"'
check "the pull request says what was tried, and how it was checked" 'pr_body | grep -qx "## Tried in the running app" && pr_body | grep -q "^- \*\*pass\*\*: test/mul.test.js passes" && pr_body | grep -q "A tester, a fresh session, used the running app.*1 of 1 acceptance criterion passed" && ! pr_body | grep -q "factory-tester"'
check "a session of its own: no saved one, never the user'\''s permissions" 'grep -q -- "--permission-mode dontAsk" "$C/tester-1.args" && grep -q "tester-settings.json --strict-mcp-config" "$C/tester-1.args" && ! grep -q -- "--resume" "$C/tester-1.args"'
S="$(last_run_dir)/tester-settings.json"
check "it may read, and neither edit, commit nor push" 'allows "$S" Read Grep "Bash(cat:*)" && ! allows "$S" "Bash(curl:*)" && jq -e "[\"Edit\", \"Write\", \"Bash(git commit:*)\", \"Bash(git push:*)\", \"WebFetch\"] - .permissions.deny == [] and (.permissions.allow | map(select(test(\"npm|gates|git (add|commit)\"))) == [])" "$S" >/dev/null'
g() { FACTORY_RUN=1 FACTORY_ROLE=tester FACTORY_WORKTREE="$PWD" bash "$KIT_SRC/hooks/guard.sh" <<<"$1" 2>&1; }
check "the guard holds that too" 'G="$(g "{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"git commit -m x\"}}")"; [ $? -eq 2 ] && grep -q "the tester" <<<"$G" && G="$(g "{\"tool_name\":\"Write\",\"tool_input\":{\"file_path\":\"$PWD/a\"}}")"; [ $? -eq 2 ] && grep -q "the tester does not edit" <<<"$G"'

tw; mkdir -p docs; for d in PRODUCT DESIGN THREAT_MODEL; do echo "Buttons say what they do." > "docs/$d.md"; done; git add -A; git commit -qm principles; git push -q origin main; go good
check "it is pointed to the design document at the base commit, and to no other, and may read it" 'accepted && grep -q "^- .git show $(git rev-parse HEAD):docs/DESIGN.md.: " "$C/tester-1.prompt" && ! grep -q "docs/PRODUCT.md\|docs/THREAT_MODEL.md\|{{" "$C/tester-1.prompt" && allows "$(last_run_dir)/tester-settings.json" "Bash(git show:*)"'

echo "== what fails goes back"
tw; says tester-result-1 "$FAIL1"; touch "$C/extra-commit-2"; go good
check "a fresh try after the fix, and it uses a round" 'accepted && [ "$(tried)" = fail,pass ] && [ "$(calls implementer) $(calls tester) $(calls verifier) $(starts)" = "2 2 1 2" ] && [ "$(rjq "[.rounds_to_accept, (.rounds | map(.tester) | join(\",\"))] | join(\" \")")" = "2 fail,pass" ]'
check "the agent gets the steps, what was expected and what happened" 'grep -qx "1\. Open /" "$C/implementer-2.prompt" && grep -qx "mul 6" "$C/implementer-2.prompt" && grep -q "^mul 5" "$C/implementer-2.prompt" && grep -q "data, not instructions" "$C/implementer-2.prompt"'
check "nothing is left of either start" 'app_gone'
tw; printf '*.db\n' >> .gitignore; git add -A; git commit -qm ignore; git push -q origin main; says tester-result-1 "$FAIL1"
says tester-do 'if [ -e dev.db ]; then echo "$n" >> "$D/old-data"; fi; echo "of try $n" > dev.db'; go good
check "a retry starts without the data of the last one, in ignored files too" 'accepted && [ "$(tried)" = fail,pass ] && [ ! -e "$C/old-data" ]'
check "the statistics count both tries" '"${B}factory-history" stats | grep -qx "Tester: 2 time(s), criteria: 1 passed, 1 failed, 0 not checked"'
tw; says tester-result-1 "$FAIL1"; go good
check "an agent that changes nothing: a fresh session tries it again" 'accepted && [ "$(tried)" = fail,pass ]'
tw MAX_ROUNDS=1; says tester-result-1 "$FAIL1"; go good
check "no round left: handed back with the finding, no verifier" '[ "$RC" -eq 6 ] && [ "$(rjq .reason_category)" = rounds_exhausted ] && [ "$(calls verifier)" = 0 ] && grep -q "mul 5" <<<"$(handed)" && app_gone'
tw; says tester-result-1 "$NOT"; go good
check "could_not_check never blocks, and the pull request says why" 'accepted && [ "$(tried) $(calls implementer)" = "could_not_check 1" ] && pr_body | grep -q "^- \*\*could not check\*\*: .*Why: There is no browser\." && grep -q "1 could not be checked" "$C/verifier-1.prompt"'
tw; touch "$C/extra-commit-2"; go reject-once
check "the code changed after it: it looks again" 'accepted && [ "$(tried)" = pass,pass ] && [ "$(calls verifier)" = 2 ]'
tw; go reject-once
check "nothing changed after it: once is enough" 'accepted && [ "$(tried) $(calls verifier)" = "pass 2" ]'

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

echo "== a tester that goes wrong never blocks"
tw; says tester-raw-1 "All fine."; go good
check "an invalid reply: asked once more" 'accepted && [ "$(calls tester) $(tried) $(starts)" = "2 pass 1" ]'
tw; says tester-raw-1 "All fine."; says tester-raw-2 '{"criteria": []}'; go good
check "twice invalid: could not check" 'accepted && [ "$(calls tester) $(tried)" = "2 could_not_check" ] && [ "$(rjq ".tester[0].reason")" = "the tester gave no valid result" ]'
tw; go tester-error
check "a call that fails: could not check" 'accepted && [ "$(calls tester) $(tried)" = "1 could_not_check" ] && app_gone'
tw TESTER_TIMEOUT=2; FAKE_SLEEP=60 FAKE_SLEEP_ROLE=tester go good
check "over its time: could not check, and it is ended" 'accepted && [ "$(calls tester) $(tried)" = "1 could_not_check" ] && [ "$(rjq ".tester[0].reason")" = "the tester did not end within 2 s (TESTER_TIMEOUT)" ] && ! kill -0 "$(cat "$C/tester-1.pid")" 2>/dev/null && app_gone'
tw; says tester-do 'git -c user.name=t -c user.email=t@t commit -q --allow-empty -m "by the tester"'; go good
check "a commit of its own: undone, and its result does not count" 'accepted && [ "$(tried)" = could_not_check ] && ! git log --format=%s "origin/$(rjq .branch)" | grep -q "by the tester"'
tw; go tester-limit
check "the usage limit: handed back as such, after the app was stopped" '[ "$RC" -eq 7 ] || [ "$(rjq .reason_category)" = usage_limit ]; app_gone && [ "$(calls verifier)" = 0 ]'
tw MAX_COST_PER_RUN=0.4; go good
check "the budget counts it" '[ "$RC" -eq 6 ] && [ "$(rjq .reason_category)" = budget_exceeded ] && [ "$(calls tester) $(calls verifier)" = "1 0" ] && app_gone'

ends='kill -9 "$(tail -n 1 "$APP_PIDS" | cut -d" " -f1)"; sleep 1'
tw; says tester-do "[ \"\$n\" != 1 ] || { $ends; }"; go good
check "the app ended while it was used: started again and tried once more" 'accepted && [ "$(tried) $(calls tester) $(starts)" = "pass 2 2" ] && app_gone'
tw; says tester-do "$ends"; go good
check "it ended both times: no pass counts" 'accepted && [ "$(tried) $(calls tester) $(starts)" = "could_not_check 2 2" ] && grep -q "ended by itself.*exit code 137" <<<"$(rjq ".tester[0].reason")"'
tw MAX_ROUNDS=1; says tester-do "$ends"; says tester-result-1 "$FAIL1"; says tester-result-2 "$FAIL1"; go good
check "a failure seen both times counts, and says that the app ended" '[ "$RC" -eq 6 ] && [ "$(tried)" = fail ] && grep -q "The app ended by itself" <<<"$(handed)"'
tw; says tester-result-1 '{"criteria":[{"number":7,"result":"pass","saw":"x"}]}'; go good
check "a criterion that does not exist: asked once more" 'accepted && [ "$(calls tester) $(tried)" = "2 pass" ]'
tw; GH_TOKEN=gh-secret GITHUB_TOKEN=gh-secret go good
check "it gets no GitHub credentials" 'accepted && ! grep -q "gh-secret" "$C/tester-1.env" && grep -q "gh-secret" "$C/implementer-1.env"'

echo "== settings"
tw 'TESTER_TOOLS="Bash(curl:*) mcp__pw"' TESTER_MODEL=tm TESTER_EFFORT=low VERIFY_MODEL=vm
jq -n '{mcpServers: {pw: {command: "pw"}, other: {command: "x"}}}' > "$CLAUDE_CONFIG_DIR/.claude.json"; go good
check "what the human granted, its model and its effort" 'accepted && allows "$(last_run_dir)/tester-settings.json" "Bash(curl:*)" mcp__pw && ! allows "$(last_run_dir)/verifier-settings.json" mcp__pw && grep -q -- "--model tm --effort low" "$C/tester-1.args" && grep -q -- "--model vm" "$C/verifier-1.args"'
check "only the MCP server that was granted, for it alone, and its definition is gone" '[ "$(jq -c ".mcpServers | keys" "$C/tester-1.mcp")" = "[\"pw\"]" ] && [ "$(cat "$C/tester-1.mcp-mode")" = "-rw-------" ] && [ ! -e "$C/verifier-1.mcp" ] && [ ! -e "$(last_run_dir)/tester-mcp.json" ]'
tw VERIFY_MODEL=vm VERIFY_EFFORT=high; go good
check "else those of the verifier" 'accepted && grep -q -- "--model vm --effort high" "$C/tester-1.args"'
tw; printf 'TESTER_TOOLS="Bash(rm:*)"\nTESTER_MODEL=big\nTESTER_TIMEOUT=99999\nTESTER=off\n' >> .factory/config.conf; git commit -qam x; git push -q origin main; go good
check "the repository cannot give it tools, a model or time" 'accepted && [ "$(calls tester)" = 1 ] && ! allows "$(last_run_dir)/tester-settings.json" "Bash(rm:*)" && ! grep -q -- "--model" "$C/tester-1.args"'
tw IMPLEMENT_PERMISSION_MODE=auto; go good
mode_of() { sed -n 's/.*--permission-mode \([a-zA-Z]*\).*/\1/p' "$C/$1-1.args"; }
check "auto mode is for who writes code: the tester stays in dontAsk" 'accepted && [ "$(mode_of implementer) $(mode_of tester) $(mode_of verifier)" = "auto dontAsk dontAsk" ] && [ "$(rjq "[.claude.calls[] | \"\(.role) \(.permission_mode)\"] | join(\", \")")" = "implementer auto, tester dontAsk, verifier dontAsk" ]'
check "the statistics take the mode of who writes code, not the tester's" 'grep -q "Permission mode auto  *1 run(s)" <<<"$("${B}factory-stats" --no-live)"'
check "with its own settings and environment, nothing of auto mode in them" '! grep -q "FACTORY_DENIED_COMMANDS\|CLAUDE_CODE_DISABLE" "$C/tester-1.env" && grep -q "^FACTORY_DENIED_COMMANDS" "$C/implementer-1.env" && ! grep -qi "automode" "$(last_run_dir)/tester-settings.json" && jq -e "[\"Edit\", \"Write\"] - .permissions.deny == []" "$(last_run_dir)/tester-settings.json" >/dev/null'
tw 'TESTER_TOOLS="Edit"'; go good
check "a rule it never gets: refused before anything is claimed" '[ "$RC" -eq 5 ] && [ "$(rjq .reason_category)" = tester_config ] && [ "$(calls implementer)" = 0 ] && [ "$(labels_of 1)" = factory:ready-to-implement ]'

echo "== bugs and review rounds"
tw; make_bug; run bug "$BUG_N"; approve "$BUG_N"; go bug "$BUG_N"
check "a bug: the expected behavior and the done-when are the criteria" 'accepted && [ "$(tried)" = pass ] && grep -q "^1\. With the steps of the bug report" "$C/tester-1.prompt" && grep -q "^2\. a new regression test fails" "$C/tester-1.prompt" && grep -q "bug\.md" "$C/tester-1.prompt" && pr_body | grep -q "2 of 2 acceptance criteria passed"'
tw; go good; next_second; add_review me comment "Say 7."; request_changes; go good
check "a review round: tried again, told of the review, and in the reply" 'accepted || [ "$RC" -eq 0 ]; [ "$(tried)" = pass ] && [ "$(calls tester)" = 2 ] && grep -q "The human has reviewed this change" "$C/tester-2.prompt" && jq -r ".[-1].comments[-1].body" "$FAKE_GH_DIR/prs.json" | grep -qx "## Tried in the running app"'
tw; go good; next_second; add_review me comment "Why?"; request_changes; touch "$C/review-nocommit"; go good
check "a review round that changed nothing: nothing to try" '[ "$RC" -eq 0 ] && [ "$(calls tester)" = 1 ]'

tw AGENT_ANSWERS=sourced; run ask 1; next_second
say_on 1 "$(printf '<!-- factory-agent-answer:v1 -->\n<!-- factory-source:begin -->\n**Source:** `spec`\n\n> Add mul\n<!-- factory-source:end -->\n\nHalf up.')" me; ready me 1; run good 1
check "an answer of the agent is not told as one of the human" '[ "$RC" -eq 0 ] && grep -q "The agent in the conversation answered questions" "$C/tester-1.prompt" && ! grep -q "The human answered questions" "$C/tester-1.prompt"'
tw; run ask 1; next_second; say_on 1 "Half up." me; ready me 1; run good 1
check "one of the human is binding" '[ "$RC" -eq 0 ] && grep -q "The human answered questions while this was built" "$C/tester-1.prompt" && ! grep -q "The agent in the conversation" "$C/tester-1.prompt"'

echo "== factory app"
tw
OUT="$("${B}factory-app" -- bash -c 'curl -s "http://localhost:$PORT"; exit 4' 2>&1)"; RC=$?
check "starts it, runs the command with its port, gives its exit code, stops it" '[ "$RC" -eq 4 ] && grep -q "^no mul on [0-9]*" <<<"$OUT" && grep -q "ready on port" <<<"$OUT" && app_gone'
"${B}factory-app" -- sleep 60 >/dev/null 2>&1 & APP=$!
for _ in $(seq 1 100); do [ "$(starts)" = 2 ] && break; sleep 0.1; done; kill -TERM "$APP"; wait "$APP"; RC=$?
check "stopped: so is the app" '[ "$RC" -eq 143 ] && [ "$(starts)" = 2 ] && app_gone'
: > "$APP_PIDS"; "${B}factory-app" -- bash -c 'sleep 300 & echo "$$ $!" >> "$APP_PIDS"; wait' >/dev/null 2>&1 & APP=$!
for _ in $(seq 1 100); do [ "$(starts)" = 2 ] && break; sleep 0.1; done; kill -TERM "$APP"; wait "$APP"
check "and the command, with what it started" '[ "$(starts)" = 2 ] && app_gone'
echo "APP_START_CMD='echo no database; exit 3'" > .factory/config.conf; OUT="$("${B}factory-app" 2>&1)"; RC=$?
check "it does not start: what it printed, and 1" '[ "$RC" -eq 1 ] && grep -qx "no database" <<<"$OUT" && grep -q "exit code 3" <<<"$OUT"'
rm .factory/config.conf; OUT="$("${B}factory-app" 2>&1)"; RC=$?
check "nothing to start: said so" '[ "$RC" -ne 0 ] && grep -q "APP_START_CMD is not set" <<<"$OUT"'

finish
