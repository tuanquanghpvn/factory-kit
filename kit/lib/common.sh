# shellcheck shell=bash
# shellcheck disable=SC2034  # variables here are used by the scripts that source this file
# Shared helpers for the local factory. Sourced, never executed.
#
# Bash 3.2 compatible on purpose (macOS ships 3.2): no associative arrays, no
# mapfile, no ${var,,}, no empty-array expansion under `set -u`.
# gh output is always piped through our own jq, never `gh --jq`, so every
# GitHub read goes through one parsing path.

FACTORY_KIT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

LABEL_READY="factory:ready-to-implement"
LABEL_PROGRESS="factory:in-progress"
LABEL_REVIEW="factory:awaiting-review"
LABEL_NEEDS_INFO="factory:needs-info"
LABEL_VERIFIED="factory:verified"
LABEL_REJECTED="factory:rejected"

HANDOFF_BEGIN='<!-- factory-handoff:v1 -->'
HANDOFF_END='<!-- /factory-handoff -->'
SPEC_BEGIN='<!-- factory-spec:begin -->'
SPEC_END='<!-- factory-spec:end -->'
PLAN_BEGIN='<!-- factory-plan:begin -->'
PLAN_END='<!-- factory-plan:end -->'

log()  { printf '[factory] %s\n' "$*" >&2; }
die()  { printf '[factory] error: %s\n' "$*" >&2; exit 1; }

require_cmd() {
  local c
  for c in "$@"; do
    command -v "$c" >/dev/null 2>&1 || die "missing command: $c (macOS: brew install $c)"
  done
}

# Where the git metadata lives (shared by all worktrees). Empty outside a repo.
git_common_dir() {
  local d
  d="$(git rev-parse --git-common-dir 2>/dev/null)" || return 1
  (cd "$d" && pwd -P)
}

# The main checkout, even when called from inside a worktree.
main_root() {
  local common
  common="$(git_common_dir)" || return 1
  (cd "$common/.." && pwd -P)
}

# Personal, never-committed state for this repository: config, prompt
# overrides, run logs. Inside .git, so no ignore rule is needed.
factory_state_dir() {
  local common
  common="$(git_common_dir)" || return 1
  printf '%s/factory\n' "$common"
}

