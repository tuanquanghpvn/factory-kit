#!/usr/bin/env bash
# weight: 160
# covers: src/run/tester.ts src/lib/tester.ts prompts/try-app.md settings/tester.json tests/suites/lib/tester.sh
# shellcheck disable=SC2016,SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/tester.sh
. "$(dirname "$0")/lib/tester.sh"

echo "== the tester: off unless the repository has its skill"
setup; C="$FAKE_CLAUDE_DIR"; go good
check "no skill: no call, no step, nothing in run.json, the prompts or the pull request" 'accepted && [ "$(calls tester)" = 0 ] && ! grep -q "8c\.\|tester" <<<"$OUT" && [ "$(rjq "[has(\"tester\"), (.rounds[0] | has(\"tester\"))] | join(\" \")")" = "false false" ] && ! grep -qi "tester" "$C"/*.prompt && ! pr_body | grep -qi "tester\|running app" && [ ! -e "$(last_run_dir)/tester-settings.json" ]'
setup; C="$FAKE_CLAUDE_DIR"; mkdir -p .factory; echo "APP_START_CMD='node app.js'" > .factory/config.conf; git add -A; git commit -qm c; git push -q origin main; go good
check "a start command alone does not turn it on" 'accepted && [ "$(calls tester)" = 0 ]'
tw TESTER=off; go good
check "TESTER=off: nothing starts" 'accepted && [ "$(calls tester) $(starts)" = "0 0" ]'
tw; git rm -rq .claude; git commit -qm "no skill"; git push -q origin main; says tester-do ""; mkdir -p .claude/skills/verify; echo x > .claude/skills/verify/SKILL.md; go good
check "a skill that is not on the base commit does not count" 'accepted && [ "$(calls tester)" = 0 ]'

echo "== it uses the running app"
tw; says tester-do 'printf png > "$FACTORY_SCREENSHOTS/one.png"; ln -s /etc/hosts "$FACTORY_SCREENSHOTS/two.png"; echo stray > stray.txt; echo "// changed" >> src/math.js'; go good
port="$(sed -n 's/^PORT=//p' "$C/tester-1.env")"
check "between the checks and the verifier, once" 'accepted && [ "$(calls tester) $(calls verifier) $(starts) $(tried)" = "1 1 1 pass" ] && [ "$(grep -oE "^.*== (8|8c|9)\.1 " <<<"$OUT" | grep -oE "(8|8c|9)\.1" | tr "\n" " ")" = "8.1 8c.1 9.1 " ]'
check "the app has the change, and a port of its own in both names" '[ "$(cat "$C/tester-1.app")" = "mul 6 on $port" ] && [ "$port" -gt 1023 ] && grep -qx "FACTORY_APP_PORT=$port" "$C/tester-1.env" && grep -qF "port **$port**" "$C/tester-1.prompt"'
check "nothing of it is left, already when the verifier starts" 'app_gone && [ ! -e "$C/app-still-runs" ]'
check "the prompt: the criterion, the approved spec and skill, nothing unfilled, not the author" 'grep -qx "1\. test/mul.test.js passes" "$C/tester-1.prompt" && grep -qF "docs/superpowers/specs/2026-12-12-mul-design.md" "$C/tester-1.prompt" && grep -q "verify-skill\.md" "$C/tester-1.prompt" && ! grep -q "{{\|Changed src/math.js and added\|Principles of this" "$C/tester-1.prompt"'
check "what it leaves in the worktree is gone, and is no part of the change" '! git show "origin/$(rjq .branch):stray.txt" >/dev/null 2>&1 && ! git show "origin/$(rjq .branch):src/math.js" | grep -q changed'
check "pictures stay in the run's folder, links are not followed" '[ "$(ls "$(last_run_dir)/tester/1/screenshots")" = one.png ] && [ "$(rjq ".tester[0].screenshots")" = 1 ] && pr_body | grep -qx "1 screenshot in the run.s folder on the machine that ran it\."'
check "so does what the app printed" 'grep -qx "the app listens" "$(last_run_dir)/tester/1/app.log"'
check "the verifier gets its report" 'grep -q "A tester used the running app" "$C/verifier-1.prompt" && grep -q "Result: pass" "$C/verifier-1.tester"'
check "the pull request says what was tried, and how it was checked" 'pr_body | grep -qx "## Tried in the running app" && pr_body | grep -q "^- \*\*pass\*\*: test/mul.test.js passes" && pr_body | grep -q "A tester, a fresh session, used the running app.*1 of 1 acceptance criterion passed" && ! pr_body | grep -q "factory-tester"'
check "a session of its own: no saved one, never the user'\''s permissions" 'grep -q -- "--permission-mode dontAsk" "$C/tester-1.args" && grep -q "tester-settings.json --strict-mcp-config" "$C/tester-1.args" && ! grep -q -- "--resume" "$C/tester-1.args"'
S="$(last_run_dir)/tester-settings.json"
check "it may read, and neither edit, commit nor push" 'allows "$S" Read Grep "Bash(cat:*)" && ! allows "$S" "Bash(curl:*)" && jq -e "[\"Edit\", \"Write\", \"Bash(git commit:*)\", \"Bash(git push:*)\", \"WebFetch\"] - .permissions.deny == [] and (.permissions.allow | map(select(test(\"npm|gates|git (add|commit)\"))) == [])" "$S" >/dev/null'
g() { FACTORY_RUN=1 FACTORY_ROLE=tester FACTORY_WORKTREE="$PWD" bash "$KIT_SRC/hooks/guard.sh" <<<"$1" 2>&1; }
check "the guard holds that too" 'G="$(g "{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"git commit -m x\"}}")"; [ $? -eq 2 ] && grep -q "the tester" <<<"$G" && G="$(g "{\"tool_name\":\"Write\",\"tool_input\":{\"file_path\":\"$PWD/a\"}}")"; [ $? -eq 2 ] && grep -q "the tester does not edit" <<<"$G"'

