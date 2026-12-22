#!/usr/bin/env bash
# shellcheck disable=SC2034  # MCP_ARGS and MCP_NOTE are read by the callers
# lib/mcp.sh - which MCP servers an agent's session loads. Sourced by lib/common.sh.
#
# Claude Code loads every server of the user in every session: hundreds of tool definitions
# that the agent has to read past and is not allowed to call. An agent gets only the servers
# whose tools were granted (factory-tools add-mcp), and none when none was.

# claude_config_file : where Claude Code keeps the servers of the user.
claude_config_file() {
  if [ -n "${CLAUDE_CONFIG_DIR:-}" ]; then printf '%s/.claude.json\n' "$CLAUDE_CONFIG_DIR"
  else printf '%s/.claude.json\n' "${HOME:-}"; fi
}

# mcp_managed : an administrator decides the servers of this machine. Claude Code refuses to
# choose others then.
mcp_managed() {
  [ -e "${FACTORY_MANAGED_MCP:-/etc/claude-code/managed-mcp.json}" ] \
    || [ -e "/Library/Application Support/ClaudeCode/managed-mcp.json" ]
}

# mcp_definitions GRANTED ROOT [WORKTREE] : {servers, missing}. GRANTED is a JSON list of tool
# names. A server of the user, or of the user for this repository, is taken over. One from the
# repository's .mcp.json is not: Claude Code starts it only once the human approved it, and
# naming it here would skip that. "missing" lists the tools whose server is none of the first two.
mcp_definitions() {
  local cfg d shared='[]'
  cfg="$(claude_config_file)"; [ -f "$cfg" ] || cfg=/dev/null
  for d in "$2" "${3:-}"; do
    [ -n "$d" ] && [ -f "$d/.mcp.json" ] || continue
    shared="$(jq -c --argjson s "$shared" '$s + ((.mcpServers // {}) | keys)' "$d/.mcp.json" 2>/dev/null)" || return 1
  done
  jq -n -c --slurpfile c "$cfg" --argjson granted "$1" --arg root "$2" --argjson shared "$shared" '
    ($c[0] // {}) as $c | ($c.projects[$root] // {}) as $p | ($p.mcpServers // {}) as $own
    | ((($c.mcpServers // {}) | with_entries(select(.key as $k | $shared | index([$k]) | not))) + $own
       | with_entries(select(.key as $k | ($p.disabledMcpServers // []) | index([$k]) | not))) as $all
    | [$granted[] as $t | {tool: $t, server: ([$all | keys[]
         | select(. as $k | $t | startswith("mcp__" + ($k | gsub("[^A-Za-z0-9_-]"; "_")) + "__"))] | max_by(length))}]
    | {servers: (map(select(.server) | {key: .server, value: $all[.server]}) | from_entries),
       missing: map(select(.server | not) | .tool)}'
}

# agent_mcp FILE GRANTED ROOT [WORKTREE] : sets MCP_ARGS, the flags for Claude Code, and MCP_NOTE,
# what the log says. FILE gets the definitions when there are any. They can hold tokens: only the
# user can read it, and the caller deletes it when the sessions are over.
agent_mcp() {
  local found missing
  MCP_ARGS=(); MCP_NOTE="every server you have"
  case " $CLAUDE_EXTRA_ARGS " in *" --mcp-config"*|*" --strict-mcp-config "*) MCP_NOTE="as CLAUDE_EXTRA_ARGS says"; return 0 ;; esac
  if mcp_managed; then MCP_NOTE="those your administrator set"; return 0; fi
  if [ "$(jq length <<<"$2")" -eq 0 ]; then MCP_ARGS=(--strict-mcp-config); MCP_NOTE="none (no MCP tool is granted)"; return 0; fi
  if ! found="$(mcp_definitions "$2" "$3" "${4:-}" 2>/dev/null)" || [ -z "$found" ]; then
    MCP_NOTE="every server you have (their definitions could not be read)"; return 0
  fi
  missing="$(jq -r '.missing | join(", ")' <<<"$found")"
  if [ -n "$missing" ]; then
    MCP_NOTE="every server you have (a plugin, a claude.ai connector or .mcp.json provides $missing, which cannot be loaded by itself)"; return 0
  fi
  rm -f "$1"
  (umask 077; jq '{mcpServers: .servers}' <<<"$found" > "$1") || { rm -f "$1"; return 0; }
  # --mcp-config takes several values: another flag has to follow it.
  MCP_ARGS=(--mcp-config "$1" --strict-mcp-config)
  MCP_NOTE="only $(jq -r '.servers | keys | join(", ")' <<<"$found")"
}
