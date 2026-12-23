#!/usr/bin/env bash
# prove-test.sh BASE TEST_CMD TEST_FILE... - a test that passes without the fix proves nothing.
#
# In the current (clean) worktree: put every non-test file the branch changed
# back to BASE, run only the given test files, and require them to FAIL. Then
# restore HEAD exactly. Run it from the worktree root.
#
# Last line:  PROVE_TEST: status=PROVEN|NOT_PROVEN|TIMEOUT|SKIPPED|ERROR tests=N reverted=M
#   PROVEN      tests fail without the implementation (good)
#   NOT_PROVEN  tests still pass without it (they do not test the change)
#   TIMEOUT     they did not end within CHECK_TIMEOUT: they hang, which is not a failed assertion
#   ERROR       the test command could not run (exit 126 or 127), or the tree is not clean
#   SKIPPED     the branch changed no non-test file (test-only work)

set -uo pipefail

KIT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=../lib/common.sh
. "$KIT/lib/common.sh"
load_config
PATH="$KIT/bin:$PATH"   # the kit's own helpers (factory-test-files) for TEST_FILES_CMD

[ $# -ge 3 ] || { echo "usage: prove-test.sh BASE TEST_CMD TEST_FILE..." >&2; exit 2; }
BASE="$1"; CMD="$2"; shift 2
TESTS=$#

line() { printf 'PROVE_TEST: status=%s tests=%d reverted=%d\n' "$1" "$TESTS" "${REVERTED:-0}"; }
REVERTED=0

if [ -n "$(git status --porcelain)" ]; then
  echo "working tree is not clean"; line ERROR; exit 2
fi
HEAD_SHA="$(git rev-parse HEAD)"

restore() {
  git reset -q --hard "$HEAD_SHA"
  git clean -q -fd >/dev/null 2>&1 || true   # -x not given: node_modules survives
}
trap restore EXIT

# name-status lines: "M<TAB>path", "A<TAB>path", "D<TAB>path", "R100<TAB>old<TAB>new"
while IFS="$(printf '\t')" read -r st a b; do
  [ -n "$st" ] || continue
  case "$st" in
    R*) is_test_file "$b" && continue
        rm -f -- "$b"; git checkout -q "$BASE" -- "$a"; REVERTED=$((REVERTED + 1)) ;;
    A)  is_test_file "$a" && continue
        rm -f -- "$a"; REVERTED=$((REVERTED + 1)) ;;
    M|D|T)
        is_test_file "$a" && continue
        git checkout -q "$BASE" -- "$a"; REVERTED=$((REVERTED + 1)) ;;
  esac
done < <(git diff --name-status -M "$BASE" "$HEAD_SHA")

if [ "$REVERTED" -eq 0 ]; then
  echo "no non-test files changed; nothing to revert"; line SKIPPED; exit 0
fi

echo "reverted $REVERTED non-test file(s) to $BASE; running: $CMD $*"
set -f
# shellcheck disable=SC2086
check_limited env CI=1 $CMD "$@"
rc=$?
set +f

case "$rc" in
  124) echo "tests did not end without the implementation: stopped after $CHECK_TIMEOUT s (CHECK_TIMEOUT)"; line TIMEOUT; exit 1 ;;
  126|127) echo "the test command could not run (exit $rc): $CMD"; line ERROR; exit 2 ;;
esac

if [ "$rc" -ne 0 ]; then
  echo "tests fail without the implementation (exit $rc)"; line PROVEN; exit 0
fi
echo "tests pass even with the implementation removed"; line NOT_PROVEN; exit 1
