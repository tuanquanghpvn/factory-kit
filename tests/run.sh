#!/usr/bin/env bash
# shellcheck disable=SC2034
# End-to-end tests for the local factory, against a throwaway repo with a local
# bare "origin", a fake gh and a fake claude. Real git, real gates, real node.
#   bash tests/run.sh
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
KIT_SRC="$(cd "$HERE/.." && pwd)"
PASS=0; FAIL=0

ok()   { printf '  ok    %s\n' "$1"; PASS=$((PASS + 1)); }
bad()  { printf '  FAIL  %s\n' "$1"; FAIL=$((FAIL + 1)); }
check() { if eval "$2"; then ok "$1"; else bad "$1"; fi; }

labels_of() { jq -r --argjson n "$1" 'map(select(.number == $n))[0].labels | map(.name) | join(",")' "$FAKE_GH_DIR/issues.json"; }

setup() { # [repo|global|untracked] -> fresh world in $W, cwd = repo, $B = how to call commands
  local mode="${1:-repo}"
  W="$(mktemp -d)"
  export FAKE_GH_DIR="$W/gh" FAKE_CLAUDE_DIR="$W/claude"
  mkdir -p "$FAKE_GH_DIR" "$FAKE_CLAUDE_DIR"; echo '[]' > "$FAKE_GH_DIR/issues.json"
  export PATH="$HERE/fake:$PATH"
  # A superpowers plugin laid out like Claude Code's plugin cache.
  export CLAUDE_CONFIG_DIR="$W/claude-config"
  SP="$CLAUDE_CONFIG_DIR/plugins/cache/mk/superpowers/9.9.9/skills"
  mkdir -p "$SP/subagent-driven-development/scripts" "$SP/executing-plans/scripts"
  for f in sdd-workspace task-brief review-package sdd-repo; do echo '#!/bin/sh' > "$SP/subagent-driven-development/scripts/$f"; done
  for f in task-start task-done; do echo '#!/bin/sh' > "$SP/executing-plans/scripts/$f"; done
  git init -q --bare "$W/origin.git"; export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=push.negotiate GIT_CONFIG_VALUE_0=false
  git init -q -b main "$W/repo"; cd "$W/repo" || exit 1
  git config user.email t@t; git config user.name t; git config push.negotiate false
  mkdir -p src test docs/superpowers/specs docs/superpowers/plans
  cat > package.json <<'JSON'
{ "name": "demo", "private": true,
  "scripts": { "typecheck": "node --check src/math.js", "lint": "node -e \"process.exit(0)\"", "test": "node --test" } }
JSON
  printf 'function add(a, b) { return a + b; }\nmodule.exports = { add };\n' > src/math.js
  printf "const test = require('node:test');\nconst assert = require('node:assert');\nconst { add } = require('../src/math.js');\ntest('add', () => assert.strictEqual(add(1, 2), 3));\n" > test/add.test.js
  printf '# Multiply\n\nAdd `mul(a, b)` to src/math.js.\n' > docs/superpowers/specs/2026-12-12-mul-design.md
  printf '# Plan\n\n1. Test for mul in test/mul.test.js\n2. Implement mul\n' > docs/superpowers/plans/2026-12-12-mul.md
  npm install --package-lock-only --silent >/dev/null 2>&1
  git add -A; git commit -q -m init
  git remote add origin "$W/origin.git"; git push -q origin main; git remote set-head origin main >/dev/null
  case "$mode" in
    repo)
      bash "$KIT_SRC/install.sh" --repo . >/dev/null; B=".factory/bin/"
      git add -A; git commit -q -m "factory"; git push -q origin main ;;
    untracked)
      bash "$KIT_SRC/install.sh" --repo . --untracked >/dev/null; B=".factory/bin/" ;;
    global)
      bash "$KIT_SRC/install.sh" --bin-dir "$W/bin" --commands-dir "$W/cmds" >/dev/null
      export PATH="$W/bin:$PATH"; B="" ;;
  esac
  "${B}factory-init" >/dev/null 2>&1
  cat >> .git/factory/local.conf <<'CONF'
TEST_FILES_CMD="node --test"
USE_CAFFEINATE=false
NOTIFY=false
CONF
  ISSUE_N="$("${B}factory-issue" --spec docs/superpowers/specs/2026-12-12-mul-design.md \
     --plan docs/superpowers/plans/2026-12-12-mul.md --title "Add mul" \
     --done-when "test/mul.test.js passes" 2>/dev/null)"
  ISSUE_N="${ISSUE_N##*/}"
}

