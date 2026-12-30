#!/usr/bin/env bash
# weight: 80
# covers: src/commands/run.ts src/commands/feature.ts src/lib/feature-body.ts src/commands/gates.ts src/commands/prove-test.ts src/commands/test-files.ts src/run/build.ts src/run/checks.ts src/run/run.ts src/lib/checks.ts src/lib/proc.ts src/lib/superpowers.ts src/limited.cjs scripts/** prompts/feature-implement.md prompts/partials/build-steps.md prompts/partials/hard-rules.md settings/implementer.json bin/factory-run bin/factory-feature bin/factory-gates bin/factory-test-files
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

echo "== happy path"
BASELINE=full setup
check "factory-feature created and queued #1" '[ "$ISSUE_N" = 1 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && [ "$(kind_of 1)" = "factory:feature" ]'
check "handoff says kind: feature" 'jq -r ".[0].body" "$FAKE_GH_DIR/issues.json" | grep -qx "kind: feature"'
run good
check "exit 0" '[ "$RC" -eq 0 ]'
check "issue -> awaiting-review" '[ "$(labels_of 1)" = "factory:awaiting-review" ]'
check "draft PR against main from factory/feat-1" 'grep -qx draft "$FAKE_GH_DIR/prs/meta.txt" && grep -qx "factory/feat-1" "$FAKE_GH_DIR/prs/meta.txt" && grep -qx main "$FAKE_GH_DIR/prs/meta.txt"'
check "PR body quotes GREEN gates and PROVEN test" 'grep -q "FACTORY_GATES: level=full status=GREEN" "$FAKE_GH_DIR/prs/body.md" && grep -q "PROVE_TEST: status=PROVEN" "$FAKE_GH_DIR/prs/body.md"'
check "PR title: the verifier's title, with the feat: prefix" '[ "$(sed -n 1p "$FAKE_GH_DIR/prs/meta.txt")" = "feat: Multiply two numbers with mul()" ]'
check "PR body opens with the verifier's summary, its last draft" 'P="$FAKE_GH_DIR/prs/body.md"; grep -Fxq "<!-- factory-summary:begin -->" "$P" && grep -Fxq "<!-- factory-summary:end -->" "$P" && grep -qx "## What & why" "$P" && grep -q "so callers can multiply without a loop" "$P" && ! grep -qx "draft" "$P"'
check "PR body: changes, what to check, how it was checked, in that order" 'P="$FAKE_GH_DIR/prs/body.md"; [ "$(grep -n -e "^## Changes" -e "^## What to check" -e "^## How it was checked" "$P" | cut -d: -f2 | paste -sd "|" -)" = "## Changes|## What to check|## How it was checked" ] && grep -Fq -- "- \`test/mul.test.js\`: positive, zero and negative factors" "$P" && grep -Fq -- "- \`src/math.js:2\` no overflow handling" "$P" && grep -q "^- Gates, run by the runner (not the agent): .FACTORY_GATES: level=full status=GREEN" "$P"'
check "the summary block is not repeated in the verifier report; the report is folded" 'P="$FAKE_GH_DIR/prs/body.md"; ! grep -q "FACTORY_SUMMARY" "$P" && grep -q "<summary>The verifier.s report</summary>" "$P" && grep -q "\[minor\] src/math.js:2 fine" "$P"'
check "no Out of scope section when the spec has no non-goals" '! grep -qx "## Out of scope" "$FAKE_GH_DIR/prs/body.md"'
check "PR body closes the issue" 'grep -qx "Closes #1" "$FAKE_GH_DIR/prs/body.md"'
check "branch pushed with spec, plan and test" 'git fetch -q origin && git cat-file -e origin/factory/feat-1:docs/superpowers/plans/2026-12-12-mul.md && git cat-file -e origin/factory/feat-1:test/mul.test.js'
check "spec in PR equals approved spec" 'diff <(git show origin/factory/feat-1:docs/superpowers/specs/2026-12-12-mul-design.md) docs/superpowers/specs/2026-12-12-mul-design.md >/dev/null'
check "verifier ran in a separate fresh session" '[ "$(cat "$FAKE_CLAUDE_DIR/verifier.count")" = 1 ] && ! grep -q -- "--resume" "$FAKE_CLAUDE_DIR/verifier-1.args"'
check "verifier was not shown the implementer summary" '! grep -q "Changed src/math.js" "$FAKE_CLAUDE_DIR/verifier-1.prompt"'
check "unattended permission mode" 'grep -q -- "--permission-mode dontAsk" "$FAKE_CLAUDE_DIR/implementer-1.args"'
check "worktree removed after success" '[ ! -e $WTD/feat-1 ]'
check "nothing written inside .git" '[ ! -e .git/factory ] && ! grep -v "^#" .git/info/exclude 2>/dev/null | grep -q .'
check "repository clean after the run" '[ -z "$(git status --porcelain)" ]'

