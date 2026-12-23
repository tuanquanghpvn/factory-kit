#!/usr/bin/env bash
# gates.sh [fast|full] - deterministic verdict for a repository: Node scripts from
# package.json, or the commands of its language (GATE_CMD_*, set by the language preset).
#
#   fast  types + lint            (seconds; run on every edit)
#   full  + test, + build if any  (the level required before a PR)
#
# Run it from the repository (or worktree) root. It ends with one line that the
# runner and the agents quote verbatim and may never paraphrase:
#
#   FACTORY_GATES: level=full status=GREEN passed=3 failed=0 failing=none skipped=build misconfigured=none
#
# A required gate that cannot run is MISCONFIGURED (exit 2), never GREEN: an
# absent test command must not read as a passing test suite.
# Idea and verdict format from github.com/addyosmani/factory.

set -uo pipefail

LEVEL="${1:-full}"
case "$LEVEL" in fast|full) ;; *) echo "usage: gates.sh [fast|full]" >&2; exit 2 ;; esac

# In an agent's session: without the environment of its read-only tools (factory-tools set-env).
# A test that depends on, say, AWS_PROFILE would fail there and pass in the runner's gates.
for key in ${FACTORY_TOOLS_ENV:-}; do
  case "$key" in [!A-Za-z_]*|*[!A-Za-z0-9_]*) continue ;; esac
  outer="FACTORY_OUTER_$key"
  if [ -n "${!outer+x}" ]; then export "$key=${!outer}"; else unset "$key"; fi
done

KIT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=../lib/common.sh
. "$KIT/lib/common.sh"
load_config

export CI=1   # no watch mode, no interactive prompts

PM="npm"
if   [ -f pnpm-lock.yaml ]; then PM="pnpm"
elif [ -f yarn.lock ];      then PM="yarn"
elif [ -f bun.lockb ] || [ -f bun.lock ]; then PM="bun"
fi
RUN="$PM run"; [ "$PM" = npm ] && RUN="npm run --silent"

pkg_has() {
  [ -f package.json ] && node -e "process.exit(require('./package.json').scripts?.['$1'] ? 0 : 1)" 2>/dev/null
}

PASSED=0; FAILED=0; FAILING=""; SKIPPED=""; MISCONF=""

required() {
  local list="$REQUIRED_FAST"
  [ "$LEVEL" = full ] && list="$REQUIRED_FULL"
  word_in_list "$1" "$list"
}

run_gate() { # name, command string
  local rc=0
  printf '\n=== gate: %s  (%s) ===\n' "$1" "$2"
  check_limited bash -c "$2" || rc=$?
  if [ "$rc" -eq 0 ]; then
    printf 'PASS  %s\n' "$1"; PASSED=$((PASSED + 1))
  else
    [ "$rc" -ne 124 ] || printf '%s did not end: stopped after %s s (CHECK_TIMEOUT)\n' "$1" "$CHECK_TIMEOUT"
    printf 'FAIL  %s\n' "$1"; FAILED=$((FAILED + 1)); FAILING="${FAILING}${FAILING:+,}$1"
  fi
}

skip_gate() { # name, reason
  printf '\n=== gate: %s ===\nSKIP  %s: %s\n' "$1" "$1" "$2"
  SKIPPED="${SKIPPED}${SKIPPED:+,}$1"
  if required "$1"; then MISCONF="${MISCONF}${MISCONF:+,}$1"; fi
}

gate() { # name, override, script-name, fallback-command (may be empty), skip reason
  if [ -n "$2" ]; then run_gate "$1" "$2"
  elif pkg_has "$3"; then run_gate "$1" "$RUN $3"
  elif [ -n "$4" ]; then run_gate "$1" "$4"
  else skip_gate "$1" "$5"; fi
}

printf 'factory gates | level=%s pm=%s\n' "$LEVEL" "$PM"

TSC=""
[ -f tsconfig.json ] && [ -x node_modules/.bin/tsc ] && TSC="node_modules/.bin/tsc --noEmit"

gate types "$GATE_CMD_TYPES" typecheck "$TSC" "no typecheck script, no tsconfig.json + local tsc"
gate lint  "$GATE_CMD_LINT"  lint      ""     "no lint script"

if [ "$LEVEL" = full ]; then
  gate test  "$GATE_CMD_TEST"  test  "" "no test script"
  gate build "$GATE_CMD_BUILD" build "" "no build script"
fi

STATUS=GREEN; CODE=0
if [ -n "$MISCONF" ]; then STATUS=MISCONFIGURED; CODE=2
elif [ "$FAILED" -gt 0 ]; then STATUS=RED; CODE=1; fi

printf '\n---------------------------------------------\n'
printf 'FACTORY_GATES: level=%s status=%s passed=%d failed=%d failing=%s skipped=%s misconfigured=%s\n' \
  "$LEVEL" "$STATUS" "$PASSED" "$FAILED" "${FAILING:-none}" "${SKIPPED:-none}" "${MISCONF:-none}"
exit "$CODE"
