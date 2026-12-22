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
LABEL_FIX_REVIEW="factory:fix-review"     # bug: root cause posted, waiting for your approval
LABEL_CHANGES="factory:changes-requested" # you reviewed the draft PR: the factory addresses your comments
LABEL_KIND_FEATURE="factory:feature"
LABEL_KIND_BUG="factory:bug"
LABEL_CODE_REVIEW="factory:review-requested" # on any PR: the factory reviews it (/factory:code-review)

HANDOFF_BEGIN='<!-- factory-handoff:v1 -->'
HANDOFF_END='<!-- /factory-handoff -->'
SPEC_BEGIN='<!-- factory-spec:begin -->'
SPEC_END='<!-- factory-spec:end -->'
PLAN_BEGIN='<!-- factory-plan:begin -->'
PLAN_END='<!-- factory-plan:end -->'
BUG_BEGIN='<!-- factory-bug:begin -->'
BUG_END='<!-- factory-bug:end -->'
CONTRACT_BEGIN='<!-- factory-contract:begin -->'   # the task contract (docs/plans/*.md), as approved
CONTRACT_END='<!-- factory-contract:end -->'
TESTS_BEGIN='<!-- factory-tests:begin -->'   # existing tests the human allows to change
TESTS_END='<!-- factory-tests:end -->'
ROOTCAUSE_MARK='<!-- factory-rootcause:v1 -->'
PARK_MARK='<!-- factory-park:v1 -->'   # the runner handed the issue back
# jq filters on an issue comment. The factory posts as the human's own login, so every
# comment it writes carries a "<!-- factory-" marker; before 4.1.0 some did not, and are
# known by their first line.
JQ_FACTORY_COMMENT='def factory_comment: (.body // "") | contains("<!-- factory-")
  or test("^\\s*\\*\\*Factory (handed this issue back to you|could not start this issue|paused this issue|found no review comments)");
def factory_park: (.body // "") | contains("<!-- factory-park:v1 -->") or test("^\\s*\\*\\*Factory handed this issue back to you");
'

log()  { printf '[factory] %s\n' "$*" >&2; }
die()  { printf '[factory] error: %s\n' "$*" >&2; exit 1; }

require_cmd() {
  local c
  for c in "$@"; do
    command -v "$c" >/dev/null 2>&1 || die "missing command: $c (macOS: brew install $c)"
  done
}

# Layout. The kit is code only: the plugin's version directory, or a development
# clone loaded with `claude --plugin-dir`. It never holds state. Three other places:
#   repository  the main checkout of the git repository the command runs in (any
#               of its linked worktrees resolves to it); FACTORY_REPO overrides
#   data        $HUB_DIR/repos/<owner__repo>/: config, runs, history, docs, overrides
#   worktrees   $WORKTREE_ROOT/<owner__repo>/: one per issue, large and disposable
# Nothing is written inside the repository, its .git directory included.
FACTORY_KIT_DIR="$(cd "$FACTORY_KIT_DIR" && pwd -P)"
HUB_DIR="${FACTORY_HUB_DIR:-${HOME:-~}/.factory-hub}"
[ -d "$HUB_DIR" ] && HUB_DIR="$(cd "$HUB_DIR" && pwd -P)"

# repo_key_of_url URL : owner__repo from a git remote URL (scp-like ssh, ssh://,
# https://, or a local path), the last two path segments, without .git.
repo_key_of_url() {
  local u="${1%/}" owner repo rest
  u="${u%.git}"; u="${u#*://}"
  case "$u" in *:*) u="${u%%:*}/${u#*:}" ;; esac   # host:owner/repo -> host/owner/repo
  repo="${u##*/}"; rest="${u%/*}"; owner="${rest##*/}"
  [ -n "$repo" ] && [ -n "$owner" ] && [ "$rest" != "$u" ] || return 1
  printf '%s__%s\n' "$owner" "$repo" | LC_ALL=C tr -c 'A-Za-z0-9._\n-' '_'
}

# factory_find_repo : sets FACTORY_REPO (the main checkout, real path) and
# FACTORY_REPO_KEY from FACTORY_REPO if set, else the current directory.
# Quiet: 1 = not in a git repository, 2 = no usable origin remote.
factory_find_repo() {
  local dir="${FACTORY_REPO:-$PWD}" common url
  FACTORY_REPO=""; FACTORY_REPO_KEY=""
  common="$(cd "$dir" 2>/dev/null && git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)" || return 1
  if [ "$(basename "$common")" = .git ]; then
    FACTORY_REPO="$(cd "$common/.." && pwd -P)"
  else   # a submodule or an unusual layout: the checkout's own top level
    FACTORY_REPO="$(cd "$dir" && git rev-parse --show-toplevel 2>/dev/null)" || return 1
    FACTORY_REPO="$(cd "$FACTORY_REPO" && pwd -P)"
  fi
  url="$(git -C "$FACTORY_REPO" remote get-url origin 2>/dev/null)" || return 2
  FACTORY_REPO_KEY="$(repo_key_of_url "$url")" || { FACTORY_REPO_KEY=""; return 2; }
}

FACTORY_REPO="${FACTORY_REPO:-}"; FACTORY_REPO_KEY=""
factory_find_repo || true
if [ -n "$FACTORY_REPO_KEY" ]; then FACTORY_STATE_DIR="$HUB_DIR/repos/$FACTORY_REPO_KEY"; else FACTORY_STATE_DIR=""; fi
FACTORY_DOCS="$FACTORY_STATE_DIR/docs"
FACTORY_WORKTREES=""   # set by load_config, which knows WORKTREE_ROOT

# The repository this command serves, after checking that this checkout is the
# one registered for it: two clones of one repository on one machine would
# share locks, runs and worktrees.
main_root() {
  if [ -z "$FACTORY_REPO" ]; then
    printf '[factory] error: not inside a git repository. Run factory commands from a checkout of the repository they serve.\n' >&2
    return 1
  fi
  if [ -z "$FACTORY_REPO_KEY" ]; then
    printf "[factory] error: %s has no usable 'origin' remote; the factory names a repository's data after it (owner__repo).\\n" "$FACTORY_REPO" >&2
    return 1
  fi
  local reg="$FACTORY_STATE_DIR/checkout" have=""
  [ -f "$reg" ] && have="$(cat "$reg")"
  if [ -n "$have" ] && [ "$have" != "$FACTORY_REPO" ] && [ -e "$have/.git" ] \
     && [ "${FACTORY_RELINK:-0}" != 1 ]; then
    printf '[factory] error: %s is registered at %s. Run from there, or run `factory init --relink` here to move the registration.\n' "$FACTORY_REPO_KEY" "$have" >&2
    return 1
  fi
  printf '%s\n' "$FACTORY_REPO"
}

# worktree_for BRANCH DEFAULT : where BRANCH is checked out in a linked worktree,
# else DEFAULT. A worktree made before WORKTREE_ROOT changed is found where it is.
# The main checkout never counts: the factory does not work in your checkout.
worktree_for() {
  local p
  p="$(git -C "$FACTORY_REPO" worktree list --porcelain 2>/dev/null \
    | awk -v ref="refs/heads/$1" '/^worktree /{ w = substr($0, 10) } $0 == "branch " ref { print w; exit }')"
  if [ -n "$p" ] && [ "$(cd "$p" 2>/dev/null && pwd -P)" != "$FACTORY_REPO" ]; then printf '%s\n' "$p"
  else printf '%s\n' "$2"; fi
}

# require_setup : stop unless this repository was set up (`factory init`, run by /factory:init).
require_setup() {
  [ -f "$FACTORY_STATE_DIR/config.conf" ] \
    || die "this repository is not set up for the factory yet: run /factory:init in Claude Code (or \`factory init\`)"
}

factory_state_dir() { printf '%s\n' "$FACTORY_STATE_DIR"; }

# How to tell the user to run a factory command: through the terminal command.
fcmd() { printf 'factory %s' "${1#factory-}"; }

# install_hub_command : copy this kit's terminal command to $HUB_DIR/bin/factory, a path
# that stays the same when the plugin updates. Copied again
# whenever it differs, so it is never older than the kit.
install_hub_command() {
  local dst="$HUB_DIR/bin/factory"
  cmp -s "$FACTORY_KIT_DIR/bin/factory" "$dst" 2>/dev/null && return 0
  mkdir -p "$HUB_DIR/bin"
  cp "$FACTORY_KIT_DIR/bin/factory" "$dst.tmp.$$" && chmod +x "$dst.tmp.$$" && mv "$dst.tmp.$$" "$dst" \
    || { rm -f "$dst.tmp.$$"; die "could not write $dst"; }
  log "terminal command: $dst"
}

