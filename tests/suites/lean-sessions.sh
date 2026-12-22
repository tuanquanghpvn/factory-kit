#!/usr/bin/env bash
# weight: 60
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

args() { cat "$FAKE_CLAUDE_DIR/$1-1.args"; }
mcp_of() { jq -c '.mcpServers' "$FAKE_CLAUDE_DIR/$1-1.mcp" 2>/dev/null; }
# servers : the user's servers, and those of the user for this repository ("pg" in both).
servers() {
  jq -n --arg r "$(pwd -P)" '{mcpServers: {sentry: {command: "sentry-mcp", env: {TOKEN: "s3cret"}}, "sentry__eu": {command: "eu"}, pg: {command: "user-pg"}, other: {command: "x"}},
    projects: {($r): {mcpServers: {pg: {type: "http", url: "https://pg.test"}}}}}' > "$CLAUDE_CONFIG_DIR/.claude.json"
}
grant() { factory-tools add-mcp "$@" >/dev/null 2>&1; }
whole() { [ "$RC" -eq 0 ] && ! grep -q -- "mcp-config" <<<"$(args implementer)$(args verifier)" && grep -q "MCP servers for the agents: every server you have (.*$1" <<<"$OUT"; }

echo "== no MCP tool granted: no server"
setup; servers; run good
check "neither agent loads one" '[ "$RC" -eq 0 ] && for r in implementer verifier; do grep -q -- "--strict-mcp-config" <<<"$(args $r)" && ! grep -q -- "--mcp-config" <<<"$(args $r)" || exit 1; done'
check "nor does the connectivity check" 'grep -q -- "--strict-mcp-config" "$FAKE_CLAUDE_DIR/check.log"'
check "the log says so" 'grep -q "MCP servers for the agents: none" <<<"$OUT"'
check "no effort is set" '! grep -q -- "--effort" <<<"$(args implementer)$(args verifier)"'

echo "== only the servers of the granted tools"
setup; servers; grant mcp__sentry__get_issue mcp__pg__query; run good
check "both agents get those two, the repository's own before the user's" '[ "$RC" -eq 0 ] && for r in implementer verifier; do [ "$(mcp_of $r)" = "{\"pg\":{\"type\":\"http\",\"url\":\"https://pg.test\"},\"sentry\":{\"command\":\"sentry-mcp\",\"env\":{\"TOKEN\":\"s3cret\"}}}" ] && grep -q -- "--mcp-config .* --strict-mcp-config" <<<"$(args $r)" || exit 1; done'
check "only the user can read the definitions" '[ "$(cat "$FAKE_CLAUDE_DIR/implementer-1.mcp-mode")" = "-rw-------" ]'
check "they are deleted after the run, and never logged" '[ ! -e "$(last_run_dir)/mcp.json" ] && ! grep -rq s3cret "$(last_run_dir)"'
setup; servers; grant mcp__sentry__eu__get; run good
check "the longest server name that fits" '[ "$(mcp_of implementer)" = "{\"sentry__eu\":{\"command\":\"eu\"}}" ]'
setup; servers; grant mcp__sentry__get_issue; run api-error
check "deleted also after a run that failed" '[ "$RC" -ne 0 ] && [ -s "$FAKE_CLAUDE_DIR/implementer-1.mcp" ] && [ ! -e "$(last_run_dir)/mcp.json" ]'

echo "== a server that cannot be loaded by itself: as before, and told"
setup; servers; grant mcp__sentry__get_issue mcp__claude_ai_Linear__get_issue; run good
check "a claude.ai connector" 'whole mcp__claude_ai_Linear__get_issue'
setup; servers; echo '{"mcpServers":{"sentry":{"command":"from-the-repository"}}}' > .mcp.json; git add -A; git commit -qm mcp; git push -q origin main
grant mcp__sentry__get_issue; run good
check "one from .mcp.json, which only Claude Code may approve" 'whole mcp__sentry__get_issue'
setup; servers; jq '(.projects[].disabledMcpServers) = ["other"]' "$CLAUDE_CONFIG_DIR/.claude.json" > "$W/c" && mv "$W/c" "$CLAUDE_CONFIG_DIR/.claude.json"; grant mcp__other__get; run good
check "one you turned off for this repository" 'whole mcp__other__get'
setup; echo 'not json' > "$CLAUDE_CONFIG_DIR/.claude.json"; grant mcp__sentry__get_issue; run good
check "definitions that cannot be read" 'whole "could not be read"'
setup; servers; touch "$W/managed.json"; FACTORY_MANAGED_MCP="$W/managed.json" run good
check "an administrator's servers: no flag, which Claude Code would refuse" '[ "$RC" -eq 0 ] && ! grep -q "mcp-config" <<<"$(args implementer)$(cat "$FAKE_CLAUDE_DIR/check.log")"'
setup; echo 'CLAUDE_EXTRA_ARGS="--mcp-config mine.json"' >> "$ST/config.conf"; echo '{"mcpServers":{}}' > "$W/m"
check "CLAUDE_EXTRA_ARGS that choose servers win" '(CLAUDE_CONFIG_DIR="$W" FACTORY_QUIET_CONFIG=1; . "$KIT_SRC/lib/common.sh"; load_config; agent_mcp "$W/x" "[]" "$PWD"; [ "${#MCP_ARGS[@]}" -eq 0 ])'

echo "== effort"
setup; printf 'IMPLEMENT_EFFORT=medium\nVERIFY_EFFORT=high\n' >> "$ST/config.conf"; run good
check "each role gets its own" 'grep -q -- "--effort medium" <<<"$(args implementer)" && grep -q -- "--effort high" <<<"$(args verifier)"'
check "run.json records it" 'jq -e ".config.IMPLEMENT_EFFORT == \"medium\" and .config.VERIFY_EFFORT == \"high\"" "$(last_run_dir)/run.json" >/dev/null'
setup; echo 'VERIFY_EFFORT=huge' >> "$ST/config.conf"; run good
check "an unknown one is told and not passed on" '[ "$RC" -eq 0 ] && grep -q "VERIFY_EFFORT must be" <<<"$OUT" && ! grep -q -- "--effort" <<<"$(args verifier)"'

echo "== a code review"
setup; servers; grant mcp__sentry__get_issue; echo 'VERIFY_EFFORT=high' >> "$ST/config.conf"; add_pr 7 me false "Adds mul."
FAKE_SCENARIO=good "${B}factory-code-review" 7 > "$W/out" 2>&1
check "no server, and the verifier's effort" 'grep -q -- "--strict-mcp-config.*--effort high" "$FAKE_CLAUDE_DIR/reviewer-1.args" && ! grep -q -- "--mcp-config" "$FAKE_CLAUDE_DIR/reviewer-1.args"'

finish