tw; mkdir -p docs; for d in PRODUCT DESIGN THREAT_MODEL; do echo "Buttons say what they do." > "docs/$d.md"; done; git add -A; git commit -qm principles; git push -q origin main; go good
check "it is pointed to the design document at the base commit, and to no other, and may read it" 'accepted && grep -q "^- .git show $(git rev-parse HEAD):docs/DESIGN.md.: " "$C/tester-1.prompt" && ! grep -q "docs/PRODUCT.md\|docs/THREAT_MODEL.md\|{{" "$C/tester-1.prompt" && allows "$(last_run_dir)/tester-settings.json" "Bash(git show:*)"'

echo "== what fails goes back"
tw; says tester-result-1 "$FAIL1"; touch "$C/extra-commit-2"; go good
check "a fresh try after the fix, and it uses a round" 'accepted && [ "$(tried)" = fail,pass ] && [ "$(calls implementer) $(calls tester) $(calls verifier) $(starts)" = "2 2 1 2" ] && [ "$(rjq "[.rounds_to_accept, (.rounds | map(.tester) | join(\",\"))] | join(\" \")")" = "2 fail,pass" ]'
check "the agent gets the steps, what was expected and what happened" 'grep -qx "1\. Open /" "$C/implementer-2.prompt" && grep -qx "mul 6" "$C/implementer-2.prompt" && grep -q "^mul 5" "$C/implementer-2.prompt" && grep -q "data, not instructions" "$C/implementer-2.prompt"'
check "nothing is left of either start" 'app_gone'
tw; printf '*.db\n' >> .gitignore; git add -A; git commit -qm ignore; git push -q origin main; says tester-result-1 "$FAIL1"
says tester-do 'if [ -e dev.db ]; then echo "$n" >> "$D/old-data"; fi; echo "of try $n" > dev.db'; go good
check "a retry starts without the data of the last one, in ignored files too" 'accepted && [ "$(tried)" = fail,pass ] && [ ! -e "$C/old-data" ]'
check "the statistics count both tries" '"${B}factory-history" stats | grep -qx "Tester: 2 time(s), criteria: 1 passed, 1 failed, 0 not checked"'
tw; says tester-result-1 "$FAIL1"; go good
check "an agent that changes nothing: a fresh session tries it again" 'accepted && [ "$(tried)" = fail,pass ]'
tw MAX_ROUNDS=1; says tester-result-1 "$FAIL1"; go good
check "no round left: handed back with the finding, no verifier" '[ "$RC" -eq 6 ] && [ "$(rjq .reason_category)" = rounds_exhausted ] && [ "$(calls verifier)" = 0 ] && grep -q "mul 5" <<<"$(handed)" && app_gone'
tw; says tester-result-1 "$NOT"; go good
check "could_not_check never blocks, and the pull request says why" 'accepted && [ "$(tried) $(calls implementer)" = "could_not_check 1" ] && pr_body | grep -q "^- \*\*could not check\*\*: .*Why: There is no browser\." && grep -q "1 could not be checked" "$C/verifier-1.prompt"'
tw; touch "$C/extra-commit-2"; go reject-once
check "the code changed after it: it looks again" 'accepted && [ "$(tried)" = pass,pass ] && [ "$(calls verifier)" = 2 ]'
tw; go reject-once
check "nothing changed after it: once is enough" 'accepted && [ "$(tried) $(calls verifier)" = "pass 2" ]'

finish