# kit_version : the plugin's version, plus the commit (and -dirty) when the kit is
# a git checkout of its own, as in development.
kit_version() {
  local v c top
  v="$(jq -r '.version // empty' "$FACTORY_KIT_DIR/.claude-plugin/plugin.json" 2>/dev/null || true)"
  [ -n "$v" ] || v="0.0.0"
  top="$(git -C "$FACTORY_KIT_DIR" rev-parse --show-toplevel 2>/dev/null || true)"
  if [ -n "$top" ] && [ "$(cd "$top" && pwd -P)" = "$FACTORY_KIT_DIR" ]; then
    c="$(git -C "$FACTORY_KIT_DIR" rev-parse --short HEAD 2>/dev/null || true)"
    if [ -n "$c" ]; then
      [ -z "$(git -C "$FACTORY_KIT_DIR" status --porcelain 2>/dev/null)" ] || c="$c-dirty"
      v="$v+$c"
    fi
  fi
  printf '%s\n' "$v"
}

# kit_file REL : this repository's override in <data>/REL if present, else the kit's.
# Tune prompts, permissions or templates for one repository without touching the kit.
kit_file() {
  if [ -n "$FACTORY_STATE_DIR" ] && [ -f "$FACTORY_STATE_DIR/$1" ]; then printf '%s/%s\n' "$FACTORY_STATE_DIR" "$1"
  else printf '%s/%s\n' "$FACTORY_KIT_DIR" "$1"; fi
}

# Config layers, later wins:
#   1. built-in defaults (below)
#   2. <kit>/defaults.conf          shipped with the kit; updated with the plugin, do not edit
#   3. $HUB_DIR/config.conf         this machine (WORKTREE_ROOT, ...)
#   4. <data>/config.conf           this repository
#   5. environment (FACTORY_CLAUDE_BIN, FACTORY_WORKTREE_ROOT), for tests and one-off runs
# The hub itself moves only with FACTORY_HUB_DIR: its location is needed before
# any config file can be found.
load_config() {
  BASE_BRANCH=""; MAX_REVIEW=8; MAX_CHANGED_LINES=400; MAX_ROUNDS=3
  ALLOWED_AUTHORS=""
  PROTECTED_GLOBS=".factory/** .claude/** .github/workflows/**"
  CHECK_GLOBS="**/tsconfig*.json **/jsconfig*.json **/eslint.config.* **/.eslintrc* **/.eslintignore **/biome.json **/biome.jsonc **/.oxlintrc.json **/vitest.config.* **/vitest.workspace.* **/jest.config.* **/.mocharc.* **/playwright.config.* **/.golangci.* **/clippy.toml **/.clippy.toml **/pytest.ini **/tox.ini **/setup.cfg **/mypy.ini **/.mypy.ini **/ruff.toml **/.ruff.toml **/.flake8 **/.pylintrc **/pyrightconfig.json"
  TESTS_ARE_LOAD_BEARING=true
  LANGUAGE=""; TEST_FILE_REGEX=""; TEST_FILES_CMD=""; CONTRACT_GLOBS="docs/plans/*.md"; STACKING=true
  REQUIRED_FAST=""; REQUIRED_FULL=""
  GATE_CMD_TYPES=""; GATE_CMD_LINT=""; GATE_CMD_TEST=""; GATE_CMD_BUILD=""
  BASELINE_GATES=full; SETUP_CMD=""; CHECK_TIMEOUT=900
  REMOVE_WORKTREE_ON_SUCCESS=true
  FEATURE_BRANCH_PREFIX="factory/feat-"; BUG_BRANCH_PREFIX="factory/fix-"
  BUG_FIX_REVIEW=human; ALLOW_TOOLS_ON_PUBLIC_REPO=false
  SPEC_IN_PR=true; REMOTE_CLAIM=true; CONTEXT_DIR=".factory-context"
  SUPERPOWERS_SCRIPT_DIRS=""
  CLAUDE_BIN="claude"; IMPLEMENT_MODEL=""; VERIFY_MODEL=""; CLAUDE_EXTRA_ARGS=""
  IMPLEMENT_EFFORT=""; VERIFY_EFFORT=""
  REVIEWERS=""; REVIEWER_ROUNDS=3; REVIEWER_TIMEOUT=1800; REVIEWER_CODEX_MODEL=""; REVIEWER_CODEX_EFFORT=high; REVIEWER_CLAUDE_MODEL=""
  USE_CAFFEINATE=true; NOTIFY=true
  RUN_RETENTION_DAYS=90
  MAX_TEST_LINES=800; MAX_DELETED_LINES=2000; GENERATED_GLOBS="**/__snapshots__/** **/*.snap"
  AUTO_SYNC=true; SYNC_SETTLE_DAYS=30
  CLAUDE_PREFLIGHT=true; CLAUDE_PREFLIGHT_MODEL="haiku"
  REVIEW_REMINDER_RUNS=10
  REVIEW_COMMENTS_FROM=everyone; REVIEW_BOTS=false
  WATCH=false; WATCH_MAX_ACTIVE=1; WATCH_INTERVAL=300
  MAX_COST_PER_RUN=""; MAX_COST_PER_DAY=""; NOTIFY_WEBHOOK=""
  CODE_REVIEW_RUN_CODE=allowed; CODE_REVIEW_MAX_LINES=3000; CODE_REVIEW_CODEX=false; CODE_REVIEW_HOLD=7200
  WORKTREE_ROOT="${HOME:-~}/factory-worktrees"
  FACTORY_CONFIG_FILES=""
  local f hub="$HUB_DIR" protected checks
  if [ -f "$FACTORY_KIT_DIR/defaults.conf" ]; then
    # shellcheck source=/dev/null
    . "$FACTORY_KIT_DIR/defaults.conf"
    FACTORY_CONFIG_FILES="$FACTORY_KIT_DIR/defaults.conf"
  fi
  # The repository's own settings, committed and shared by everyone who works on it.
  protected="$PROTECTED_GLOBS"; checks="$CHECK_GLOBS"; SHARED_CHECK_GLOBS=""
  f="$(shared_config_file)"
  if [ -n "$f" ]; then
    load_shared_config "$f"
    FACTORY_CONFIG_FILES="$FACTORY_CONFIG_FILES $f"
  fi
  PROTECTED_GLOBS="$protected${SHARED_PROTECTED_GLOBS:+ $SHARED_PROTECTED_GLOBS}"   # a repository only adds to them
  CHECK_GLOBS="$checks${SHARED_CHECK_GLOBS:+ $SHARED_CHECK_GLOBS}"
  for f in "$HUB_DIR/config.conf" ${FACTORY_STATE_DIR:+"$FACTORY_STATE_DIR/config.conf"}; do
    [ -f "$f" ] || continue
    # shellcheck source=/dev/null
    . "$f"
    FACTORY_CONFIG_FILES="$FACTORY_CONFIG_FILES $f"
  done
  HUB_DIR="$hub"
  case "$CHECK_TIMEOUT" in ''|0*|*[!0-9]*)
    echo "CHECK_TIMEOUT must be a whole number of at least 1 (seconds), not '$CHECK_TIMEOUT': using 900" >&2
    CHECK_TIMEOUT=900 ;;
  esac
  for f in IMPLEMENT_EFFORT VERIFY_EFFORT; do
    case "${!f}" in ''|low|medium|high|xhigh|max) ;; *)
      echo "$f must be low, medium, high, xhigh or max, not '${!f}': using Claude Code's default" >&2
      printf -v "$f" '%s' "" ;;
    esac
  done
  apply_language_preset
  [ -n "${FACTORY_CLAUDE_BIN:-}" ] && CLAUDE_BIN="$FACTORY_CLAUDE_BIN"
  [ -n "${FACTORY_WORKTREE_ROOT:-}" ] && WORKTREE_ROOT="$FACTORY_WORKTREE_ROOT"
  [ -n "${FACTORY_CODE_REVIEW_HOLD:-}" ] && CODE_REVIEW_HOLD="$FACTORY_CODE_REVIEW_HOLD"
  # shellcheck disable=SC2088  # a literal ~/ prefix from a config file, expanded here
  case "$WORKTREE_ROOT" in "~/"*) WORKTREE_ROOT="${HOME:-~}/${WORKTREE_ROOT#\~/}" ;; esac
  [ -d "$WORKTREE_ROOT" ] && WORKTREE_ROOT="$(cd "$WORKTREE_ROOT" && pwd -P)"
  if [ -n "$FACTORY_REPO_KEY" ]; then FACTORY_WORKTREES="$WORKTREE_ROOT/$FACTORY_REPO_KEY"; else FACTORY_WORKTREES=""; fi
  return 0
}