run() { # scenario -> RC, OUT
  export FAKE_SCENARIO="$1"; shift
  OUT="$("${B}factory-run" "$@" 2>&1)"; RC=$?
}

remote_has() { git ls-remote --exit-code --heads origin "$1" >/dev/null 2>&1; }

echo "== happy path"
setup
check "factory-issue created and queued #1" '[ "$ISSUE_N" = 1 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ]'
run good
check "exit 0" '[ "$RC" -eq 0 ]'
check "issue -> awaiting-review" '[ "$(labels_of 1)" = "factory:awaiting-review" ]'
check "draft PR against main from factory/fq-1" 'grep -qx draft "$FAKE_GH_DIR/prs/meta.txt" && grep -qx "factory/fq-1" "$FAKE_GH_DIR/prs/meta.txt" && grep -qx main "$FAKE_GH_DIR/prs/meta.txt"'
check "PR body quotes GREEN gates and PROVEN test" 'grep -q "FACTORY_GATES: level=full status=GREEN" "$FAKE_GH_DIR/prs/body.md" && grep -q "PROVE_TEST: status=PROVEN" "$FAKE_GH_DIR/prs/body.md"'
check "PR body closes the issue" 'grep -qx "Closes #1" "$FAKE_GH_DIR/prs/body.md"'
check "branch pushed with spec, plan and test" 'git fetch -q origin && git cat-file -e origin/factory/fq-1:docs/superpowers/plans/2026-12-12-mul.md && git cat-file -e origin/factory/fq-1:test/mul.test.js'
check "spec in PR equals approved spec" 'diff <(git show origin/factory/fq-1:docs/superpowers/specs/2026-12-12-mul-design.md) docs/superpowers/specs/2026-12-12-mul-design.md >/dev/null'
check "verifier ran in a separate fresh session" '[ "$(cat "$FAKE_CLAUDE_DIR/verifier.count")" = 1 ] && ! grep -q -- "--resume" "$FAKE_CLAUDE_DIR/verifier-1.args"'
check "verifier was not shown the implementer summary" '! grep -q "Changed src/math.js" "$FAKE_CLAUDE_DIR/verifier-1.prompt"'
check "unattended permission mode" 'grep -q -- "--permission-mode dontAsk" "$FAKE_CLAUDE_DIR/implementer-1.args"'
check "worktree removed after success" '[ ! -e .worktrees/fq-1 ]'
check "worktrees kept out of git" 'grep -qx "/.worktrees/" .git/info/exclude'

echo "== superpowers helper scripts are allowed for the implementer only"
setup; run good
RD="$(ls -d .git/factory/runs/* | tail -n 1)"
check "sdd-workspace allowed by absolute path" 'jq -e --arg r "Bash(bash $SP/subagent-driven-development/scripts/sdd-workspace:*)" ".permissions.allow | index(\$r)" "$RD/implementer-settings.json" >/dev/null'
check "executing-plans task-done allowed" 'jq -e --arg r "Bash(bash $SP/executing-plans/scripts/task-done:*)" ".permissions.allow | index(\$r)" "$RD/implementer-settings.json" >/dev/null'
check "workspace cleanup allowed inside this worktree only" 'jq -e --arg r "Bash(rm -rf $PWD/.worktrees/fq-1/.superpowers/sdd/:*)" ".permissions.allow | index(\$r)" "$RD/implementer-settings.json" >/dev/null'
check "git branch --show-current allowed (branch guard)" 'jq -e ".permissions.allow | index(\"Bash(git branch --show-current)\")" "$RD/implementer-settings.json" >/dev/null'
check "no deny rule that would block the cleanup" '! jq -e ".permissions.deny | map(select(startswith(\"Bash(rm\"))) | length > 0" "$RD/implementer-settings.json" >/dev/null'
check "verifier gets none of them" '! grep -q "sdd-workspace\|superpowers/sdd" "$RD/verifier-settings.json"'
check "count logged" 'grep -q "superpowers helper scripts allowed: 6" "$RD/run.log"'
check "rendered settings are valid JSON" 'jq empty "$RD/implementer-settings.json" "$RD/verifier-settings.json"'