echo "== a green baseline is checked once for a commit; a push runs the hooks of the repository unless PUSH_HOOKS=false"
check "the first run checked the baseline" 'grep -q "baseline: FACTORY_GATES: level=full status=GREEN" <<<"$OUT"'
printf '#!/bin/sh\necho ran >> "%s/hooks.log"\n' "$W" > .git/hooks/pre-push; chmod +x .git/hooks/pre-push
N="$(new_feature "Second")"; run good "$N"
check "the second run, from the same commit, did not check it again" '[ "$RC" -eq 0 ] && grep -q "baseline: green in run .* not checked again" <<<"$OUT" && [ ! -e "$(last_run_dir)/baseline.log" ]'
check "its pushes ran the pre-push hook" '[ -s "$W/hooks.log" ]'
echo 'PUSH_HOOKS=false' >> "$ST/config.conf"; printf '#!/bin/sh\nexit 1\n' > .git/hooks/pre-push
echo note > NOTES.md; git add NOTES.md; git commit -q --no-verify -m "notes"; git push -q --no-verify origin main
N="$(new_feature "Third")"; run good "$N"
check "another commit is checked again" '[ "$RC" -eq 0 ] && grep -q "baseline: FACTORY_GATES: level=full status=GREEN" <<<"$OUT"'
check "PUSH_HOOKS=false: the push goes past a hook that fails" 'remote_has "factory/feat-$N" && [ "$(labels_of "$N")" = "factory:awaiting-review" ]'

echo "== superpowers helper scripts are allowed for the implementer only"
setup; run good
RD="$(ls -d $ST/runs/* | tail -n 1)"
check "sdd-workspace allowed by absolute path" 'jq -e --arg r "Bash(bash $SP/subagent-driven-development/scripts/sdd-workspace:*)" ".permissions.allow | index(\$r)" "$RD/implementer-settings.json" >/dev/null'
check "executing-plans task-done allowed" 'jq -e --arg r "Bash(bash $SP/executing-plans/scripts/task-done:*)" ".permissions.allow | index(\$r)" "$RD/implementer-settings.json" >/dev/null'
check "workspace cleanup allowed inside this worktree only" 'jq -e --arg r "Bash(rm -rf $WTD/feat-1/.superpowers/sdd/:*)" ".permissions.allow | index(\$r)" "$RD/implementer-settings.json" >/dev/null'
check "git branch --show-current allowed (branch guard)" 'jq -e ".permissions.allow | index(\"Bash(git branch --show-current)\")" "$RD/implementer-settings.json" >/dev/null'
check "the factory plugin is off in every agent session" 'for r in implementer verifier; do jq -e ".enabledPlugins[\"factory@factory-kit\"] == false and .enabledPlugins[\"factory@inline\"] == false" "$RD/$r-settings.json" >/dev/null || exit 1; done && grep -q -- "--settings $RD/implementer-settings.json" "$FAKE_CLAUDE_DIR/implementer-1.args" && grep -q -- "--settings $RD/verifier-settings.json" "$FAKE_CLAUDE_DIR/verifier-1.args"'
check "no deny rule that would block the cleanup" '! jq -e ".permissions.deny | map(select(startswith(\"Bash(rm\"))) | length > 0" "$RD/implementer-settings.json" >/dev/null'
check "verifier gets none of them" '! grep -q "sdd-workspace\|superpowers/sdd" "$RD/verifier-settings.json"'
# 6 scripts; on macOS the temp folder is a symlink, so each is allowed by both paths.
SP_N=6; [ "$(cd "$SP" && pwd -P)" = "$SP" ] || SP_N=12
check "count logged" 'grep -q "superpowers helper scripts allowed: $SP_N" "$RD/run.log"'
check "rendered settings are valid JSON" 'jq empty "$RD/implementer-settings.json" "$RD/verifier-settings.json"'

