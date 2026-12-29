#!/usr/bin/env bash
# weight: 60
# covers: src/run/auto.ts src/run/agent.ts src/lib/denied.ts src/lib/claude.ts
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

args() { cat "$FAKE_CLAUDE_DIR/$1-1.args"; }
mode_of() { grep -o -- "--permission-mode [A-Za-z]*" "$FAKE_CLAUDE_DIR/$1-1.args" | cut -d' ' -f2; }
auto() { setup; C="$FAKE_CLAUDE_DIR"; echo 'IMPLEMENT_PERMISSION_MODE=auto' >> "$ST/config.conf"; }
# calls_of : what the agents try, for the guard as the session's settings and environment have it.
calls_of() { jq -n -c '("git -C . push", "bash -c \"gh pr merge 1\"", "/usr/bin/curl x", "git push", "npm test", "terraform plan") | {tool_name: "Bash", tool_input: {command: .}}' > "$FAKE_CLAUDE_DIR/guard-calls"
  jq -n -c --arg d "$WTD/feat-1" '("/tmp/x.js", $d + "/test/add.test.js", $d + "/src/math.js") | {tool_name: "Edit", tool_input: {file_path: .}}' >> "$FAKE_CLAUDE_DIR/guard-calls"
  jq -n -c '("mcp__sentry__get_issue", "mcp__sentry__delete_issue") | {tool_name: ., tool_input: {}}' >> "$FAKE_CLAUDE_DIR/guard-calls"; }
codes() { cut -d' ' -f2 "$FAKE_CLAUDE_DIR/$1-1.guard" | tr -d '\n'; }
settings() { cat "$(last_run_dir)/$1-settings.json"; }

echo "== the default: as before"
setup; calls_of; run good
check "every agent runs in dontAsk" '[ "$RC" -eq 0 ] && [ "$(mode_of implementer)$(mode_of verifier)" = dontAskdontAsk ]'
check "the settings are the kit's" 'for r in implementer verifier; do [ "$(jq -c .permissions.deny <<<"$(settings $r)")" = "$(jq -c .permissions.deny "$KIT_SRC/settings/$r.json")" ] && jq -e "(.permissions | has(\"denyInsteadOfPrompting\") | not) and (.hooks.PreToolUse | length == 1)" <<<"$(settings $r)" >/dev/null || exit 1; done'
check "the guard gets nothing new, and blocks what it did" '! grep -qE "DENIED_COMMANDS|GRANTED_MCP|UNCHECKED" "$FAKE_CLAUDE_DIR/implementer-1.env" && [ "$(codes implementer)" = 00020022000 ]'
check "run.json records the mode" '[ "$(jq -r "[.config.IMPLEMENT_PERMISSION_MODE, .claude.calls[].permission_mode] | join(\" \")" "$(last_run_dir)/run.json")" = "dontAsk dontAsk dontAsk" ]'
check "factory stats does not mention it" '! grep -q "Permission mode" <<<"$("${B}factory-stats" --no-live)"'

echo "== auto"
auto; factory-tools add-mcp mcp__sentry__get_issue >/dev/null 2>&1; calls_of; run good
check "for the implementer only" '[ "$RC" -eq 0 ] && [ "$(mode_of implementer) $(mode_of verifier)" = "auto dontAsk" ]'
check "the deny list stays and grows, and nobody is asked" 'jq -e --slurpfile k "$KIT_SRC/settings/implementer.json" "(\$k[0].permissions.deny - .permissions.deny == []) and (.permissions.deny | index(\"Monitor\")) and .permissions.denyInsteadOfPrompting" <<<"$(settings implementer)" >/dev/null'
check "the verifier keeps its settings" '[ "$(jq -c .permissions.deny <<<"$(settings verifier)")" = "$(jq -c .permissions.deny "$KIT_SRC/settings/verifier.json")" ] && ! grep -q DENIED_COMMANDS "$C/verifier-1.env"'
check "the guard blocks denied commands in other forms, edits as ever, and MCP tools that were not granted" '[ "$(codes implementer)" = 22220022002 ]'
check "run.json records both modes" '[ "$(jq -r "[.config.IMPLEMENT_PERMISSION_MODE, .claude.calls[].permission_mode] | join(\" \")" "$(last_run_dir)/run.json")" = "auto auto dontAsk" ]'
check "factory stats shows it" 'grep -q "Permission mode auto  *1 run(s) · 0% handed back · \$0.50 per run" <<<"$("${B}factory-stats" --no-live)" && [ "$("${B}factory-stats" --json | jq -c "[.current.by_permission_mode[] | [.mode, .runs, .handed_back_pct]]")" = "[[\"auto\",1,0]]" ]'

