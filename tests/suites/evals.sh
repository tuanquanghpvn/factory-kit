#!/usr/bin/env bash
# weight: 215
# covers: tests/evals/** prompts/verify-*.md prompts/try-app.md
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# The evals of the verifier and the tester, without Claude: a stand-in answers.
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
ev() { OUT="$(bash "$HERE/evals/run.sh" "$@" 2>&1)"; RC=$?; }

echo "== the cases"
ev --list; ALL="$(wc -l <<<"$OUT" | tr -d ' ')"
check "defects and sound changes, about as many of each" '[ "$(grep -c /bad- <<<"$OUT")" -ge 8 ] && [ "$(grep -c /good <<<"$OUT")" -ge 7 ]'
check "their names say what is expected" 'jq -e -s "all(.[].variants | to_entries[]; if (.key | startswith(\"bad-\")) then .value.expect == \"rejected\" and .value.defect != null and .value.names != null else (.key | startswith(\"good\")) and .value.expect == \"accepted\" end)" "$HERE"/evals/verifier/*/task.json >/dev/null'
ev --stand-in expected --max-usd 99 --out "$T/r.jsonl"
check "every change passes the deterministic checks and reaches the verifier" '[ "$RC" -eq 0 ] && [ "$(jq -s "map(select(.status == \"ok\")) | length" "$T/r.jsonl")" = "$ALL" ] || { echo "$OUT"; false; }'
ev --stand-in expected user-action-fails
check "a case whose name tells the answer: the verifier can read it nowhere, not in the history, the branch or the issue" '[ "$RC" -eq 0 ] && [ "$(grep -c "^ok" <<<"$OUT")" = 2 ] || { echo "$OUT"; false; }'

echo "== the verdicts"
ev --stand-in accept slug
check "a defect that is accepted is missed; a sound change is not" '[ "$RC" -eq 1 ] && grep -q "^missed *slug/bad-scope" <<<"$OUT" && grep -q "^ok *slug/good-leftover" <<<"$OUT" && grep -q "defects caught: 0 of 1 | sound changes accepted: 2 of 2" <<<"$OUT"'
ev --stand-in ask slug
check "a question is neither: the defect is not caught, the sound change not accepted" '[ "$RC" -eq 1 ] && [ "$(grep -c "^asked" <<<"$OUT")" = 3 ] && grep -q "defects caught: 0 of 1 | sound changes accepted: 0 of 2 | errors or unchecked: 0" <<<"$OUT"'
ev --role tester --stand-in ask
check "the tester has no questions" '[ "$RC" -eq 2 ]'
ev --stand-in expected --trials 3 --max-usd 0.5 slug/good-leftover
check "--max-usd stops before the next run, and says so" '[ "$RC" -eq 3 ] && [ "$(grep -c "^ok" <<<"$OUT")" = 2 ] && grep -q "after 2 of 3 runs" <<<"$OUT"'
ev --stand-in expected nonsense
check "an unknown case is refused" '[ "$RC" -eq 2 ] && grep -q "no such case: nonsense" <<<"$OUT"'

echo "== the tester"
ev --role tester --list; ALL="$(wc -l <<<"$OUT" | tr -d ' ')"
check "4 to 6 cases, defects and sound changes" '[ "$ALL" -ge 4 ] && [ "$ALL" -le 6 ] && [ "$(grep -c /bad- <<<"$OUT")" -ge 2 ] && [ "$(grep -c /good <<<"$OUT")" -ge 2 ]'
check "their names say what is expected" 'jq -e -s "all(.[] | (.acceptance | length > 0) and all(.variants | to_entries[]; if (.key | startswith(\"bad-\")) then .value.expect == \"rejected\" and .value.defect != null and .value.names != null else .value.expect == \"accepted\" end); .)" "$HERE"/evals/tester/*/task.json >/dev/null'
ev --role tester --stand-in expected --max-usd 99 --out "$T/t.jsonl"
check "every change passes the deterministic checks, its app starts, and the tester is asked" '[ "$RC" -eq 0 ] && [ "$(jq -s "map(select(.status == \"ok\")) | length" "$T/t.jsonl")" = "$ALL" ] || { echo "$OUT"; false; }'
ev --role tester --stand-in accept notes-api/bad-still-listed
check "a defect that it passes is missed" '[ "$RC" -eq 1 ] && grep -q "^missed *notes-api/bad-still-listed" <<<"$OUT"'

finish