echo "== kit and Claude profile reached through a folder with a space in its path"
setup; link_kit
ln -s "$CLAUDE_CONFIG_DIR" "$W/Application Support/claude"; export CLAUDE_CONFIG_DIR="$W/Application Support/claude"
run good
RD="$(last_run_dir)"
check "exit 0" '[ "$RC" -eq 0 ]'
# Claude Code compares a command with a rule as text: bare and quoted are two rules.
check "the implementer may run the gates by the kit's real path, bare or quoted" 'allows "$RD/implementer-settings.json" "Bash(bash $KIT_GATES:*)" "Bash(bash \"$KIT_GATES\":*)"'
check "so may the verifier" 'allows "$RD/verifier-settings.json" "Bash(bash $KIT_GATES:*)" "Bash(bash \"$KIT_GATES\":*)"'
check "a person approved it: the prompt says so, and nothing speaks of triage" 'P="$FAKE_CLAUDE_DIR/implementer-1.prompt"; grep -q "by executing its approved plan" "$P" && grep -q "Spec, approved by the human, binding" "$P" && grep -q "Plan, approved by the human: " "$P" && grep -q "The human already chose" "$P" && ! grep -q "{{\|by triage" "$P" && ! pr_body | grep -q "{{\|by triage"'
check "the implementer's prompt quotes that path" 'grep -Fq "bash \"$KIT_GATES\" full" "$FAKE_CLAUDE_DIR/implementer-1.prompt"'
check "so does the verifier's" 'grep -Fq "bash \"$KIT_GATES\" full" "$FAKE_CLAUDE_DIR/verifier-1.prompt"'
check "no prompt of the kit shows the gates command without quotes" '[ -z "$(grep -rnF "bash {{GATES}}" "$KIT_SRC/prompts")" ]'
SP_TASK_DONE="$CLAUDE_CONFIG_DIR/plugins/cache/mk/superpowers/9.9.9/skills/executing-plans/scripts/task-done"
check "superpowers scripts are allowed bare or quoted, with or without bash" 'allows "$RD/implementer-settings.json" "Bash(bash $SP_TASK_DONE:*)" "Bash($SP_TASK_DONE:*)" "Bash(bash \"$SP_TASK_DONE\":*)" "Bash(\"$SP_TASK_DONE\":*)"'

echo "== superpowers not installed -> run continues with a clear warning"
setup; rm -rf "$CLAUDE_CONFIG_DIR/plugins"; run good
check "warning logged" 'grep -q "no superpowers helper scripts found" <<<"$OUT"'

