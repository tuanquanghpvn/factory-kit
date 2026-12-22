#!/usr/bin/env bash
# weight: 40
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

echo "== what decides the checks (lib/checks.sh)"
G="$(mktemp -d)"; git init -q -b main "$G"; git -C "$G" config user.email t@t; git -C "$G" config user.name t
mkdir -p "$G/src" "$G/pkg/old" "$G/test"
cat > "$G/package.json" <<'JSON'
{ "scripts": { "test": "vitest run", "docs": "typedoc" }, "dependencies": { "a": "1" }, "jest": { "bail": true } }
JSON
printf '{}\n' > "$G/tsconfig.json"; printf '{}\n' > "$G/pkg/old/tsconfig.json"; printf 'x\n' > "$G/src/a.ts"
printf 'x\n' > "$G/test/a.test.ts"
printf '[project]\ndependencies = ["a"]\n\n[tool.ruff.lint]\nselect = ["E", "F"]\n' > "$G/pyproject.toml"
printf '[dependencies]\na = "1"\n\n[lints.clippy]\nall = "deny"\n' > "$G/Cargo.toml"
git -C "$G" add -A; git -C "$G" commit -q -m base; BASE0="$(git -C "$G" rev-parse HEAD)"
lib() { (cd "$G" && export FACTORY_HUB_DIR="$G/.none" FACTORY_QUIET_CONFIG=1; . "$KIT_SRC/lib/common.sh"; load_config; "$@"); }
changed() { git -C "$G" add -A; git -C "$G" commit -q -m change; C="$(lib check_changes "$G" "$BASE0" HEAD)"; S="$(lib suppressions_added "$G" "$BASE0" HEAD)"; git -C "$G" reset -q --hard "$BASE0"; }
pkg() { jq "$1" "$G/package.json" > "$G/p.tmp" && mv "$G/p.tmp" "$G/package.json"; }
T="$(printf '\t')"

pkg '.scripts.test = "vitest run src/a.ts"'; changed
check "an existing script that changes: refused, and named" '[ "$C" = "refused${T}M${T}package.json${T}script test" ]'
pkg 'del(.scripts.docs)'; changed; check "an existing script that goes: refused" 'grep -q "^refused.*script docs" <<<"$C"'
pkg '.scripts.pretest = "rm -r test"'; changed; check "a hook of an existing script: refused" 'grep -q "^refused.*script pretest" <<<"$C"'
pkg '.scripts.lint = "true"'; changed; check "a new script that a gate runs: refused" 'grep -q "^refused.*script lint" <<<"$C"'
pkg '.jest.testPathIgnorePatterns = ["a"]'; changed; check "test configuration inside package.json: refused" 'grep -q "^refused.*jest" <<<"$C"'
pkg '.dependencies.b = "2" | .scripts.seed = "node seed.js"'; changed; check "a dependency and another new script: fine" '[ -z "$C" ]'
echo 'not json' > "$G/package.json"; changed; check "a package.json that cannot be read: refused" 'grep -q "^refused" <<<"$C"'

printf '{ "exclude": ["src"] }\n' > "$G/tsconfig.json"; changed; check "an existing configuration file: refused" '[ "$C" = "refused${T}M${T}tsconfig.json${T}configuration file" ]'
git -C "$G" mv tsconfig.json tsconfig.old.json; changed; check "renamed away: refused" 'grep -q "^refused${T}D${T}tsconfig.json" <<<"$C"'
printf 'export default []\n' > "$G/src/eslint.config.mjs"; changed; check "a new one in a folder that existed can override the old one: refused" 'grep -q "^refused${T}A${T}src/eslint.config.mjs" <<<"$C"'
mkdir -p "$G/pkg/new"; cp "$G/tsconfig.json" "$G/pkg/new/"; changed; check "a new package with its own: allowed, and told" 'grep -q "^noted${T}A${T}pkg/new/tsconfig.json" <<<"$C" && ! grep -q "^refused" <<<"$C"'
rm -r "$G/pkg/old"; changed; check "a package removed whole: allowed, and told" 'grep -q "^noted${T}D${T}pkg/old/tsconfig.json" <<<"$C" && ! grep -q "^refused" <<<"$C"'

sed 's/"a"/"a", "b"/' "$G/pyproject.toml" > "$G/t" && mv "$G/t" "$G/pyproject.toml"; changed; check "pyproject.toml: a dependency is fine" '[ -z "$C" ]'
sed 's/"E", "F"/"E"/' "$G/pyproject.toml" > "$G/t" && mv "$G/t" "$G/pyproject.toml"; changed; check "pyproject.toml: a ruff rule is not" 'grep -q "^refused${T}M${T}pyproject.toml" <<<"$C"'
sed 's/a = "1"/a = "2"/' "$G/Cargo.toml" > "$G/t" && mv "$G/t" "$G/Cargo.toml"; changed; check "Cargo.toml: a dependency is fine" '[ -z "$C" ]'
sed 's/deny/allow/' "$G/Cargo.toml" > "$G/t" && mv "$G/t" "$G/Cargo.toml"; changed; check "Cargo.toml: a lint is not" 'grep -q "^refused${T}M${T}Cargo.toml" <<<"$C"'
printf 'y\n' > "$G/src/a.ts"; changed; check "ordinary code: nothing" '[ -z "$C$S" ]'

printf 'x\n// eslint-disable-next-line no-eval\n// @ts-ignore\ncheckout.skip(1)\n' > "$G/src/a.ts"
printf "x\nit.skip('later', () => {})\n" > "$G/test/a.test.ts"; changed
check "new suppressions are found with their line; ordinary code is not" '[ "$(wc -l <<<"$S" | tr -d " ")" = 3 ] && grep -q "^src/a.ts:2: .*eslint-disable" <<<"$S" && grep -q "^src/a.ts:3: " <<<"$S" && grep -q "^test/a.test.ts:2: " <<<"$S"'
mkdir -p "$G/.factory"; printf 'CHECK_GLOBS="scripts/check.sh"\n' > "$G/.factory/config.conf"
check "a repository adds to CHECK_GLOBS, it does not replace it" 'lib is_check_file scripts/check.sh && lib is_check_file tsconfig.json && ! lib is_check_file src/a.ts'
rm -rf "$G"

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

finish
