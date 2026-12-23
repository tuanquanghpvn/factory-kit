# shellcheck shell=bash
# shellcheck disable=SC2034,SC2154  # variables are shared with the scripts that source this file
# Read-only tools that the human granted for this repository (factory-tools).
# Sourced by lib/common.sh, never executed. Bash 3.2 compatible.

tools_file() { printf '%s/tools.json\n' "$FACTORY_STATE_DIR"; }

# Prints the tools JSON ({mcp:[],bash:[],env:{},preflight:[]}), empty object if none.
tools_json() {
  local f; f="$(tools_file)"
  if [ -f "$f" ]; then jq -c '{mcp: (.mcp // []), bash: (.bash // []), env: (.env // {}), preflight: (.preflight // [])}' "$f"
  else echo '{"mcp":[],"bash":[],"env":{},"preflight":[]}'; fi
}

# KEY=VALUE lines for the session environment.
tools_env_lines() { tools_json | jq -r '.env | to_entries[] | "\(.key)=\(.value)"'; }

# Run one preflight command with the tools' environment. Word-split, no shell.
tools_run_preflight() {
  local kv
  set -f
  # shellcheck disable=SC2086
  set -- $1
  set +f
  while IFS= read -r kv; do [ -n "$kv" ] && set -- "$kv" "$@"; done < <(tools_env_lines)
  env "$@"
}

tools_configured() { [ "$(tools_json | jq '(.mcp | length) + (.bash | length)')" -gt 0 ]; }

valid_mcp_tool()   { printf '%s' "$1" | grep -Eq '^mcp__[A-Za-z0-9_.-]+__[A-Za-z0-9_.-]+$'; }
valid_env_key()    { printf '%s' "$1" | grep -Eq '^[A-Z_][A-Z0-9_]*$'; }
# A command prefix: plain words only. No shell syntax, and nothing that writes
# to GitHub, the network or the disk in ways the rest of the factory forbids.
valid_cli_prefix() {
  printf '%s' "$1" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9 ._/=:@,+-]*$' || return 1
  case "$1" in
    gh|gh\ *|git\ push*|curl*|wget*|rm\ *|sudo*|bash*|sh\ *|zsh*|env*|eval*|xargs*|node\ -e*|python*) return 1 ;;
  esac
  return 0
}
