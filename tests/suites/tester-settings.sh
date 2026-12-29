#!/usr/bin/env bash
# weight: 115
# covers: src/run/tester.ts src/lib/tester.ts src/lib/app.ts src/commands/app.ts bin/factory-app tests/suites/lib/tester.sh src/lib/config.ts
# shellcheck disable=SC2016,SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/tester.sh
. "$(dirname "$0")/lib/tester.sh"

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