echo "== superpowers: the copy Claude Code loads, and only its scripts"
setup
CC="$CLAUDE_CONFIG_DIR/plugins/cache"
mk_sp() { # DIR VERSION : a superpowers copy with its helper scripts and checklist
  mkdir -p "$1/skills/subagent-driven-development/scripts" "$1/skills/executing-plans/scripts" \
           "$1/skills/requesting-code-review" "$1/.claude-plugin"
  echo '#!/bin/sh' > "$1/skills/subagent-driven-development/scripts/sdd-workspace"
  echo '#!/bin/sh' > "$1/skills/executing-plans/scripts/task-done"
  echo "# checklist $2" > "$1/skills/requesting-code-review/code-reviewer.md"
  printf '{"name":"superpowers","version":"%s"}\n' "$2" > "$1/.claude-plugin/plugin.json"
}
mk_sp "$CC/claude-plugins-official/superpowers/10.0.0" 10.0.0      # the installed copy
mk_sp "$CC/claude-plugins-official/superpowers/9.9.8" 9.9.8        # an old copy kept in the cache
mk_sp "$CC/superpowers-marketplace/superpowers/11.0.0" 11.0.0      # another marketplace
mkdir -p "$CLAUDE_CONFIG_DIR/plugins/marketplaces/x/plugins/other/skills/executing-plans/scripts"
echo '#!/bin/sh' > "$CLAUDE_CONFIG_DIR/plugins/marketplaces/x/plugins/other/skills/executing-plans/scripts/evil"
cat > "$CLAUDE_CONFIG_DIR/plugins/installed_plugins.json" <<JSON
{"version":2,"plugins":{
  "superpowers@superpowers-marketplace":[{"scope":"user","installPath":"$CC/superpowers-marketplace/superpowers/11.0.0","version":"11.0.0"}],
  "superpowers@claude-plugins-official":[{"scope":"user","installPath":"$CC/claude-plugins-official/superpowers/10.0.0","version":"10.0.0"}],
  "superpowers@elsewhere":[{"scope":"project","projectPath":"/some/other/repo","installPath":"$CC/superpowers-marketplace/superpowers/11.0.0","version":"11.0.0"}]}}
JSON
SPI="$CC/claude-plugins-official/superpowers/10.0.0/skills"
run good
RD="$(last_run_dir)"
check "the dependency's install record wins over the other marketplace and the old cache" 'jq -e --arg r "Bash(bash $SPI/executing-plans/scripts/task-done:*)" ".permissions.allow | index(\$r)" "$RD/implementer-settings.json" >/dev/null'
check "no script of another copy or another plugin is allowed" '! grep -q "superpowers/9.9.9\|superpowers/9.9.8\|superpowers/11.0.0\|/evil" "$RD/implementer-settings.json"'
check "run.json records the superpowers version and copy" 'jq -e --arg s "$SPI" ".superpowers == {version: \"10.0.0\", id: \"superpowers@claude-plugins-official\", skills: \$s}" "$RD/run.json" >/dev/null'
check "the log names it, and warns about two marketplaces" 'grep -q "superpowers: 10.0.0 (superpowers@claude-plugins-official)" "$RD/run.log" && grep -q "installed from several marketplaces" "$RD/run.log"'
check "the verifier's checklist comes from that copy" 'grep -q "checklist 10.0.0" "$FAKE_CLAUDE_DIR/verifier-1.checklist"'
"${B}factory-status" --paths > "$W/sp.json"
check "status --paths: version, copy, the dependency and every install" 'jq -e ".superpowers.found and .superpowers.version == \"10.0.0\" and .superpowers.dependency == \"superpowers@claude-plugins-official\" and (.superpowers.installed | length) == 3" "$W/sp.json" >/dev/null'
"${B}factory-status" > "$W/st.txt" 2>&1
check "status shows the superpowers version" 'head -n 1 "$W/st.txt" | grep -q "superpowers 10.0.0"'
"${B}factory-history" stats > "$W/hs.txt" 2>&1
check "history stats count runs by superpowers version" 'grep -A3 "Superpowers versions used" "$W/hs.txt" | grep -q "10.0.0"'
jq '.plugins["superpowers@claude-plugins-official"][0] += {scope: "project", projectPath: "/some/other/repo"}' \
  "$CLAUDE_CONFIG_DIR/plugins/installed_plugins.json" > "$W/ip.json" && mv "$W/ip.json" "$CLAUDE_CONFIG_DIR/plugins/installed_plugins.json"