# check_limited COMMAND [ARG...] : runs a command of the project's checks (a gate, tests) for at
# most CHECK_TIMEOUT seconds and returns its exit code; 124: it was stopped, with everything it
# started. A test runner's own limit is not enough: a test that never yields (a loop over
# resolved promises) keeps the runner's timers from firing.
check_limited() {
  local dir rc=0
  dir="$(mktemp -d)" || return 1
  perl "$FACTORY_KIT_DIR/lib/limited.pl" "$CHECK_TIMEOUT" "$dir/status" "$@" < /dev/null || rc=$?
  rm -rf "$dir"
  return "$rc"
}

# ---- the repository's shared settings -----------------------------------------
# <repository>/.factory/config.conf is committed with the code, so everyone who
# builds the repository gets the same gates, test layout and limits. It is read,
# never sourced: only KEY=VALUE lines for the keys below, without expansion.
# Machine and trust settings (who may queue work, budgets, tools, models) stay
# out of it: they belong to each person's hub. PROTECTED_GLOBS and CHECK_GLOBS there only add.
SHARED_CONFIG_REL=".factory/config.conf"
SHARED_KEYS="LANGUAGE BASE_BRANCH MAX_REVIEW MAX_CHANGED_LINES MAX_TEST_LINES MAX_DELETED_LINES GENERATED_GLOBS MAX_ROUNDS PROTECTED_GLOBS CHECK_GLOBS TEST_FILE_REGEX TEST_FILES_CMD REQUIRED_FAST REQUIRED_FULL GATE_CMD_TYPES GATE_CMD_LINT GATE_CMD_TEST GATE_CMD_BUILD BASELINE_GATES SETUP_CMD CHECK_TIMEOUT SPEC_IN_PR CONTRACT_GLOBS STACKING"

# shared_config_file : the shared settings file of this repository, if there is one.
shared_config_file() {
  local root="${FACTORY_REPO:-}" f
  [ -n "$root" ] || return 0
  f="$root/$SHARED_CONFIG_REL"
  [ -f "$f" ] && printf '%s\n' "$f"
  return 0
}

# load_shared_config FILE : sets the SHARED_KEYS it names; PROTECTED_GLOBS goes to
# SHARED_PROTECTED_GLOBS, CHECK_GLOBS to SHARED_CHECK_GLOBS. Values are taken as written: "double" (with \" and \\),
# 'single' or bare (up to a # comment). Other lines are ignored, with a note for a
# key that is not shared.
load_shared_config() {
  local key val
  SHARED_PROTECTED_GLOBS=""; SHARED_CHECK_GLOBS=""
  while IFS="$(printf '\t')" read -r key val; do
    [ -n "$key" ] || continue
    if ! word_in_list "$key" "$SHARED_KEYS"; then
      [ "${FACTORY_QUIET_CONFIG:-0}" = 1 ] || log "$1: $key is not a shared setting (ignored; set it in the hub)"
      continue
    fi
    if [ "$key" = PROTECTED_GLOBS ]; then SHARED_PROTECTED_GLOBS="$val"
    elif [ "$key" = CHECK_GLOBS ]; then SHARED_CHECK_GLOBS="$val"; else printf -v "$key" '%s' "$val"; fi
  done < <(perl -ne '
    s/\r?\n\z//;
    next unless /^([A-Z][A-Z0-9_]*)=(.*)$/;
    my ($k, $v) = ($1, $2);
    if ($v =~ /^"((?:[^"\\]|\\.)*)"/) { $v = $1; $v =~ s/\\(["\\\$`])/$1/g; }
    elsif ($v =~ /^\x27([^\x27]*)\x27/) { $v = $1; }
    else { $v =~ s/\s+#.*$//; $v =~ s/\s+$//; }
    $v =~ tr/\t\n/  /;
    print "$k\t$v\n";' "$1")
}

# ---- language presets ------------------------------------------------------------
# detect_language DIR : node, go, rust or python, from the files at the root.
# package.json wins (the factory started with Node; a repository with both keeps it).
detect_language() {
  local d="${1:-.}"
  if [ -f "$d/package.json" ]; then echo node
  elif [ -f "$d/go.mod" ]; then echo go
  elif [ -f "$d/Cargo.toml" ]; then echo rust
  elif [ -f "$d/pyproject.toml" ] || [ -f "$d/setup.py" ] || [ -f "$d/setup.cfg" ] || [ -f "$d/requirements.txt" ]; then echo python
  else echo node; fi
}

# language_preset LANG DIR : KEY<TAB>VALUE lines, the defaults for that language.
language_preset() {
  local d="${2:-.}" p="" py="python -m pytest -q"
  case "$1" in
    node)
      printf 'TEST_FILE_REGEX\t%s\n' '(^|/)(__tests__|tests?)/|\.(test|spec)\.[cm]?[jt]sx?$'
      printf 'TEST_FILES_CMD\tnpm test --\nREQUIRED_FAST\ttypes lint\nREQUIRED_FULL\ttypes lint test\n' ;;
    go)
      printf 'TEST_FILE_REGEX\t%s\n' '_test\.go$'
      printf 'TEST_FILES_CMD\tfactory-test-files go\nREQUIRED_FAST\ttypes lint\nREQUIRED_FULL\ttypes lint test\n'
      printf 'GATE_CMD_TYPES\tgo build ./...\nGATE_CMD_LINT\tgo vet ./...\nGATE_CMD_TEST\tgo test ./...\n' ;;
    rust)
      printf 'TEST_FILE_REGEX\t%s\n' '(^|/)tests/.*\.rs$'
      printf 'TEST_FILES_CMD\tfactory-test-files cargo\nREQUIRED_FAST\ttypes lint\nREQUIRED_FULL\ttypes lint test\n'
      printf 'GATE_CMD_TYPES\tcargo check --all-targets\nGATE_CMD_LINT\tcargo clippy --all-targets -- -D warnings\nGATE_CMD_TEST\tcargo test\n' ;;
    python)
      if [ -f "$d/uv.lock" ]; then p="uv run "; py="uv run pytest -q"
      elif [ -f "$d/poetry.lock" ]; then p="poetry run "; py="poetry run pytest -q"; fi
      printf 'TEST_FILE_REGEX\t%s\n' '(^|/)tests?/.*\.py$|(^|/)test_[^/]*\.py$|_test\.py$'
      printf 'TEST_FILES_CMD\t%s\nGATE_CMD_LINT\t%sruff check .\nGATE_CMD_TEST\t%s\n' "$py" "$p" "$py"
      if [ -f "$d/mypy.ini" ] || grep -q '^\[tool\.mypy\]' "$d/pyproject.toml" 2>/dev/null; then
        printf 'GATE_CMD_TYPES\t%smypy .\nREQUIRED_FAST\ttypes lint\nREQUIRED_FULL\ttypes lint test\n' "$p"
      else
        printf 'REQUIRED_FAST\tlint\nREQUIRED_FULL\tlint test\n'
      fi ;;
  esac
}

# apply_language_preset : fills each of these settings that no config file set.
apply_language_preset() {
  local dir="${FACTORY_REPO:-$PWD}" k v
  [ -n "$LANGUAGE" ] || LANGUAGE="$(detect_language "$dir")"
  case "$LANGUAGE" in node|go|rust|python) ;; *) log "LANGUAGE=$LANGUAGE is not one of node, go, rust, python: using node"; LANGUAGE=node ;; esac
  while IFS="$(printf '\t')" read -r k v; do
    [ -n "$k" ] || continue
    eval "[ -n \"\${$k:-}\" ]" || printf -v "$k" '%s' "$v"
  done < <(language_preset "$LANGUAGE" "$dir")
}

# Create this repository's data folders (idempotent) and register this checkout.
ensure_state_dirs() {
  [ -n "$FACTORY_STATE_DIR" ] || die "no repository to keep data for"
  mkdir -p "$FACTORY_STATE_DIR/runs" "$FACTORY_STATE_DIR/bugs" "$FACTORY_WORKTREES" "$FACTORY_STATE_DIR/history" \
    "$FACTORY_DOCS/specs" "$FACTORY_DOCS/plans" "$FACTORY_DOCS/bugs" \
    "$FACTORY_STATE_DIR/prompts" "$FACTORY_STATE_DIR/settings" "$FACTORY_STATE_DIR/templates"
  local reg="$FACTORY_STATE_DIR/checkout" have=""
  [ -f "$reg" ] && have="$(cat "$reg")"
  if [ "$have" != "$FACTORY_REPO" ]; then
    if [ -z "$have" ] || [ ! -e "$have/.git" ] || [ "${FACTORY_RELINK:-0}" = 1 ]; then
      printf '%s\n' "$FACTORY_REPO" > "$reg"
    fi
  fi
}

# make_self_ignoring DIR : a .gitignore of "*" inside DIR hides it from git
# without touching any tracked file or .git/info/exclude.
make_self_ignoring() {
  mkdir -p "$1"
  [ -f "$1/.gitignore" ] || printf '# created by the local factory: everything here stays out of git\n*\n' > "$1/.gitignore"
}

# ---- superpowers --------------------------------------------------------------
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

# The hash pins what the human approved: spec + plan for a feature, the bug
# report for a bug, and the list of existing tests that may change when there
# is one. Any later edit to those blocks in the issue body changes it, and the
# runner refuses the issue. (An issue without the tests block hashes exactly as
# before the block existed.)
content_hash_of_body() { # $1 = kind (feature|bug), $2 = body file
  { if [ "$1" = bug ]; then
      extract_block "$BUG_BEGIN" "$BUG_END" < "$2"
    else
      extract_block "$SPEC_BEGIN" "$SPEC_END" < "$2"
      printf '\n--factory-plan--\n'
      extract_block "$PLAN_BEGIN" "$PLAN_END" < "$2"
    fi
    if has_block "$CONTRACT_BEGIN" "$CONTRACT_END" < "$2"; then
      printf '\n--factory-contract--\n'
      extract_block "$CONTRACT_BEGIN" "$CONTRACT_END" < "$2"
    fi
    if has_block "$TESTS_BEGIN" "$TESTS_END" < "$2"; then
      printf '\n--factory-tests--\n'
      extract_block "$TESTS_BEGIN" "$TESTS_END" < "$2"
    fi; } | sha256_stdin
}

# ---- existing tests the approved issue allows to change ---------------------
# With TESTS_ARE_LOAD_BEARING=true no run may modify, rename or delete an existing
# test file, except the ones listed in the issue's tests block, which the human
# approved with the spec (or bug report) and which the hash pins:
#   - `path/to/file.test.ts`: why it changes
# One line per file; the reason says how far the change may go.

# test_changes_parse < block : "path<TAB>reason" per entry. Returns 1 on a line that
# is neither empty nor an entry (the line goes to stderr).
test_changes_parse() {
  awk '
    { sub(/\r$/, "") }
    /^[[:space:]]*$/ { next }
    match($0, /^- `[^`]+`: /) {
      p = substr($0, 4); p = substr(p, 1, index(p, "`") - 1)
      r = substr($0, RLENGTH + 1)
      if (r ~ /^[[:space:]]*$/) { print "no reason: " $0 > "/dev/stderr"; bad = 1; next }
      printf "%s\t%s\n", p, r; next
    }
    { print "not an entry: " $0 > "/dev/stderr"; bad = 1 }
    END { exit bad ? 1 : 0 }'
}

