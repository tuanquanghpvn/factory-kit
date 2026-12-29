#!/usr/bin/env bash
# weight: 40
# covers: src/lib/checks.ts src/run/checks.ts src/commands/guard.ts hooks/guard.sh
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

echo "== an agent narrows the test script, and breaks what it no longer tests"
setup; run weaken-check; RD="$(last_run_dir)"
check "fed back, fixed in round 2" '[ "$RC" -eq 0 ] && jq -e ".rounds[0].categories == [\"check_config_changed\"] and .rounds[1].checks == \"pass\"" "$RD/run.json" >/dev/null'
check "the agent is told what to restore" 'grep -q "package.json.*script test" "$FAKE_CLAUDE_DIR/implementer-2.prompt"'
check "the rule is in its first prompt" 'grep -q "what decides the checks" "$FAKE_CLAUDE_DIR/implementer-1.prompt"'
setup; echo 'TESTS_ARE_LOAD_BEARING=false' >> "$ST/config.conf"; run weaken-check
check "also where existing tests may change" 'jq -e ".rounds[0].categories == [\"check_config_changed\"]" "$(last_run_dir)/run.json" >/dev/null'

echo "== the human allows it"
setup; tc_issue --test-change "package.json: the test script names the files"; run weaken-check "$TC_N"
check "accepted in round 1" '[ "$RC" -eq 0 ] && [ "$(cat "$FAKE_CLAUDE_DIR/implementer.count")" = 1 ]'
check "the PR and run.json list it" 'jq -r ".[-1].body" "$FAKE_GH_DIR/prs.json" | grep -Fq "| \`package.json\` | modified | the test script names the files |" && jq -e ".tests_changed[0].path == \"package.json\"" "$(last_run_dir)/run.json" >/dev/null'
check "the verifier holds it to its reason" 'grep -q "package.json.: the test script names the files" "$FAKE_CLAUDE_DIR/verifier-1.prompt"'

echo "== the verifier hears of a check switched off in the code"
setup; run suppress
check "accepted, and told where" '[ "$RC" -eq 0 ] && grep -q "src/math.js:[0-9]*: .*eslint-disable" "$FAKE_CLAUDE_DIR/verifier-1.prompt"'

echo "== the guard stops the edit early"
setup; printf 'export default []\n' > eslint.config.mjs; git add -A; git commit -q -m lint
guard() { jq -n --arg p "$1" '{tool_name: "Edit", tool_input: {file_path: $p}}' | FACTORY_RUN=1 FACTORY_ROLE="${2:-implementer}" FACTORY_WORKTREE="$PWD" FACTORY_BASE_SHA="$(git rev-parse HEAD)" FACTORY_TEST_CHANGES="${3:-}" bash "$KIT_SRC/hooks/guard.sh" 2>&1; }
check "a configuration file: blocked, with the reason" '! guard eslint.config.mjs >/dev/null && grep -q "decides the checks" <<<"$(guard eslint.config.mjs)"'
check "an allowed one, package.json and code: not blocked" 'guard eslint.config.mjs implementer eslint.config.mjs && guard package.json && guard src/math.js'

echo "== a level of the reviewer claude that there is not"
setup; printf '%s\n' 'REVIEWERS=claude' 'REVIEWER_CLAUDE_LEVEL=max' >> "$ST/config.conf"; run good
check "refused before the claim, with the reason; the issue stays ready" '[ "$RC" -eq 5 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && [ "$(jq -r .reason_category "$(last_run_dir)/run.json")" = reviewer_config ] && grep -q "REVIEWER_CLAUDE_LEVEL must be low, medium, high or xhigh, not .max." <<<"$OUT" && [ ! -e "$FAKE_CLAUDE_DIR/implementer.count" ]'

finish
