#!/usr/bin/env bash
# weight: 120
# covers: tests/evals/** prompts/try-app.md tests/suites/lib/evals.sh
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/evals.sh
. "$(dirname "$0")/lib/evals.sh"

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