echo "== superpowers not installed -> run continues with a clear warning"
setup; rm -rf "$CLAUDE_CONFIG_DIR/plugins"; run good
check "warning logged" 'grep -q "no superpowers helper scripts found" <<<"$OUT"'

echo "== modified existing test -> fed back, fixed in round 2"
setup; run modify-test
check "exit 0 after 2 rounds" '[ "$RC" -eq 0 ] && [ "$(cat "$FAKE_CLAUDE_DIR/implementer.count")" = 2 ]'
check "round 2 prompt names the test file" 'grep -q "test/add.test.js" "$FAKE_CLAUDE_DIR/implementer-2.prompt"'
check "round 2 resumed the same session" 'grep -q -- "--resume sess-fake" "$FAKE_CLAUDE_DIR/implementer-2.args"'

echo "== test that passes without the fix -> NOT_PROVEN, fixed in round 2"
setup; run weak-test
check "exit 0 after 2 rounds" '[ "$RC" -eq 0 ] && [ "$(cat "$FAKE_CLAUDE_DIR/implementer.count")" = 2 ]'
check "round 2 told the tests do not test the change" 'grep -q "do not test the change" "$FAKE_CLAUDE_DIR/implementer-2.prompt"'

echo "== verifier rejects once"
setup; run reject-once
check "exit 0, two verifier sessions" '[ "$RC" -eq 0 ] && [ "$(cat "$FAKE_CLAUDE_DIR/verifier.count")" = 2 ]'
check "findings reached the implementer" 'grep -q "overflow case" "$FAKE_CLAUDE_DIR/implementer-2.prompt"'

echo "== uncommitted leftovers -> fed back"
setup; run dirty
check "exit 0 after 2 rounds" '[ "$RC" -eq 0 ] && grep -q "Uncommitted changes" "$FAKE_CLAUDE_DIR/implementer-2.prompt"'

echo "== protected path -> parked, no PR"
setup; run protected
check "exit 6" '[ "$RC" -eq 6 ]'
check "issue -> needs-info with reason" '[ "$(labels_of 1)" = "factory:needs-info" ] && grep -q "protected" "$FAKE_GH_DIR/comments/1.md"'
check "no PR" '[ ! -e "$FAKE_GH_DIR/prs/body.md" ]'
check "worktree kept for inspection" '[ -d .worktrees/fq-1 ]'

echo "== diff over the line limit -> parked"
setup; run big
check "exit 6, needs-info, size named" '[ "$RC" -eq 6 ] && [ "$(labels_of 1)" = "factory:needs-info" ] && grep -q "limit is 400" "$FAKE_GH_DIR/comments/1.md"'

echo "== implementer blocked -> parked with its reason"
setup; run blocked
check "exit 6 with reason" '[ "$RC" -eq 6 ] && grep -q "rounding mode undecided" "$FAKE_GH_DIR/comments/1.md"'

echo "== Claude Code call fails (sign-in, quota) -> parked at once with the error"
setup; run api-error
check "exit 6 after one round, error quoted" '[ "$RC" -eq 6 ] && [ "$(cat "$FAKE_CLAUDE_DIR/implementer.count")" = 1 ] && grep -q "Authentication error" "$FAKE_GH_DIR/comments/1.md"'

echo "== spec edited after approval -> refused before claiming"
setup
jq 'map(.body |= sub("Add `mul"; "Add `div"))' "$FAKE_GH_DIR/issues.json" > "$W/i" && mv "$W/i" "$FAKE_GH_DIR/issues.json"
run good
check "exit 6, needs-info, hash named" '[ "$RC" -eq 6 ] && [ "$(labels_of 1)" = "factory:needs-info" ] && grep -q "hash mismatch" "$FAKE_GH_DIR/comments/1.md"'
check "nothing claimed" '! remote_has factory/fq-1 && [ ! -e "$FAKE_CLAUDE_DIR/implementer.count" ]'

echo "== untrusted author / editor -> refused, nothing written"
setup
jq 'map(.author.login = "stranger")' "$FAKE_GH_DIR/issues.json" > "$W/i" && mv "$W/i" "$FAKE_GH_DIR/issues.json"
run good
check "author refused, labels untouched" '[ "$RC" -eq 6 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && [ ! -e "$FAKE_GH_DIR/comments/1.md" ]'
jq 'map(.author.login = "me" | .editor = "stranger")' "$FAKE_GH_DIR/issues.json" > "$W/i" && mv "$W/i" "$FAKE_GH_DIR/issues.json"
run good
check "editor refused" '[ "$RC" -eq 6 ] && grep -q "last edited by" <<<"$OUT"'

