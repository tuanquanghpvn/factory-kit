#!/usr/bin/env bash
# weight: 20
# covers: src/lib/** tests/unit/**
# The unit tests of the library (tests/unit/*.test.ts), in the words of the other suites.
set -uo pipefail
cd "$(dirname "$0")/../unit" || exit 1

LOG="$(mktemp)"; trap 'rm -f "$LOG"' EXIT
node --disable-warning=ExperimentalWarning --test --test-reporter=tap ./*.test.ts > "$LOG" 2>&1; RC=$?
sed -n -e 's/^ *ok [0-9]* - /  ok    /p' -e 's/^ *not ok [0-9]* - /  FAIL  /p' "$LOG"
PASS="$(sed -n 's/^# pass //p' "$LOG")"; FAIL="$(sed -n 's/^# fail //p' "$LOG")"
# Without these numbers, or when it failed although no test did, it did not finish.
[ "$RC" -eq 0 ] || { cat "$LOG"; [ "${FAIL:-0}" -gt 0 ] || exit 1; }
printf '\n%d passed, %d failed\n' "${PASS:-0}" "${FAIL:-1}"
[ "$RC" -eq 0 ]