check "a project-scope install of another repository is not used" '[ "$("${B}factory-status" --paths | jq -r .superpowers.version)" = "11.0.0" ]'
rm "$CLAUDE_CONFIG_DIR/plugins/installed_plugins.json"
check "without an install record: the highest version as a number (10.0.0 over 9.9.9)" '[ "$("${B}factory-status" --paths | jq -r .superpowers.version)" = "11.0.0" ] && rm -rf "$CC/superpowers-marketplace" && [ "$("${B}factory-status" --paths | jq -r .superpowers.version)" = "10.0.0" ]'
rm -rf "$CLAUDE_CONFIG_DIR/plugins"
"${B}factory-status" > "$W/st.txt" 2>&1
check "not installed: status says so and how to install it" 'head -n 1 "$W/st.txt" | grep -q "superpowers NOT FOUND (claude plugin install superpowers@claude-plugins-official)" && [ "$("${B}factory-status" --paths | jq -r .superpowers.found)" = false ]'
run good
check "not installed: the run warns that the factory depends on it" 'grep -q "superpowers not found" <<<"$OUT" && jq -e ".superpowers == null" "$(last_run_dir)/run.json" >/dev/null'

echo "== modified existing test -> fed back, fixed in round 2"
setup; run modify-test
check "exit 0 after 2 rounds" '[ "$RC" -eq 0 ] && [ "$(cat "$FAKE_CLAUDE_DIR/implementer.count")" = 2 ]'
check "round 2 prompt names the test file" 'grep -q "test/add.test.js" "$FAKE_CLAUDE_DIR/implementer-2.prompt"'
check "round 2 resumed the same session" 'grep -q -- "--resume sess-fake" "$FAKE_CLAUDE_DIR/implementer-2.args"'

echo "== existing tests the approved issue allows to change"
setup
check "--test-change refuses a file that is not on the base branch" '! "${B}factory-feature" --spec docs/superpowers/specs/2026-12-12-mul-design.md --plan docs/superpowers/plans/2026-12-12-mul.md --title t --done-when d --test-change "test/nope.test.js: x" --dry-run >/dev/null 2>"$W/e" && grep -q "not a file on" "$W/e"'
check "--test-change refuses a non-test path, and an empty reason" '! "${B}factory-feature" --spec docs/superpowers/specs/2026-12-12-mul-design.md --plan docs/superpowers/plans/2026-12-12-mul.md --title t --done-when d --test-change "src/math.js: x" --dry-run >/dev/null 2>&1 && ! "${B}factory-feature" --spec docs/superpowers/specs/2026-12-12-mul-design.md --plan docs/superpowers/plans/2026-12-12-mul.md --title t --done-when d --test-change "test/add.test.js:" --dry-run >/dev/null 2>&1'
tc_issue --test-change "test/add.test.js: the old add cases move to a new file"
body_of "$TC_N" > "$W/tc-body.md"
check "the issue lists the test with its reason, between markers, under its own heading" 'grep -q "^## Tests that may change" "$W/tc-body.md" && grep -Fxq "<!-- factory-tests:begin -->" "$W/tc-body.md" && grep -Fxq -- "- \`test/add.test.js\`: the old add cases move to a new file" "$W/tc-body.md"'
check "the list is part of the approved hash" 'H="$("$HERE/unit/ask" content-hash feature "$W/tc-body.md")" && [ "$H" = "$(sed -n "s/^content_sha256: //p" "$W/tc-body.md")" ] && sed "s/move to a new file/are deleted/" "$W/tc-body.md" > "$W/tc-body2.md" && H2="$("$HERE/unit/ask" content-hash feature "$W/tc-body2.md")" && [ "$H2" != "$H" ]'
run modify-test "$TC_N"
RD="$(last_run_dir)"
check "an approved test may change: accepted in round 1" '[ "$RC" -eq 0 ] && [ "$(cat "$FAKE_CLAUDE_DIR/implementer.count")" = 1 ]'
check "the implementer is told which tests and why" 'grep -q "except these" "$FAKE_CLAUDE_DIR/implementer-1.prompt" && grep -q "test/add.test.js\`: the old add cases move to a new file" "$FAKE_CLAUDE_DIR/implementer-1.prompt"'
check "the verifier is told to hold each change to its reason" 'grep -q "Existing tests the human allowed to change" "$FAKE_CLAUDE_DIR/verifier-1.prompt"'
check "the PR lists the approved change" 'jq -r ".[-1].body" "$FAKE_GH_DIR/prs.json" | grep -q "## Existing tests changed (approved in #$TC_N)" && jq -r ".[-1].body" "$FAKE_GH_DIR/prs.json" | grep -Fq "| \`test/add.test.js\` | modified | the old add cases move to a new file |"'
check "run.json records the list and the change" 'jq -e ".tests_may_change == [{path: \"test/add.test.js\", reason: \"the old add cases move to a new file\"}] and .tests_changed[0].change == \"modified\"" "$RD/run.json" >/dev/null'
setup; tc_issue --test-change "test/add.test.js: add is removed with its tests"
run delete-test "$TC_N"
check "an approved test may be deleted" '[ "$RC" -eq 0 ] && [ "$(cat "$FAKE_CLAUDE_DIR/implementer.count")" = 1 ] && jq -e ".tests_changed[0].change == \"deleted\"" "$(last_run_dir)/run.json" >/dev/null'
setup; tc_issue --test-change "test/add.test.js: x"
jq --argjson n "$TC_N" 'map(if .number == $n then .body |= gsub("`test/add.test.js`: x"; "`test/add.test.js`: anything") else . end)' "$FAKE_GH_DIR/issues.json" > "$W/i" && mv "$W/i" "$FAKE_GH_DIR/issues.json"
run good "$TC_N"
check "editing the list after approval is refused (hash mismatch)" '[ "$RC" -eq 6 ] && grep -q "hash mismatch" "$FAKE_GH_DIR/comments/$TC_N.md"'
setup
run delete-test
check "without the list, deleting an existing test is fed back" '[ "$(cat "$FAKE_CLAUDE_DIR/implementer.count")" -ge 2 ] && grep -q "test/add.test.js" "$FAKE_CLAUDE_DIR/implementer-2.prompt" && ! grep -q "except these" "$FAKE_CLAUDE_DIR/implementer-1.prompt"'