# valid_test_change_path PATH : a path the list may name: relative, of a test file or of one that
# decides the checks (lib/checks.sh).
valid_test_change_path() {
  case "$1" in ''|/*|*..*|.git/*|*' '*) return 1 ;; esac
  case "$1" in "${CONTEXT_DIR:-.factory-context}"/*) return 1 ;; esac
  is_test_file "$1" || is_check_file "$1" || is_manifest "$1"
}

# test_changes_block ENTRY... : the issue section for "PATH: REASON" entries,
# empty when there are none.
test_changes_block() {
  [ $# -gt 0 ] || return 0
  local e
  printf '## Tests that may change\n\n'
  printf 'The human approved changing or deleting these existing tests, for the stated reasons\n'
  printf 'only. Every other existing test stays locked.\n\n'
  printf '%s\n' "$TESTS_BEGIN"
  for e in "$@"; do printf -- '- `%s`: %s\n' "${e%%: *}" "${e#*: }"; done
  printf '%s\n' "$TESTS_END"
}

# tests_for_people ENTRY... : the human line(s) for "PATH: REASON" entries.
tests_for_people() {
  if [ $# -eq 0 ]; then
    printf '**Existing tests that may change:** none; every existing test stays locked.\n'
    return 0
  fi
  local e
  printf '**Existing tests that may change:**\n\n'
  for e in "$@"; do printf -- '- `%s`: %s\n' "${e%%: *}" "${e#*: }"; done
}

# md_section NAME < markdown : the body of the first heading (level 2 or deeper) whose
# text equals NAME, ignoring case; it ends at the next heading of the same or a higher
# level. Lines inside a code fence never start or end a section. The body is trimmed;
# a body of only <!-- ... --> lines counts as empty. Exit 0 when the body is not empty.
md_section() {
  tr -d '\r' | awk -v name="$1" '
    BEGIN { want = tolower(name); gsub(/^[ \t]+|[ \t]+$/, "", want) }
    {
      line = $0; sub(/^[ \t]+/, "", line)
      if (match(line, /^(```+|~~~+)/)) {
        ch = substr(line, 1, 1); len = RLENGTH
        if (!fence) { fence = 1; fch = ch; flen = len; if (on) body[++n] = $0; next }
        if (ch == fch && len >= flen && substr(line, len + 1) ~ /^[ \t]*$/) { fence = 0; if (on) body[++n] = $0; next }
      }
    }
    !fence && /^#+[ \t]/ {
      lvl = 0; t = $0
      while (substr(t, 1, 1) == "#") { lvl++; t = substr(t, 2) }
      gsub(/^[ \t]+|[ \t]+$/, "", t); t = tolower(t)
      if (on && lvl <= sec) { on = 0; done = 1 }
      if (!on && !done && lvl >= 2 && t == want) { on = 1; sec = lvl; next }
    }
    on { body[++n] = $0 }
    END {
      s = 1; while (s <= n && body[s] ~ /^[[:space:]]*$/) s++
      e = n; while (e >= s && body[e] ~ /^[[:space:]]*$/) e--
      real = 0
      for (i = s; i <= e; i++) if (body[i] !~ /^[[:space:]]*<!--.*-->[[:space:]]*$/ && body[i] !~ /^[[:space:]]*$/) real = 1
      if (!real) exit 1
      for (i = s; i <= e; i++) print body[i]
    }'
}

# strip_marker_lines < text : the text without lines holding a factory marker comment.
strip_marker_lines() {
  grep -Fv -e '<!-- factory-' -e '<!-- /factory-' || true
}

# refuse_marker_text WHAT TEXT : dies when TEXT holds a factory marker comment.
refuse_marker_text() {
  case "$2" in
    *'<!-- factory-'*|*'<!-- /factory-'*) die "$1 contains a factory marker comment; remove it first" ;;
  esac
}

# details_block SUMMARY < body : a collapsed block; the empty lines keep markdown inside it working.
details_block() {
  printf '<details><summary>%s</summary>\n\n' "$1"
  cat
  printf '\n</details>\n'
}

# handback_headline REASON : the reason when its first paragraph is one short plain line,
# else a fixed sentence (the full reason follows below the headline).
handback_headline() {
  local first
  first="$(printf '%s\n' "$1" | tr -d '\r' | awk 'NF { started = 1 } started { if (!NF) exit; print }')"
  # Only a one-line paragraph is trimmed; a longer one falls back below.
  case "$first" in *$'\n'*) ;; *) first="$(printf '%s' "$first" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')" ;; esac
  case "$first" in
    ''|*$'\n'*|*'```'*|-*|'#'*|'|'*|'>'*|*:) first='' ;;
  esac
  if [ -n "$first" ] && [ "${#first}" -le 300 ]; then
    printf '%s\n' "$first"
  else
    printf 'It stopped and needs you; the reason is below.\n'
  fi
}

# rootcause_summary < report : the parts of a root cause report a person decides on, in
# order, each under a bold label; empty sections are left out. Exit 1 without a root cause.
rootcause_summary() {
  local report body label
  report="$(cat)"
  md_section "Root cause" <<<"$report" >/dev/null || return 1
  for label in "Root cause" "Proposed fix" "Files to change" "Open questions"; do
    body="$(md_section "$label" <<<"$report")" || continue
    printf '**%s**\n%s\n\n' "$label" "$body"
  done
}

# add_test_changes BODY SECTION : the tests section goes where the template has
# {{TESTS}} (already filled); a template without it gets the section at the end.
add_test_changes() {
  [ -n "$2" ] || return 0
  grep -Fxq "$TESTS_BEGIN" "$1" || printf '\n%s\n' "$2" >> "$1"
}

# check_test_change ENTRY BASE : dies unless ENTRY is "PATH: REASON" naming an
# existing test file on BASE (origin/BASE when fetched, else BASE).
check_test_change() {
  local p r ref
  case "$1" in *': '*) ;; *) die "--test-change needs \"PATH: REASON\", got: $1" ;; esac
  p="${1%%: *}"; r="${1#*: }"
  valid_test_change_path "$p" || die "--test-change $p: not a relative test file path (TEST_FILE_REGEX) nor a file that configures the checks (CHECK_GLOBS), or in a local-only folder"
  [ -n "$(printf '%s' "$r" | tr -d '[:space:]')" ] || die "--test-change $p: the reason is empty"
  case "$r" in *'<!--'*|*'`'*|*$'\n'*) die "--test-change $p: the reason must be one line, without backticks or <!--" ;; esac
  ref="$2"; git rev-parse -q --verify "origin/$2^{commit}" >/dev/null 2>&1 && ref="origin/$2"
  git cat-file -e "$ref:$p" 2>/dev/null || die "--test-change $p: not a file on $ref"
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

# Everything the runner posts to GitHub goes through this first: agents may
# have read production data through the read-only tools, and an issue comment
# or PR body is far more visible than a log line. Pattern-based, so it is a
# net, not a guarantee. Prints the scrubbed text; logs how many were replaced.
scrub_secrets() {
  perl -0777 -pe '
    my $n = 0;
    $n += s/-----BEGIN [A-Z ]*PRIVATE KEY-----.*?-----END [A-Z ]*PRIVATE KEY-----/[REDACTED PRIVATE KEY]/gs;
    $n += s/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/[REDACTED AWS KEY]/g;
    $n += s/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/[REDACTED TOKEN]/g;
    $n += s/\bgithub_pat_[A-Za-z0-9_]{20,}/[REDACTED TOKEN]/g;
    $n += s/\bxox[abprs]-[A-Za-z0-9-]{10,}/[REDACTED TOKEN]/g;
    $n += s/\b[0-9]{8,12}:[A-Za-z0-9_-]{35}\b/[REDACTED TOKEN]/g;
    $n += s/\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}/[REDACTED TOKEN]/g;
    $n += s/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/[REDACTED JWT]/g;
    $n += s/\b(Bearer|Basic)\s+[A-Za-z0-9._~+\/-]{16,}=*/$1 [REDACTED]/g;
    $n += s/\b((?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)["\x27]?\s*[:=]\s*["\x27]?)[^\s"\x27,;]{6,}/$1\[REDACTED]/gi;
    $n += s/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/[REDACTED EMAIL]/g;
    print STDERR "[factory]   scrubbed $n secret-like value(s)\n" if $n;
  '
}

# Text from an agent reply must not be able to forge the runner's
# machine-readable lines or close a marker block early. Also scrubbed.
sanitize_agent_text() {
  # awk reads all input, so a long reply cannot SIGPIPE the writer under pipefail.
  grep -v -E '^(FACTORY_[A-Z]+:|PROVE_TEST:|REPRODUCE:|<!-- /?factory-)' \
    | awk 'n + length($0) < 20000 { print; n += length($0) + 1 }' | scrub_secrets || true
}

# Conventional Commits title: keep one the human already wrote.
conventional_title() { # $1 type (feat|fix), $2 title
  case "$2" in
    [a-z]*:\ *|[a-z]*\(*\):\ *|[a-z]*!:\ *) printf '%s\n' "$2" ;;
    *) printf '%s: %s\n' "$1" "$2" ;;
  esac
}

