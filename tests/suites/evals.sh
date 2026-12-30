#!/usr/bin/env bash
# weight: 210
# covers: tests/evals/** prompts/verify-*.md prompts/triage.md tests/suites/lib/evals.sh
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/evals.sh
. "$(dirname "$0")/lib/evals.sh"

echo "== the cases"
ev --list; ALL="$(wc -l <<<"$OUT" | tr -d ' ')"
check "defects and sound changes, about as many of each" '[ "$(grep -c /bad- <<<"$OUT")" -ge 8 ] && [ "$(grep -c /good <<<"$OUT")" -ge 7 ]'
check "their names say what is expected" 'jq -e -s "all(.[].variants | to_entries[]; if (.key | startswith(\"bad-\")) then .value.expect == \"rejected\" and .value.defect != null and .value.names != null else (.key | startswith(\"good\")) and .value.expect == \"accepted\" end)" "$HERE"/evals/verifier/*/task.json >/dev/null'
ev --stand-in expected --max-usd 99 --out "$T/r.jsonl"
check "every change passes the deterministic checks and reaches the verifier" '[ "$RC" -eq 0 ] && [ "$(jq -s "map(select(.status == \"ok\")) | length" "$T/r.jsonl")" = "$ALL" ] || { echo "$OUT"; false; }'
ev --stand-in expected user-action-fails
check "a case whose name tells the answer: the verifier can read it nowhere, not in the history, the branch or the issue" '[ "$RC" -eq 0 ] && [ "$(grep -c "^ok" <<<"$OUT")" = 2 ] || { echo "$OUT"; false; }'

echo "== triage"
ev --role triage --list
check "6 cases, as many that start as that wait" '[ "$(grep -c /bad- <<<"$OUT")" = 3 ] && [ "$(grep -c /good <<<"$OUT")" = 3 ]'
check "their names say what is expected" 'jq -e -s "all(.[] | .finding.key != null and all(.variants | to_entries[]; if (.key | startswith(\"bad-\")) then .value.expect == \"rejected\" and .value.defect != null and .value.names != null else (.key | startswith(\"good\")) and .value.expect == \"accepted\" and .value.files != null end); .)" "$HERE"/evals/triage/*/task.json >/dev/null'
ev --role triage --stand-in expected --max-usd 99 --out "$T/f.jsonl"
check "the command of each finds something, triage is asked, and nothing but its answer makes a clear one wait" '[ "$RC" -eq 0 ] && [ "$(jq -s "map(select(.status == \"ok\")) | length" "$T/f.jsonl")" = 6 ] || { echo "$OUT"; false; }'
ev --role triage --stand-in accept unused-function
check "a finding that starts and should wait is missed" '[ "$RC" -eq 1 ] && grep -q "^missed *unused-function/bad-public" <<<"$OUT" && grep -q "had to wait and did: 0 of 1 | clear findings that started: 1 of 1" <<<"$OUT"'
ev --role triage --stand-in ask
check "it has no question about a spec" '[ "$RC" -eq 2 ]'

finish