echo "== auto for a bug: investigator and fixer"
auto; echo 'BUG_FIX_REVIEW=auto' >> "$ST/config.conf"; make_bug; run bug-good "$BUG_N"
check "both, and not the verifier" '[ "$RC" -eq 0 ] && [ "$(mode_of investigator) $(mode_of fixer) $(mode_of verifier)" = "auto auto dontAsk" ]'

echo "== the claude reviewer keeps dontAsk"
auto; echo 'REVIEWERS=claude' >> "$ST/config.conf"; run good
check "reviewer" '[ "$RC" -eq 0 ] && [ "$(mode_of implementer) $(mode_of reviewer)" = "auto dontAsk" ]'

echo "== who may turn it on"
setup; mkdir -p .factory; echo 'IMPLEMENT_PERMISSION_MODE=auto' > .factory/config.conf; git add -A; git commit -qm shared; git push -q origin main; run good
check "not the repository" '[ "$RC" -eq 0 ] && [ "$(mode_of implementer)" = dontAsk ] && grep -q "IMPLEMENT_PERMISSION_MODE is not a shared setting" <<<"$OUT"'
setup; echo 'IMPLEMENT_PERMISSION_MODE=bypassPermissions' >> "$ST/config.conf"; run good
check "another mode is told and not used" '[ "$(mode_of implementer)" = dontAsk ] && grep -q "IMPLEMENT_PERMISSION_MODE must be dontAsk or auto" <<<"$OUT"'

echo "== auto mode is not available: Claude Code starts in another mode"
auto; FAKE_MODE=default run good
check "it goes on, and the log and run.json say so" '[ "$RC" -eq 0 ] && grep -q "ran in permission mode default: auto mode is not available" <<<"$OUT" && [ "$(jq -r ".claude.calls[0].permission_mode" "$(last_run_dir)/run.json")" = default ]'

echo "== auto mode ends the turn early"
auto; run auto-end; RJ="$(last_run_dir)/run.json"; NOTE="$FAKE_GH_DIR/comments/1.md"
check "handed back, called once" '[ "$RC" -eq 6 ] && [ "$(labels_of 1)" = factory:needs-info ] && [ "$(jq -r .reason_category "$RJ")" = auto_mode_stopped ] && [ "$(cat "$C/implementer.count")" = 1 ]'
check "the comment says why and what was refused, once each and without secrets" 'grep -q "20 actions were refused" "$NOTE" && [ "$(grep -c "^Bash: terraform apply" "$NOTE")" = 1 ] && grep -q "deploy --key .REDACTED" "$NOTE" && ! grep -q AKIAABCD "$NOTE"'
check "it is an open question" 'grep -q "without the refused action" <<<"$("${B}factory-batch" questions 2>&1)"'
check "factory stats counts it" 'grep -q "Permission mode auto  *1 run(s) · 100% handed back" <<<"$("${B}factory-stats" --no-live)"'
next_second; say_on 1 "Leave terraform out."; ready_again 1; run auto-end 1
check "it continues from the saved work in a new session, with the reason" '[ "$RC" -eq 0 ] && ! grep -q -- "--resume" "$C/implementer-2.args" && git fetch -q origin && grep -q "half way" <<<"$(git log --format=%s origin/factory/feat-1)" && [ "$(jq -r .resumed.reason "$(last_run_dir)/run.json")" = auto_mode_stopped ] && grep -q "handback.md" "$C/implementer-2.prompt"'
auto; run auto-late
check "in a later turn too, without another try in a fresh session" '[ "$RC" -eq 6 ] && [ "$(jq -r .reason_category "$(last_run_dir)/run.json")" = auto_mode_stopped ] && grep -q -- "--resume" "$C/implementer-2.args" && [ "$(cat "$C/implementer.count")" = 2 ]'
auto; run auto-verdict
check "the same when no safety check answered" '[ "$RC" -eq 6 ] && [ "$(jq -r .reason_category "$(last_run_dir)/run.json")" = auto_mode_stopped ] && grep -q "no safety verdict" "$FAKE_GH_DIR/comments/1.md"'
auto; run auto-off
check "and when the check does not run at all: no round is spent on it" '[ "$RC" -eq 6 ] && [ "$(cat "$C/implementer.count")" = 1 ] && grep -q "does not run in this session" "$FAKE_GH_DIR/comments/1.md"'
auto; run api-error
check "another failure keeps its own reason" '[ "$RC" -eq 6 ] && [ "$(jq -r .reason_category "$(last_run_dir)/run.json")" = claude_call_failed ]'

finish