# --- the PR summary -----------------------------------------------------------
# An accepting verifier ends its reply with a summary for the human reviewer, in
# a fixed shape, between these two lines. The last complete block wins (agents
# redraft). The runner puts what it builds from it between the region markers
# of the PR body, and rebuilds that region after every review round.
SUMMARY_BEGIN='FACTORY_SUMMARY: begin'
SUMMARY_END='FACTORY_SUMMARY: end'
PR_REGION_BEGIN='<!-- factory-summary:begin -->'
PR_REGION_END='<!-- factory-summary:end -->'

# summary_block < reply : the last complete summary block, without its markers.
summary_block() {
  perl -0777 -ne 'my @b = /^FACTORY_SUMMARY: begin[ \t]*\r?\n(.*?)^FACTORY_SUMMARY: end[ \t]*\r?$/msg; print $b[-1] if @b' || true
}

# without_summary < reply : the reply with every summary block taken out.
without_summary() {
  perl -0777 -pe 's/^FACTORY_SUMMARY: begin[ \t]*\r?\n.*?^FACTORY_SUMMARY: end[ \t]*\r?(\n|\z)//msg' || true
}

# shorten LIMIT < line : the first line, cut at a word boundary with an ellipsis.
shorten() {
  perl -CS -e 'my $l = shift; my $s = <STDIN> // ""; chomp $s; $s =~ s/\s+/ /g; $s =~ s/^ | $//g;
    if (length($s) > $l) { $s = substr($s, 0, $l - 1); $s =~ s/\s+\S*$// if $s =~ /\s/; $s .= "\x{2026}" }
    print "$s\n"' "$1"
}

# summary_title < block : the TITLE line, without a Conventional Commits type.
summary_title() {
  sed -n 's/^TITLE:[[:space:]]*//p' | head -n 1 | sed -E 's/^[a-z]+(\([^)]*\))?!?:[[:space:]]+//' | shorten 72
}

# summary_section NAME < block : the text under the heading NAME, up to the
# next heading, without leading or trailing blank lines. Headings of any level,
# or a line that is only **NAME**, match; case and a trailing colon are ignored.
summary_section() {
  awk -v want="$1" '
    function key(s) { sub(/^[ \t]*#+[ \t]*/, "", s); gsub(/\*\*/, "", s); sub(/[ \t:]+$/, "", s); sub(/^[ \t]+/, "", s); return tolower(s) }
    /^[ \t]*#+[ \t]/ || /^[ \t]*\*\*[^*]+\*\*:?[ \t]*$/ { on = (key($0) == tolower(want)); next }
    on { buf[++n] = $0 }
    END { s = 1; while (s <= n && buf[s] ~ /^[ \t]*$/) s++
          e = n; while (e >= s && buf[e] ~ /^[ \t]*$/) e--
          for (i = s; i <= e; i++) print buf[i] }'
}

# bullets MAX POINTER < text : the bullet items ("- ", "* ", "1. "), an indented
# line continuing the one before, as "- item" lines, each at most 400 characters.
# Past MAX, one last line says how many more there are and where (POINTER).
bullets() {
  awk '
    /^[ \t]*([-*+]|[0-9]+[.)])[ \t]+/ { if (cur != "") print cur; cur = $0; sub(/^[ \t]*([-*+]|[0-9]+[.)])[ \t]+/, "", cur); next }
    /^[ \t]+[^ \t]/ && cur != "" { l = $0; sub(/^[ \t]+/, "", l); cur = cur " " l; next }
    { if (cur != "") print cur; cur = "" }
    END { if (cur != "") print cur }' | {
    n=0; more=0
    while IFS= read -r item; do
      n=$((n + 1))
      if [ "$n" -le "$1" ]; then printf -- '- %s\n' "$(printf '%s' "$item" | shorten 400)"; else more=$((more + 1)); fi
    done
    [ "$more" -eq 0 ] || printf -- '- ... %s more: %s\n' "$more" "$2"
  }
}

# replace_region FILE < region : FILE with the text between the region markers
# replaced. Prints nothing (and fails) when FILE has no region.
replace_region() {
  REGION="$(cat)" perl -0777 -e '
    my $t = do { local $/; open my $f, "<", $ARGV[0] or exit 1; <$f> };
    my ($b, $e) = ("<!-- factory-summary:begin -->", "<!-- factory-summary:end -->");
    my $i = index($t, $b); my $j = index($t, $e);
    exit 1 if $i < 0 || $j < $i;
    print substr($t, 0, $i), $ENV{REGION}, substr($t, $j + length $e);' "$1"
}

# --- shared by factory-feature and factory-bug --------------------------------

one_line() { printf '%s' "$1" | tr '\r\n' '  ' | sed 's/  */ /g; s/^ //; s/ $//'; }

# abs_existing FILE ROOT : absolute path of an existing file (cwd first, then ROOT).
abs_existing() {
  local f="$1"
  [ -f "$f" ] || f="$2/$1"
  [ -f "$f" ] || die "no such file: $1"
  printf '%s/%s\n' "$(cd "$(dirname "$f")" && pwd -P)" "$(basename "$f")"
}

# emit_doc FILE : contents, CR stripped, guaranteed to end with a newline.
emit_doc() {
  tr -d '\r' < "$1"
  [ -z "$(tail -c 1 "$1")" ] || printf '\n'
}

refuse_marker_comments() { # files...
  local f
  for f in "$@"; do
    if grep -Fq '<!-- factory-' "$f" || grep -Fq '<!-- /factory-' "$f"; then
      die "$f contains a factory marker comment; remove it first"
    fi
  done
}

