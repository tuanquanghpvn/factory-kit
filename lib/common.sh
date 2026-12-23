# shellcheck shell=bash
# shellcheck disable=SC2034  # variables here are used by the scripts that source this file
# Shared by every script: constants, where things are, processes and locks. It also loads the
# other files of lib/, one per subject. Sourced, never executed.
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

word_in_list() { # $1 word, $2 space-separated list
  case " $2 " in *" $1 "*) return 0 ;; esac
  return 1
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

# --- The rest, by subject ---------------------------------------------------------------
# shellcheck source=config.sh
. "$FACTORY_KIT_DIR/lib/config.sh"
# shellcheck source=superpowers.sh
. "$FACTORY_KIT_DIR/lib/superpowers.sh"
# shellcheck source=text.sh
. "$FACTORY_KIT_DIR/lib/text.sh"
# shellcheck source=issues.sh
. "$FACTORY_KIT_DIR/lib/issues.sh"
# shellcheck source=tools.sh
. "$FACTORY_KIT_DIR/lib/tools.sh"
# shellcheck source=github.sh
. "$FACTORY_KIT_DIR/lib/github.sh"
# shellcheck source=news.sh
. "$FACTORY_KIT_DIR/lib/news.sh"
# shellcheck source=queue.sh
. "$FACTORY_KIT_DIR/lib/queue.sh"
# shellcheck source=loop.sh
. "$FACTORY_KIT_DIR/lib/loop.sh"
# shellcheck source=parked.sh
. "$FACTORY_KIT_DIR/lib/parked.sh"
# shellcheck source=mcp.sh
. "$FACTORY_KIT_DIR/lib/mcp.sh"
# shellcheck source=checks.sh
. "$FACTORY_KIT_DIR/lib/checks.sh"
# shellcheck source=reviewers.sh
. "$FACTORY_KIT_DIR/lib/reviewers.sh"