# repo   = the kit was copied into this repository's .factory/
# global = the kit lives elsewhere (e.g. ~/factory-template/kit) and nothing is in the repo
factory_mode() {
  local root kit
  kit="$(cd "$FACTORY_KIT_DIR" && pwd -P)"
  root="$(main_root 2>/dev/null)" || { echo global; return; }
  case "$kit" in "$root"/*) echo repo ;; *) echo global ;; esac
}

# How to tell the user to run a factory command in this mode.
fcmd() { if [ "$(factory_mode)" = repo ]; then printf '.factory/bin/%s' "$1"; else printf '%s' "$1"; fi; }

# kit_file REL : a per-repo override in .git/factory/REL if present, else the kit's.
# Lets you tune prompts or permissions for one repository without committing anything.
kit_file() {
  local st
  st="$(factory_state_dir 2>/dev/null)" || st=""
  if [ -n "$st" ] && [ -f "$st/$1" ]; then printf '%s/%s\n' "$st" "$1"
  else printf '%s/%s\n' "$FACTORY_KIT_DIR" "$1"; fi
}

# Config layers, later wins:
#   1. built-in defaults (below)
#   2. <kit>/local.conf                 kit-wide defaults (in repo mode: the repo's config)
#   3. <repo>/.factory/local.conf       committed team config, if the kit itself lives elsewhere
#   4. <repo>/.git/factory/local.conf   personal overrides, never committed
#   5. environment (FACTORY_CLAUDE_BIN), for tests and one-off runs
load_config() {
  BASE_BRANCH=""; MAX_REVIEW=3; MAX_CHANGED_LINES=400; MAX_ROUNDS=3
  ALLOWED_AUTHORS=""
  PROTECTED_GLOBS=".factory/** .claude/** .github/workflows/**"
  TESTS_ARE_LOAD_BEARING=true
  TEST_FILE_REGEX='(^|/)(__tests__|tests?)/|\.(test|spec)\.[cm]?[jt]sx?$'
  TEST_FILES_CMD="npm test --"
  REQUIRED_FAST="types lint"; REQUIRED_FULL="types lint test"
  GATE_CMD_TYPES=""; GATE_CMD_LINT=""; GATE_CMD_TEST=""; GATE_CMD_BUILD=""
  BASELINE_GATES=full; SETUP_CMD=""
  WORKTREE_DIR=".worktrees"; BRANCH_PREFIX="factory/fq-"; REMOVE_WORKTREE_ON_SUCCESS=true
  SPEC_IN_PR=true; REMOTE_CLAIM=true; CONTEXT_DIR=".factory-context"
  SUPERPOWERS_SCRIPT_DIRS=""
  CLAUDE_BIN="claude"; IMPLEMENT_MODEL=""; VERIFY_MODEL=""; CLAUDE_EXTRA_ARGS=""
  USE_CAFFEINATE=true; NOTIFY=true
  FACTORY_CONFIG_FILES=""
  local kit root st f
  kit="$(cd "$FACTORY_KIT_DIR" && pwd -P)"
  root="$(main_root 2>/dev/null)" || root=""
  st="$(factory_state_dir 2>/dev/null)" || st=""
  for f in "$kit/local.conf" "${root:+$root/.factory/local.conf}" "${st:+$st/local.conf}"; do
    [ -n "$f" ] && [ -f "$f" ] || continue
    [ "$f" = "$root/.factory/local.conf" ] && [ "$root/.factory" = "$kit" ] && continue
    # shellcheck source=/dev/null
    . "$f"
    FACTORY_CONFIG_FILES="$FACTORY_CONFIG_FILES $f"
  done
  [ -n "${FACTORY_CLAUDE_BIN:-}" ] && CLAUDE_BIN="$FACTORY_CLAUDE_BIN"
  return 0
}

# The superpowers execution skills run helper scripts by absolute path
# (subagent-driven-development: sdd-workspace, task-brief, review-package,
# sdd-repo; executing-plans: task-start, task-done). Headless runs deny any
# command not pre-approved, so the runner finds these directories and allows
# exactly those files. Set SUPERPOWERS_SCRIPT_DIRS to override the search.
superpowers_script_dirs() {
  local d root real
  if [ -n "$SUPERPOWERS_SCRIPT_DIRS" ]; then
    set -f; for d in $SUPERPOWERS_SCRIPT_DIRS; do printf '%s\n' "$d"; done; set +f
    return 0
  fi
  for root in "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/plugins" "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills"; do
    [ -d "$root" ] || continue
    find "$root" -maxdepth 10 -type d \( -path '*/subagent-driven-development/scripts' \
      -o -path '*/executing-plans/scripts' \) 2>/dev/null | while IFS= read -r d; do
      printf '%s\n' "$d"
      real="$(cd "$d" && pwd -P)"
      [ "$real" = "$d" ] || printf '%s\n' "$real"
    done
  done
}

# ensure_excluded PATTERN : add a line to .git/info/exclude (local-only ignore,
# shared by every worktree, never committed).
ensure_excluded() {
  local common
  common="$(git_common_dir)" || return 1
  mkdir -p "$common/info"
  grep -qxF "$1" "$common/info/exclude" 2>/dev/null || printf '%s\n' "$1" >> "$common/info/exclude"
}

default_base_branch() {
  local b
  b="$(git symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null || true)"
  b="${b#origin/}"
  [ -n "$b" ] || b="main"
  printf '%s\n' "$b"
}

sha256_stdin() {
  if command -v shasum >/dev/null 2>&1; then shasum -a 256 | awk '{print $1}'
  else sha256sum | awk '{print $1}'; fi
}

# extract_block BEGIN END < text : the lines strictly between the first BEGIN
# line and the next END line, CR stripped. Prints nothing if BEGIN is absent.
extract_block() {
  awk -v b="$1" -v e="$2" '
    { sub(/\r$/, "") }
    !f && $0 == b { f = 1; next }
    f && $0 == e  { exit }
    f             { print }'
}

# has_block BEGIN END < text : both markers present, in order.
has_block() {
  awk -v b="$1" -v e="$2" '
    { sub(/\r$/, "") }
    !f && $0 == b { f = 1; next }
    f && $0 == e  { ok = 1; exit }
    END { exit ok ? 0 : 1 }'
}