# Issue templates: <kit>/templates/NAME, or <kit>/local/templates/NAME to override.
# issue_template NAME BLOCK... : prints the template's path after checking that it
# has each block placeholder (a line `{{BLOCK}}`, exactly once) and no factory marker
# of its own: the markers and the hash come only from the placeholders.
issue_template() {
  local name="$1" f b; shift
  f="$(kit_file "templates/$name")"
  [ -f "$f" ] || die "template not found: templates/$name"
  if grep -Fq '<!-- factory-' "$f" || grep -Fq '<!-- /factory-' "$f"; then
    die "$f contains a factory marker comment; use the {{...}} placeholders instead"
  fi
  for b in "$@"; do
    [ "$(grep -c "^{{$b}}[[:space:]]*\$" "$f")" = 1 ] || die "$f must contain the line {{$b}} exactly once"
  done
  printf '%s\n' "$f"
}

# fill_template TEMPLATE KEY=VALUE... : replaces each {{KEY}} in one pass, so text
# inside a value is never expanded again. One-line values have | escaped (they may
# sit in a table cell); unknown placeholders are left as they are.
fill_template() {
  local tpl="$1" kv; shift
  local args=()
  for kv in "$@"; do args+=(--arg "${kv%%=*}" "${kv#*=}"); done
  local vars; vars="$(jq -n -c ${args[@]+"${args[@]}"} '$ARGS.named')"
  jq -Rjs --argjson v "$vars" '
    gsub("\\{\\{(?<k>[A-Z_]+)\\}\\}";
      (.k as $k | $v[$k]) as $x
      | if $x == null then "{{" + .k + "}}"
        elif ($x | test("\n")) then $x
        else ($x | gsub("\\|"; "\\|")) end)' < "$tpl"
}

# finish_issue_body BODY KIND : fill in the content hash, check the size.
finish_issue_body() {
  local hash size
  hash="$(content_hash_of_body "$2" "$1")"
  awk -v h="$hash" -v hb="$HANDOFF_BEGIN" '$0 == hb { seen = 1 } seen && !done && $0 == "content_sha256: PENDING" { print "content_sha256: " h; done = 1; next } { print }' \
    "$1" > "$1.tmp" && mv "$1.tmp" "$1"
  size="$(wc -c < "$1" | tr -d ' ')"
  [ "$size" -le 65000 ] || die "issue body is $size bytes; GitHub allows 65536. Split the work into smaller issues."
}

# create_factory_issue TITLE BODY KIND_LABEL HOLD(0|1) : prints the issue URL.
create_factory_issue() {
  local url
  require_cmd gh jq
  gh auth status >/dev/null 2>&1 || die "gh is not authenticated (gh auth login)"
  gh label list --limit 200 --json name \
    | jq -e --arg a "$LABEL_READY" --arg b "$3" 'map(.name) | (index($a) != null) and (index($b) != null)' >/dev/null \
    || die "factory labels are missing; run $(fcmd factory-labels) --apply first"
  if [ "$4" -eq 1 ]; then
    url="$(gh issue create --title "$1" --body-file "$2" --label "$3")"
    log "created (not queued): $url"
    log "queue it later with: gh issue edit ${url##*/} --add-label $LABEL_READY"
  else
    url="$(gh issue create --title "$1" --body-file "$2" --label "$3" --label "$LABEL_READY")"
    log "created and queued: $url"
    log "run it with: $(fcmd factory-run) ${url##*/}"
  fi
  printf '%s\n' "$url"
}

# --- read-only tools granted once per repo (factory-tools / factory-setup) ---

tools_file() { printf '%s/tools.json\n' "$(factory_state_dir)"; }

# Prints the tools JSON ({mcp:[],bash:[],env:{},preflight:[]}), empty object if none.
tools_json() {
  local f; f="$(tools_file 2>/dev/null)" || { echo '{}'; return; }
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

# Who last edited an issue comment (its GraphQL id); empty when GitHub names nobody. 1 when
# it cannot be read.
gh_comment_editor() { # $1 comment id -> login or empty
  gh api graphql -f query='query($id:ID!){node(id:$id){... on IssueComment{editor{login}}}}' -f id="$1" \
    | jq -r '.data.node | if type == "object" then .editor.login // "" else error("no such comment") end'
}

# The latest time LABEL was added to ISSUE, and by whom: "login<TAB>time".
gh_last_labeled() { # $1 issue, $2 label
  local nwo
  nwo="$(gh repo view --json nameWithOwner | jq -r '.nameWithOwner')"
  gh api "repos/$nwo/issues/$1/events" --paginate \
    | jq -s -r --arg l "$2" 'add // [] | map(select(.event == "labeled" and .label.name == $l))
        | last // empty | "\(.actor.login)\t\(.created_at)"'
}

gh_repo_visibility() { gh repo view --json visibility | jq -r '.visibility // "UNKNOWN"'; }

# resolve_issue_number N : N may be an issue or the factory's pull request for it
# (issues and PRs share GitHub's numbering). Prints the issue number; fails for a PR
# the factory did not open.
resolve_issue_number() {
  local head m
  head="$(gh pr view "$1" --json headRefName 2>/dev/null | jq -r '.headRefName // empty' 2>/dev/null || true)"
  [ -n "$head" ] || { printf '%s\n' "$1"; return 0; }
  case "$head" in
    "$FEATURE_BRANCH_PREFIX"*) m="${head#"$FEATURE_BRANCH_PREFIX"}" ;;
    "$BUG_BRANCH_PREFIX"*) m="${head#"$BUG_BRANCH_PREFIX"}" ;;
    *) return 1 ;;
  esac
  case "$m" in ''|*[!0-9]*) return 1 ;; esac
  printf '%s\n' "$m"
}

word_in_list() { # $1 word, $2 space-separated list
  case " $2 " in *" $1 "*) return 0 ;; esac
  return 1
}