echo "== a check that never ends is stopped after CHECK_TIMEOUT"
setup; echo 'CHECK_TIMEOUT=10' >> "$ST/config.conf"; run spin-test
check "prove-test stopped: TIMEOUT, not PROVEN, fixed in round 2" '[ "$RC" -eq 0 ] && jq -e ".rounds[0].categories == [\"prove_timeout\"] and (.rounds[0].proof | startswith(\"PROVE_TEST: status=TIMEOUT\")) and (.rounds[1].proof | startswith(\"PROVE_TEST: status=PROVEN\"))" "$(last_run_dir)/run.json" >/dev/null'
check "the agent is told what hung" 'grep -q "never ended" "$FAKE_CLAUDE_DIR/implementer-2.prompt"'
setup; echo 'TEST_FILES_CMD="no-such-test-runner"' >> "$ST/config.conf"; run good
check "a test command that cannot run proves nothing: handed back" '[ "$RC" -eq 6 ] && [ "$(jq -r .reason_category "$(last_run_dir)/run.json")" = check:prove_error ]'
setup; printf 'CHECK_TIMEOUT=2\nGATE_CMD_TEST="sleep 61; true"\n' >> "$ST/config.conf"; T0="$(date +%s)"; G="$("$KIT_SRC/scripts/gates.sh" full 2>&1)"; RC=$?
check "a gate that hangs is RED and says why" '[ "$RC" -eq 1 ] && grep -q "status=RED.*failing=test " <<<"$G" && grep -q "stopped after 2 s (CHECK_TIMEOUT)" <<<"$G" && [ $(( $(date +%s) - T0 )) -lt 30 ]'
check "nothing it started is left" '! pgrep -f "sleep 61" >/dev/null'
setup; echo 'CHECK_TIMEOUT=soon' >> "$ST/config.conf"; G="$("$KIT_SRC/scripts/gates.sh" fast 2>&1)"
check "a CHECK_TIMEOUT that is no number: the default, with a note" 'grep -q "CHECK_TIMEOUT must be" <<<"$G" && grep -q "status=GREEN" <<<"$G"'

finish