# The hash pins the spec and plan the human approved. Any later edit to either
# block in the issue body changes it, and the runner refuses the issue.
content_hash_of_body() { # $1 = body file
  { extract_block "$SPEC_BEGIN" "$SPEC_END" < "$1"
    printf '\n--factory-plan--\n'
    extract_block "$PLAN_BEGIN" "$PLAN_END" < "$1"; } | sha256_stdin
}

# handoff_field KEY < handoff-block
handoff_field() {
  awk -v k="$1" 'index($0, k ": ") == 1 { print substr($0, length(k) + 3); exit }'
}

# glob_match PATH GLOB : `**` behaves like `*` (which also crosses `/`), and a
# leading `**/` also matches at the repository root.
glob_match() {
  local p="$1" g="$2" alt
  g="${g//\*\*/*}"
  # shellcheck disable=SC2254
  case "$p" in $g) return 0 ;; esac
  case "$g" in
    '*/'*) alt="${g#\*/}"
           # shellcheck disable=SC2254
           case "$p" in $alt) return 0 ;; esac ;;
  esac
  return 1
}

# protected_match PATH : prints the first protected glob PATH matches.
protected_match() {
  local g
  set -f
  for g in $PROTECTED_GLOBS; do
    if glob_match "$1" "$g"; then set +f; printf '%s\n' "$g"; return 0; fi
  done
  set +f
  return 1
}

is_test_file() { printf '%s\n' "$1" | grep -Eq "$TEST_FILE_REGEX"; }

# render TEMPLATE_FILE KEY=VALUE... : replaces {{KEY}} with VALUE. Done in jq
# because bash 5.2 treats `&` in ${var//x/y} replacements specially.
render() {
  local tpl="$1"; shift
  local vars='{}' kv
  for kv in "$@"; do
    vars="$(jq -c --arg k "${kv%%=*}" --arg v "${kv#*=}" '. + {($k): $v}' <<<"$vars")"
  done
  jq -Rrs --argjson v "$vars" \
    'reduce ($v | to_entries[]) as $e (.; gsub("\\{\\{" + $e.key + "\\}\\}"; $e.value))' < "$tpl"
}

# Text in an issue or agent reply must not be able to forge the runner's
# machine-readable lines or close a marker block early.
sanitize_agent_text() {
  # awk reads all input, so a long reply cannot SIGPIPE the writer under pipefail.
  grep -v -E '^(FACTORY_[A-Z]+:|PROVE_TEST:|<!-- /?factory-)' \
    | awk 'n + length($0) < 20000 { print; n += length($0) + 1 }' || true
}

# --- GitHub (all reads parsed with jq here) --------------------------------

gh_me() { gh api user | jq -r '.login'; }

gh_issue_numbers_with_label() { # $1 label -> numbers, oldest first
  gh issue list --state open --label "$1" --limit 100 --json number,createdAt \
    | jq -r 'sort_by(.createdAt) | .[].number'
}

gh_count_label() { gh_issue_numbers_with_label "$1" | grep -c . || true; }

gh_issue_has_label() { # $1 issue-json-file $2 label
  jq -e --arg l "$2" '[.labels[].name] | index($l) != null' "$1" >/dev/null
}

gh_set_label() { # $1 issue, $2 remove (may be empty), $3 add
  if [ -n "$2" ]; then gh issue edit "$1" --remove-label "$2" --add-label "$3" >/dev/null
  else gh issue edit "$1" --add-label "$3" >/dev/null; fi
}

# Who last edited the issue body (null when never edited). gh issue view does
# not expose this, so it comes from GraphQL.
gh_issue_editor() { # $1 issue -> login or empty
  local nwo owner name
  nwo="$(gh repo view --json nameWithOwner | jq -r '.nameWithOwner')"
  owner="${nwo%%/*}"; name="${nwo#*/}"
  gh api graphql \
    -f query='query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){issue(number:$n){editor{login}}}}' \
    -f o="$owner" -f r="$name" -F n="$1" \
    | jq -r '.data.repository.issue.editor.login // empty'
}

word_in_list() { # $1 word, $2 space-separated list
  case " $2 " in *" $1 "*) return 0 ;; esac
  return 1
}

notify() { # $1 title $2 message
  [ "${NOTIFY:-true}" = true ] || return 0
  command -v osascript >/dev/null 2>&1 || return 0
  osascript -e "display notification \"${2//\"/\'}\" with title \"${1//\"/\'}\"" >/dev/null 2>&1 || true
}