# --- News -----------------------------------------------------------------------
# What the sessions that listen (factory loop wait --news) tell the human. <data>/news.jsonl gets
# one line for each piece of news and is never rewritten: the number of a line is its id.
# <data>/news-told holds the last id that a session told.
news_count() { local n=0; [ ! -f "$1/news.jsonl" ] || n="$(wc -l < "$1/news.jsonl" | tr -d ' ')"; echo "$n"; } # DATA
news_told() { # DATA ; from the start again when the file was removed
  local n; n="$(cat "$1/news-told" 2>/dev/null)" || n=0
  case "$n" in ''|*[!0-9]*) n=0 ;; esac
  [ "$n" -le "$(news_count "$1")" ] || n=0
  echo "$n"
}
news_mark_told() { # DATA ID : never backwards, since several sessions can listen
  [ "$2" -gt "$(news_told "$1")" ] && [ "$2" -le "$(news_count "$1")" ] || return 0
  printf '%s\n' "$2" > "$1/news-told"
}
news_after() { # DATA ID : JSON array; a last line that is still being written is left out
  [ -f "$1/news.jsonl" ] || { echo '[]'; return 0; }
  jq -R -s -c --argjson after "$2" 'split("\n")[:-1] | to_entries | map(select(.key >= $after)
    | (.key + 1) as $id | .value | (fromjson? // empty) | {id: $id} + .)' "$1/news.jsonl"
}
# news_add KIND TITLE MESSAGE [LINK] : for this repository; with NEWS_SCOPE=all also for every
# other one where the loop is on. Never stops a run.
news_add() {
  local line dirs="$FACTORY_STATE_DIR" key co d
  line="$(jq -n -c --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg k "$1" --arg t "$(printf '%s' "$2" | scrub_secrets)" \
      --arg m "$(printf '%s' "$3" | scrub_secrets)" --arg l "${4:-}" '
    def clean: explode | map(if . < 32 or (. >= 127 and . <= 159) then 32 else . end) | implode;
    {at: $at, kind: $k, title: ($t | clean), message: ($m | clean), link: (if $l == "" then null else ($l | clean) end)}')" || return 0
  if [ "${NEWS_SCOPE:-}" = all ]; then
    while IFS="$(printf '\t')" read -r key co; do
      d="$HUB_DIR/repos/$key"
      if [ "$d" != "$FACTORY_STATE_DIR" ] && loops_in "$key"; then dirs="$dirs
$d"; fi
    done < <(hub_repos)
  fi
  while IFS= read -r d; do
    [ -n "$d" ] && [ -d "$d" ] || continue
    printf '%s\n' "$line" >> "$d/news.jsonl" || true
  done <<<"$dirs"
}
# news_started TITLE MESSAGE [LINK] : work began. Only for the sessions, and Telegram without a sound.
news_started() { news_add started "$@"; telegram_send "$1" "$2" "${3:-}" quiet; }

# Telegram, set up by factory telegram setup: <hub>/telegram.conf holds the bot's token and the
# chat, a line each, for this user only.
# telegram_api TOKEN METHOD SECONDS < JSON : the token stays out of curl's arguments, which every
# user of the machine can see.
telegram_api() {
  curl -sS -m "$3" -H 'Content-Type: application/json' --data-binary @- \
    --config <(printf 'url = "https://api.telegram.org/bot%s/%s"\n' "$1" "$2") 2>/dev/null
}
# telegram_send TITLE MESSAGE [LINK] [quiet] : 1 when it was not delivered and Telegram is set up.
telegram_send_now() {
  local token chat
  token="$(sed -n 1p "$HUB_DIR/telegram.conf")"; chat="$(sed -n 2p "$HUB_DIR/telegram.conf")"
  jq -n --arg c "$chat" --arg t "$(printf '%s\n%s' "$1" "$2" | scrub_secrets)" --arg r "${FACTORY_REPO_KEY/__//}" --arg l "${3:-}" --arg q "${4:-}" \
      '{chat_id: $c, text: ([$t, $r, $l] | map(select(. != "")) | join("\n") | .[:4000]), disable_notification: ($q == "quiet")}' \
    | telegram_api "$token" sendMessage 10 | jq -e '.ok == true' >/dev/null 2>&1
}
telegram_send() {
  [ -f "$HUB_DIR/telegram.conf" ] && command -v curl >/dev/null 2>&1 || return 0
  telegram_send_now "$@" || true
}

notify() { # $1 title $2 message [$3 link] ; NEWS_OFF=1: not for the sessions and Telegram
  if [ -z "${NEWS_OFF:-}" ]; then news_add news "$@"; telegram_send "$@"; fi
  notify_webhook "$@"
  [ "${NOTIFY:-true}" = true ] || return 0
  command -v osascript >/dev/null 2>&1 || return 0
  osascript -e "display notification \"${2//\"/\'}\" with title \"${1//\"/\'}\"" >/dev/null 2>&1 || true
}

# notify_webhook TITLE MESSAGE [LINK] : POST to NOTIFY_WEBHOOK, for a phone. A Slack
# incoming webhook gets {"text": ...}; anything else (ntfy.sh, a self-hosted ntfy) gets
# the plain text, with the title and link as ntfy headers. Secrets are scrubbed; a
# failure never stops a run.
notify_webhook() {
  [ -n "${NOTIFY_WEBHOOK:-}" ] || return 0
  command -v curl >/dev/null 2>&1 || return 0
  local title msg link="${3:-}"
  title="$(printf '%s' "$1" | scrub_secrets)"; msg="$(printf '%s' "$2" | scrub_secrets)"
  case "$NOTIFY_WEBHOOK" in
    https://hooks.slack.com/*)
      jq -n --arg t "*$title*  $msg${link:+  $link}" '{text: $t}' \
        | curl -fsS -m 10 -H 'Content-Type: application/json' --data-binary @- "$NOTIFY_WEBHOOK" >/dev/null 2>&1 || true ;;
    *)
      printf '%s%s' "$msg" "${link:+
$link}" | curl -fsS -m 10 -H "Title: $title" ${link:+-H "Click: $link"} --data-binary @- "$NOTIFY_WEBHOOK" >/dev/null 2>&1 || true ;;
  esac
}

# Run a command in its own session (process group), so a stop reaches it and every
# agent it started, and closing the terminal or Claude session does not.
# Only ever called with & : exec makes $! the pid (and process group) of the command.
detach() { exec perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV or die "exec: $!"' -- "$@"; }

# Alive and not a zombie (a finished child waits to be reaped and still answers kill -0).
pid_running() { local st; st="$(ps -o stat= -p "$1" 2>/dev/null | tr -d ' ')"; [ -n "$st" ] && [ "${st#Z}" = "$st" ]; }

# review_lock_held DIR : a code review holds its pull request (DIR is reviews/active/<PR>): one
# that runs, with its process (DIR/pid), or one that was prepared for the human's session and
# waits for their answer (DIR/prepared: "REVIEW_ID EPOCH"), for CODE_REVIEW_HOLD seconds.
review_lock_held() {
  local at
  if [ -f "$1/pid" ] && pid_running "$(cat "$1/pid")"; then return 0; fi
  [ -f "$1/prepared" ] || return 1
  at="$(cut -d' ' -f2 < "$1/prepared")"
  case "$at" in ''|*[!0-9]*) return 1 ;; esac
  [ $(( $(date +%s) - at )) -lt "$CODE_REVIEW_HOLD" ]
}

# with_lock FILE COMMAND ARGS... : runs COMMAND (a function too) in a subshell while holding
# FILE's lock, and returns its status. The kernel holds the lock and frees it when the
# process ends, however it ends: none is ever left behind, so none has to be taken over.
# For moments only. perl takes the lock on the subshell's descriptor, which outlives it.
with_lock() {
  local f="$1"; shift
  ( perl -MFcntl=:flock -e 'open(my $l, ">&=", 9) or die "lock: $!\n"; flock($l, LOCK_EX) or die "lock: $!\n"' && "$@" ) 9> "$f"
}

# install_deps WORKTREE LOG : installs the worktree's dependencies (SETUP_CMD, else from
# the lockfile). Prints the command; returns 1 when it fails.
install_deps() {
  local wt="$1" logf="$2" cmd=""
  if [ -n "$SETUP_CMD" ]; then cmd="$SETUP_CMD"
  elif [ -f "$wt/pnpm-lock.yaml" ]; then cmd="pnpm install --frozen-lockfile"
  elif [ -f "$wt/yarn.lock" ]; then cmd="yarn install --immutable || yarn install --frozen-lockfile"
  elif [ -f "$wt/bun.lockb" ] || [ -f "$wt/bun.lock" ]; then cmd="bun install --frozen-lockfile"
  elif [ -f "$wt/package-lock.json" ]; then cmd="npm ci"
  elif [ -f "$wt/package.json" ]; then cmd="npm install"
  fi
  [ -n "$cmd" ] || return 0
  printf '%s\n' "$cmd"
  (cd "$wt" && bash -c "$cmd") > "$logf" 2>&1
}

# ---- dependencies and stacked pull requests ------------------------------------
# A feature issue built from a task contract names the tasks it depends on
# (handoff `depends_on`, task ids). Each one is found by its issue (`task_id`) and
# that issue's pull request (branch FEATURE_BRANCH_PREFIX<n>):
#   merged into the trunk            satisfied
#   open (a draft PR waiting for you) the issue builds on top of it: a stacked PR
#                                     (STACKING=true; with false, it waits for the merge)
#   anything else                    it waits: not built yet, handed back, closed
# At most one dependency may still be open; with more, the issue waits.

is_factory_branch() { case "$1" in "$FEATURE_BRANCH_PREFIX"*|"$BUG_BRANCH_PREFIX"*) return 0 ;; esac; return 1; }

# dependency_state DEPENDS_ON : sets DEP_STATE (none, merged, stack or wait), and for a
# stack DEP_BRANCH, DEP_PR (url) and DEP_ISSUE; for wait, DEP_REASON.
dependency_state() {
  DEP_STATE=none; DEP_BRANCH=""; DEP_PR=""; DEP_ISSUE=""; DEP_REASON=""
  [ -n "$(printf '%s' "$1" | tr -d ' ,')" ] || return 0
  local issues t n br pr st base open_n=0 waits=""
  issues="$(gh issue list --state all --label "$LABEL_KIND_FEATURE" --limit 500 --json number,body 2>/dev/null || echo '[]')"
  for t in $(printf '%s' "$1" | tr ',' ' '); do
    n="$(jq -r --arg t "$t" '[.[] | select((.body // "") | split("\n") | map(sub("\r$"; "")) | index("task_id: " + $t))]
                             | sort_by(.number) | last | .number // empty' <<<"$issues")"
    if [ -z "$n" ]; then waits="$waits; \`$t\` has no factory issue yet"; continue; fi
    br="$FEATURE_BRANCH_PREFIX$n"
    pr="$(gh pr list --head "$br" --state all --json number,url,state,baseRefName,mergedAt 2>/dev/null \
          | jq -c 'sort_by(.number) | last // empty' 2>/dev/null || true)"
    if [ -z "$pr" ]; then waits="$waits; #$n (\`$t\`) has no pull request yet"; continue; fi
    st="$(jq -r .state <<<"$pr")"; base="$(jq -r '.baseRefName // ""' <<<"$pr")"
    case "$st" in
      MERGED)
        if is_factory_branch "$base"; then waits="$waits; #$n (\`$t\`) was merged into \`$base\`, not the trunk"; fi ;;
      OPEN)
        open_n=$((open_n + 1)); DEP_BRANCH="$br"; DEP_PR="$(jq -r .url <<<"$pr")"; DEP_ISSUE="$n" ;;
      *) waits="$waits; #$n (\`$t\`): its pull request was closed without merging" ;;
    esac
  done
  if [ -n "$waits" ]; then DEP_STATE="wait"; DEP_REASON="${waits#; }"
  elif [ "$open_n" -eq 0 ]; then DEP_STATE=merged
  elif [ "$open_n" -eq 1 ] && [ "${STACKING:-true}" = true ]; then DEP_STATE=stack
  elif [ "$open_n" -eq 1 ]; then DEP_STATE="wait"; DEP_REASON="#$DEP_ISSUE is not merged yet (STACKING=false)"
  else DEP_STATE="wait"; DEP_REASON="$open_n of its dependencies are still open pull requests; a PR stacks on one at most"; fi
  return 0
}

