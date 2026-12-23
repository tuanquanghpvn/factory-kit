# shellcheck shell=bash
# shellcheck disable=SC2034,SC2154  # variables are shared with the scripts that source this file
# Settings: the config layers, the repository's shared file and the language presets.
# Sourced by lib/common.sh, never executed. Bash 3.2 compatible.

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
