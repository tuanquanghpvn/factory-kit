# shellcheck shell=bash
# shellcheck disable=SC2034,SC2154  # variables are shared with the scripts that source this file
# Where the superpowers plugin is that the agents' sessions load.
# Sourced by lib/common.sh, never executed. Bash 3.2 compatible.

# The factory depends on the superpowers plugin (declared in .claude-plugin/plugin.json).
# It uses the copy Claude Code loads: the installPath of superpowers@... in
# installed_plugins.json (superpowers@claude-plugins-official first; local, then
# project scope for this repository, then user scope). Old version folders that Claude
# Code keeps in its cache for a while, marketplace clones and other plugins' skills of
# the same names are never used. Without an install record (superpowers copied by hand),
# the highest cached version, then ~/.claude/skills.
SP_DEPENDENCY="superpowers@claude-plugins-official"

# superpowers_locate : sets SP_SKILLS (the folder holding its skill folders), SP_VERSION,
# SP_ID (superpowers@marketplace, or "cache" / "skills" for the fallbacks). Returns 1 if
# superpowers is not found.
superpowers_locate() {
  local cfg ip ver id line d best bestkey k
  SP_SKILLS=""; SP_VERSION=""; SP_ID=""
  cfg="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
  if [ -f "$cfg/plugins/installed_plugins.json" ] && command -v jq >/dev/null 2>&1; then
    while IFS="$(printf '\t')" read -r ip ver id; do
      [ -n "$ip" ] && [ -d "$ip/skills" ] || continue
      SP_SKILLS="$ip/skills"; SP_ID="$id"
      SP_VERSION="$(jq -r '.version // empty' "$ip/.claude-plugin/plugin.json" 2>/dev/null || true)"
      [ -n "$SP_VERSION" ] || SP_VERSION="$ver"
      break
    done < <(jq -r --arg repo "${FACTORY_REPO:-}" --arg dep "$SP_DEPENDENCY" '
        (.plugins // {}) | to_entries | map(select(.key | startswith("superpowers@")))
        | map(.key as $k | .value[]? | . + {id: $k})
        | map(select(.scope == "user" or .scope == "managed" or ((.projectPath // "") == $repo)))
        | sort_by([(if .id == $dep then 0 else 1 end),
                   (if .scope == "local" then 0 elif .scope == "project" then 1 else 2 end)])
        | .[] | [.installPath // "", (.version // ""), .id] | @tsv' "$cfg/plugins/installed_plugins.json" 2>/dev/null)
  fi
  if [ -z "$SP_SKILLS" ] && [ -d "$cfg/plugins/cache" ]; then
    best=""; bestkey=""
    for d in "$cfg"/plugins/cache/*/superpowers/*/skills; do
      [ -d "$d" ] || continue
      k="$(version_key "$(basename "$(dirname "$d")")")"
      if [ -z "$best" ] || [ "$(printf '%s\n%s\n' "$bestkey" "$k" | LC_ALL=C sort | tail -n 1)" = "$k" ]; then
        best="$d"; bestkey="$k"
      fi
    done
    if [ -n "$best" ]; then
      SP_SKILLS="$best"; SP_ID="cache"
      SP_VERSION="$(jq -r '.version // empty' "$(dirname "$best")/.claude-plugin/plugin.json" 2>/dev/null || true)"
      [ -n "$SP_VERSION" ] || SP_VERSION="$(basename "$(dirname "$best")")"
    fi
  fi
  if [ -z "$SP_SKILLS" ] && [ -d "$cfg/skills/subagent-driven-development" ]; then
    SP_SKILLS="$cfg/skills"; SP_ID="skills"; SP_VERSION="unknown"
  fi
  [ -n "$SP_SKILLS" ]
}

# superpowers_installed_ids : every superpowers@marketplace in installed_plugins.json,
# one per line (two marketplaces means two copies of every superpowers skill).
superpowers_installed_ids() {
  local f="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/plugins/installed_plugins.json"
  [ -f "$f" ] || return 0
  jq -r '(.plugins // {}) | keys[] | select(startswith("superpowers@"))' "$f" 2>/dev/null || true
}

# version_key VERSION : a fixed-width key that sorts versions as numbers
# (9.9.9 < 10.0.0); anything after the third number is ignored.
version_key() {
  printf '%s\n' "$1" | awk -F'[^0-9]+' '{ printf "%09d.%09d.%09d\n", $1+0, $2+0, $3+0 }'
}

# The superpowers execution skills run helper scripts by absolute path
# (subagent-driven-development: sdd-workspace, task-brief, review-package,
# sdd-repo; executing-plans: task-start, task-done; systematic-debugging:
# find-polluter.sh). Headless runs deny any command not pre-approved, so the
# runner allows exactly those files, of the superpowers copy that Claude Code
# loads. Set SUPERPOWERS_SCRIPT_DIRS to override.
superpowers_script_dirs() {
  local d real
  if [ -n "$SUPERPOWERS_SCRIPT_DIRS" ]; then
    set -f; for d in $SUPERPOWERS_SCRIPT_DIRS; do printf '%s\n' "$d"; done; set +f
    return 0
  fi
  superpowers_locate || return 0
  for d in "$SP_SKILLS/subagent-driven-development/scripts" "$SP_SKILLS/executing-plans/scripts" \
           "$SP_SKILLS/systematic-debugging"; do
    [ -d "$d" ] || continue
    printf '%s\n' "$d"
    real="$(cd "$d" && pwd -P)"
    [ "$real" = "$d" ] || printf '%s\n' "$real"
  done
}

# superpowers_file SUFFIX : path of a file shipped with superpowers, such as
# requesting-code-review/code-reviewer.md, in the copy Claude Code loads.
superpowers_file() {
  superpowers_locate || return 0
  [ -f "$SP_SKILLS/$1" ] && printf '%s\n' "$SP_SKILLS/$1"
  return 0
}