# runnable_ready_issues : the issues labeled ready that can run here now. First those whose
# saved work continues (resumable_ready), then the others whose dependencies allow it, each
# oldest first. Left out, since a run would only exit 4, at every check: saved work that is
# locked, and an issue with its branch on origin and nothing saved here, which another
# machine has claimed.
runnable_ready_issues() {
  local n deps ready heads
  ready="$(gh_issue_numbers_with_label "$LABEL_READY" 2>/dev/null || true)"
  [ -n "$ready" ] || return 0
  with_saved_work <<<"$ready" | not_locked
  heads="$(git ls-remote --heads origin 2>/dev/null)" || heads=""   # not readable: nothing is left out
  while IFS= read -r n; do
    if resume_env "$n" >/dev/null; then continue; fi
    if [ ! -f "$(factory_state_dir)/bugs/$n/state.env" ]; then   # else the branch is this machine's
      case "$heads"$'\n' in
        *"refs/heads/$FEATURE_BRANCH_PREFIX$n"$'\n'*|*"refs/heads/$BUG_BRANCH_PREFIX$n"$'\n'*) continue ;;
      esac
    fi
    deps="$(gh issue view "$n" --json body 2>/dev/null | jq -r '.body // ""' \
            | extract_block "$HANDOFF_BEGIN" "$HANDOFF_END" | handoff_field depends_on)"
    if [ -n "$deps" ]; then
      dependency_state "$deps"
      [ "$DEP_STATE" != wait ] || continue
    fi
    printf '%s\n' "$n"
  done <<<"$ready"
}

# pr_marker_field BODY_FILE KEY : a value of the factory-pr:v1 marker of a PR body.
pr_marker_field() {
  grep -o '<!-- factory-pr:v1 [^>]*-->' "$1" | tail -n 1 | tr ' ' '\n' | sed -n "s/^$2=//p" | head -n 1
}

# over_budget LIMIT AMOUNT : AMOUNT (US dollars) is above LIMIT; an empty LIMIT is no limit.
over_budget() {
  [ -n "$1" ] || return 1
  awk -v l="$1" -v a="${2:-0}" 'BEGIN { exit !(a + 0 > l + 0) }'
}

# usage_limit_reset FILE... : prints the epoch at which a Claude usage limit named in
# FILE resets (Claude Code reports "...limit reached|<epoch>"), an hour from now when it
# says no time, and returns 1 when FILE does not report a usage or rate limit.
usage_limit_reset() {
  local t
  grep -Eqi 'usage limit|limit reached|rate.limit|rate_limit_error|too many requests|quota' "$@" 2>/dev/null || return 1
  t="$(grep -Eoi 'limit reached[^0-9]{0,3}[0-9]{10}' "$@" 2>/dev/null | grep -Eo '[0-9]{10}' | head -n 1 || true)"
  [ -n "$t" ] || t=$(( $(date +%s) + 3600 ))
  printf '%s\n' "$t"
}

# watch_pause UNTIL_EPOCH REASON : the watch starts nothing before UNTIL_EPOCH.
watch_pause() {
  mkdir -p "$HUB_DIR/watch"
  printf '%s\n%s\n' "$1" "$2" > "$HUB_DIR/watch/paused-until"
}

# hub_repos : the repositories set up on this machine, "key<TAB>checkout" one per line.
hub_repos() {
  local d co
  for d in "$HUB_DIR"/repos/*/; do
    [ -f "$d/checkout" ] || continue
    co="$(cat "$d/checkout")"; [ -d "$co/.git" ] || [ -f "$co/.git" ] || continue
    printf '%s\t%s\n' "$(basename "$d")" "$co"
  done
}

# loops_in KEY : whether the loop is on in that repository, as its config says now.
loops_in() {
  ( WATCH=false
    for f in "$HUB_DIR/config.conf" "$HUB_DIR/repos/$1/config.conf"; do
      # shellcheck source=/dev/null
      [ ! -f "$f" ] || . "$f"
    done
    [ "$WATCH" = true ] ) >/dev/null 2>&1
}

# The session or terminal that runs the loop of a repository (factory loop run) is named in
# <data>/loop-runner/: pid, and info (since when, seconds between checks, its folder).
loop_runner() { # DATA : its pid, or 1 when none runs
  local p; p="$(cat "$1/loop-runner/pid" 2>/dev/null)" && [ -n "$p" ] && pid_running "$p" && printf '%s\n' "$p"
}

# loop_listening DATA : whether a session waits for the news of a repository (<data>/listeners/PID).
loop_listening() {
  local f
  for f in "$1"/listeners/*; do
    [ -f "$f" ] || continue
    if pid_running "${f##*/}"; then return 0; fi
    rm -f "$f"
  done
  return 1
}

# active_in DATA : how many batches and code reviews run in one repository's data folder.
active_in() {
  local st="$1" n=0 p
  if [ -f "$st/batch/worker.lock/pid" ] && pid_running "$(cat "$st/batch/worker.lock/pid")"; then n=$((n + 1)); fi
  for p in "$st"/reviews/active/*/pid; do [ -f "$p" ] && pid_running "$(cat "$p")" && n=$((n + 1)); done
  printf '%s\n' "$n"
}

# spent_last_day : US dollars of Claude calls by runs and code reviews that started in the
# last 24 hours, in every repository on this machine.
spent_last_day() {
  local since; since=$(( $(date +%s) - 86400 ))
  { for f in "$HUB_DIR"/repos/*/runs/*/run.json "$HUB_DIR"/repos/*/reviews/*/review.json; do
      if [ -f "$f" ]; then cat "$f"; fi
    done; } | jq -s --argjson since "$since" \
      'map(select((.started_at // "1970-01-01T00:00:00Z") | fromdateiso8601 >= $since) | .claude.cost_usd // 0) | add // 0'
}

# claude_smoke OUTFILE : one tiny `claude -p` call, to learn before claiming an issue
# that Claude Code starts here at all (signed in, within limits, not refused as a
# nested session). Prints a one-line reason and returns 1 when it does not.
claude_smoke() {
  local out="$1" err="$1.err" model=()
  [ -n "$CLAUDE_PREFLIGHT_MODEL" ] && model=(--model "$CLAUDE_PREFLIGHT_MODEL")
  mcp_managed || model+=(--strict-mcp-config)   # no server is needed to say OK
  # perl alarm: a timeout that also exists on macOS.
  if perl -e 'alarm shift; exec @ARGV or die "exec: $!"' 120 \
       "$CLAUDE_BIN" -p --output-format json --max-turns 1 ${model[@]+"${model[@]}"} \
       "This is a connectivity check. Reply with exactly: FACTORY_OK" > "$out" 2> "$err" </dev/null \
     && jq -e 'type == "object" and (.is_error // false) == false and ((.result // "") != "")' "$out" >/dev/null 2>&1; then
    return 0
  fi
  local why
  why="$(jq -r 'select(type == "object") | .result // empty' "$out" 2>/dev/null | head -n 1)"
  [ -n "$why" ] || why="$(grep -v '^[[:space:]]*$' "$err" 2>/dev/null | head -n 1)"
  [ -n "$why" ] || why="no answer within 120s"
  printf '%s\n' "$why" | head -c 300; echo
  return 1
}

# --- Handed-back work: saved state and questions ------------------------------------
# shellcheck source=parked.sh
. "$FACTORY_KIT_DIR/lib/parked.sh"

# --- MCP servers of the agents ----------------------------------------------------------
# shellcheck source=mcp.sh
. "$FACTORY_KIT_DIR/lib/mcp.sh"

# --- What decides the checks -----------------------------------------------------------
# shellcheck source=checks.sh
. "$FACTORY_KIT_DIR/lib/checks.sh"

# --- Independent reviewers ------------------------------------------------------------
# shellcheck source=reviewers.sh
. "$FACTORY_KIT_DIR/lib/reviewers.sh"
