#!/usr/bin/env bash
# weight: 120
# covers: src/run/tester.ts src/lib/tester.ts settings/tester.json tests/suites/lib/tester.sh
# shellcheck disable=SC2016,SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/tester.sh
. "$(dirname "$0")/lib/tester.sh"

echo "== a tester that goes wrong never blocks"
tw; says tester-raw-1 "All fine."; go good
check "an invalid reply: asked once more" 'accepted && [ "$(calls tester) $(tried) $(starts)" = "2 pass 1" ]'
tw; says tester-raw-1 "All fine."; says tester-raw-2 '{"criteria": []}'; go good
check "twice invalid: could not check" 'accepted && [ "$(calls tester) $(tried)" = "2 could_not_check" ] && [ "$(rjq ".tester[0].reason")" = "the tester gave no valid result" ]'
tw; go tester-error
check "a call that fails: could not check" 'accepted && [ "$(calls tester) $(tried)" = "1 could_not_check" ] && app_gone'
tw TESTER_TIMEOUT=2; FAKE_SLEEP=60 FAKE_SLEEP_ROLE=tester go good
check "over its time: could not check, and it is ended" 'accepted && [ "$(calls tester) $(tried)" = "1 could_not_check" ] && [ "$(rjq ".tester[0].reason")" = "the tester did not end within 2 s (TESTER_TIMEOUT)" ] && ! kill -0 "$(cat "$C/tester-1.pid")" 2>/dev/null && app_gone'
tw; says tester-do 'git -c user.name=t -c user.email=t@t commit -q --allow-empty -m "by the tester"'; go good
check "a commit of its own: undone, and its result does not count" 'accepted && [ "$(tried)" = could_not_check ] && ! git log --format=%s "origin/$(rjq .branch)" | grep -q "by the tester"'
tw; go tester-limit
check "the usage limit: handed back as such, after the app was stopped" '[ "$RC" -eq 7 ] || [ "$(rjq .reason_category)" = usage_limit ]; app_gone && [ "$(calls verifier)" = 0 ]'
tw MAX_COST_PER_RUN=0.4; go good
check "the budget counts it" '[ "$RC" -eq 6 ] && [ "$(rjq .reason_category)" = budget_exceeded ] && [ "$(calls tester) $(calls verifier)" = "1 0" ] && app_gone'

ends='kill -9 "$(tail -n 1 "$APP_PIDS" | cut -d" " -f1)"; sleep 1'
tw; says tester-do "[ \"\$n\" != 1 ] || { $ends; }"; go good
check "the app ended while it was used: started again and tried once more" 'accepted && [ "$(tried) $(calls tester) $(starts)" = "pass 2 2" ] && app_gone'
tw; says tester-do "$ends"; go good
check "it ended both times: no pass counts" 'accepted && [ "$(tried) $(calls tester) $(starts)" = "could_not_check 2 2" ] && grep -q "ended by itself.*exit code 137" <<<"$(rjq ".tester[0].reason")"'
tw MAX_ROUNDS=1; says tester-do "$ends"; says tester-result-1 "$FAIL1"; says tester-result-2 "$FAIL1"; go good
check "a failure seen both times counts, and says that the app ended" '[ "$RC" -eq 6 ] && [ "$(tried)" = fail ] && grep -q "The app ended by itself" <<<"$(handed)"'
tw; says tester-result-1 '{"criteria":[{"number":7,"result":"pass","saw":"x"}]}'; go good
check "a criterion that does not exist: asked once more" 'accepted && [ "$(calls tester) $(tried)" = "2 pass" ]'
tw; GH_TOKEN=gh-secret GITHUB_TOKEN=gh-secret go good
check "it gets no GitHub credentials" 'accepted && ! grep -q "gh-secret" "$C/tester-1.env" && grep -q "gh-secret" "$C/implementer-1.env"'

finish