echo "== review queue full -> refuses to start"
setup
for i in 1 2 3; do
  jq --argjson n $((i + 10)) '. + [{number: $n, title: "x", body: "", author: {login: "me"}, editor: null, state: "OPEN",
     labels: [{name: "factory:awaiting-review"}], url: "u", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z"}]' \
     "$FAKE_GH_DIR/issues.json" > "$W/i" && mv "$W/i" "$FAKE_GH_DIR/issues.json"
done
run good
check "exit 3, nothing claimed" '[ "$RC" -eq 3 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && ! remote_has factory/fq-1'

echo "== someone else holds the claim"
setup
git push -q origin main:refs/heads/factory/fq-1
run good
check "exit 4, labels untouched, no local leftovers" '[ "$RC" -eq 4 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && ! git show-ref --quiet refs/heads/factory/fq-1'

echo "== base branch not green -> stops before claiming"
setup
printf 'function add(a, b) { return a - b; }\nmodule.exports = { add };\n' > src/math.js
git commit -q -am "break main"; git push -q origin main
run good
check "exit 5, no claim, local cleaned" '[ "$RC" -eq 5 ] && ! remote_has factory/fq-1 && [ ! -e .worktrees/fq-1 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ]'

echo "== setup leaves files behind -> stops before claiming"
setup
git rm -q --cached package-lock.json; rm package-lock.json; git commit -q -m "drop lockfile"; git push -q origin main
run good
check "exit 5, explained, no claim" '[ "$RC" -eq 5 ] && grep -q "Commit the lockfile" <<<"$OUT" && ! remote_has factory/fq-1 && [ "$(labels_of 1)" = "factory:ready-to-implement" ]'

echo "== dry run"
setup; run good --dry-run
check "valid, nothing changed" '[ "$RC" -eq 0 ] && grep -q "dry run: issue is valid" <<<"$OUT" && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && ! remote_has factory/fq-1'

echo "== release"
setup; run protected
"${B}factory-release" 1 --yes >/dev/null 2>&1
check "claim removed, back to ready" '! remote_has factory/fq-1 && [ ! -e .worktrees/fq-1 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ]'

echo "== global install: nothing in the repository"
setup global
check "factory-init left git status clean" '[ -z "$(git status --porcelain)" ]'
check "no .factory folder in the repo" '[ ! -e .factory ] && [ ! -e .claude ]'
check "personal config lives in .git/factory" '[ -f .git/factory/local.conf ] && grep -q "^TEST_FILES_CMD" .git/factory/local.conf'
check "commands linked into the chosen dirs" '[ -L "$W/bin/factory-run" ] && [ -L "$W/cmds/factory-issue.md" ]'
run good
check "full run through PATH symlinks -> draft PR" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = "factory:awaiting-review" ] && grep -q "mode: global" <<<"$OUT"'
check "repo still clean after the run" '[ -z "$(git status --porcelain)" ]'
check "PR body has no repo-mode paths" '! grep -q "factory/bin" "$FAKE_GH_DIR/prs/body.md"'

echo "== untracked repo install: files present, ignored"
setup untracked
check "kit copied but git status clean" '[ -d .factory/bin ] && [ -z "$(git status --porcelain)" ]'
run good
check "run works" '[ "$RC" -eq 0 ]'

echo "== SPEC_IN_PR=false + REMOTE_CLAIM=false: only the code change leaves the machine"
setup global
printf 'SPEC_IN_PR=false\nREMOTE_CLAIM=false\n' >> .git/factory/local.conf
run good
git fetch -q origin
check "draft PR opened" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = "factory:awaiting-review" ]'
check "no docs commit, no claim commit" '! git log --format=%s origin/main..origin/factory/fq-1 | grep -Eq "^(factory: claim|docs\(factory\))"'
check "agents were pointed at the ignored context folder" 'grep -q ".factory-context/spec.md" "$FAKE_CLAUDE_DIR/implementer-1.prompt"'
check "PR body explains where the spec lives" 'grep -q "SPEC_IN_PR=false" "$FAKE_GH_DIR/prs/body.md"'

echo "== spec kept outside the repo (.git/factory/docs)"
setup global
cp docs/superpowers/specs/2026-12-12-mul-design.md .git/factory/docs/specs/local-design.md
cp docs/superpowers/plans/2026-12-12-mul.md .git/factory/docs/plans/local-plan.md
N="$(factory-issue --spec .git/factory/docs/specs/local-design.md --plan .git/factory/docs/plans/local-plan.md \
     --title "Add mul (local docs)" --done-when "test/mul.test.js passes" 2>/dev/null)"; N="${N##*/}"
check "issue created with PR-side path" 'jq -r --argjson n "$N" "map(select(.number==\$n))[0].body" "$FAKE_GH_DIR/issues.json" | grep -q "spec_path: docs/superpowers/specs/local-design.md"'
run good "$N"
check "run works" '[ "$RC" -eq 0 ]'

echo "== per-repo prompt override in .git/factory/prompts"
setup global
mkdir -p .git/factory/prompts
{ echo "REPO-SPECIFIC RULE: prefer pure functions."; cat "$KIT_SRC/kit/prompts/implement.md"; } > .git/factory/prompts/implement.md
run good
check "override used" '[ "$RC" -eq 0 ] && grep -q "REPO-SPECIFIC RULE" "$FAKE_CLAUDE_DIR/implementer-1.prompt"'

echo "== guard: approved spec/plan context is read-only"
setup global
check "blocks writes to .factory-context" '[ "$(printf "%s" "{\"tool_name\":\"Write\",\"tool_input\":{\"file_path\":\"$PWD/.factory-context/spec.md\"}}" | FACTORY_RUN=1 FACTORY_WORKTREE="$PWD" FACTORY_BASE_SHA="$(git rev-parse HEAD)" bash "$KIT_SRC/kit/hooks/guard.sh" >/dev/null 2>&1; echo $?)" = 2 ]'

echo "== guard hook"
setup
G="$KIT_SRC/kit/hooks/guard.sh"
guard() { # role json -> exit code
  printf '%s' "$2" | FACTORY_RUN=1 FACTORY_ROLE="$1" FACTORY_WORKTREE="$PWD" FACTORY_BASE_SHA="$(git rev-parse HEAD)" \
    bash "$G" >/dev/null 2>&1; echo $?
}
check "inactive outside runs" '[ "$(printf "{}" | bash "$G"; echo $?)" = 0 ]'
check "blocks git push" '[ "$(guard implementer "{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"npm test && git push origin x\"}}")" = 2 ]'
check "blocks gh" '[ "$(guard implementer "{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"gh pr merge 1\"}}")" = 2 ]'
check "allows npm test" '[ "$(guard implementer "{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"npm test\"}}")" = 0 ]'
check "blocks editing an existing test" '[ "$(guard implementer "{\"tool_name\":\"Edit\",\"tool_input\":{\"file_path\":\"$PWD/test/add.test.js\"}}")" = 2 ]'
check "allows a new test file" '[ "$(guard implementer "{\"tool_name\":\"Write\",\"tool_input\":{\"file_path\":\"$PWD/test/new.test.js\"}}")" = 0 ]'
check "blocks protected path" '[ "$(guard implementer "{\"tool_name\":\"Write\",\"tool_input\":{\"file_path\":\".factory/local.conf\"}}")" = 2 ]'
check "blocks writes outside the worktree" '[ "$(guard implementer "{\"tool_name\":\"Write\",\"tool_input\":{\"file_path\":\"/tmp/x.js\"}}")" = 2 ]'
check "blocks .. escapes" '[ "$(guard implementer "{\"tool_name\":\"Write\",\"tool_input\":{\"file_path\":\"$PWD/src/../../x.js\"}}")" = 2 ]'
check "verifier cannot edit" '[ "$(guard verifier "{\"tool_name\":\"Edit\",\"tool_input\":{\"file_path\":\"$PWD/src/math.js\"}}")" = 2 ]'
check "allows cleaning the superpowers workspace" '[ "$(guard implementer "{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"rm -rf $PWD/.superpowers/sdd/plan\"}}")" = 0 ]'
check "blocks rm with .. traversal" '[ "$(guard implementer "{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"rm -rf $PWD/.superpowers/sdd/../../src\"}}")" = 2 ]'
check "verifier cannot commit" '[ "$(guard verifier "{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"git commit -am x\"}}")" = 2 ]'

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
