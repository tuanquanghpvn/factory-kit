#!/usr/bin/env bash
# weight: 123
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

echo "== task contracts: validate (software-factory's format)"
setup
mkdir -p docs/plans
cat > docs/plans/mul.md <<'PLAN'
# Plan: multiply

## Task Contracts

```yaml
- id: mul-t01
  goal: "mul(a, b) in src/math.js"
  spec_refs: ["docs/superpowers/specs/2026-12-12-mul-design.md"]
  depends_on: []
  non_goals: ["Division", "Changing add()"]
  acceptance:
    - "mul(2, 3) returns 6"
    - "test/mul.test.js covers zero and negative factors"
  verification: ["node --test test/mul.test.js"]
  risk: low
  edge_cases: ["a factor of 0"]

- id: mul-t02
  goal: >-
    A second task, written with a folded
    block scalar as software-factory's plans do
  spec_refs: [docs/superpowers/specs/2026-12-12-mul-design.md]
  depends_on: [mul-t01]
  non_goals: []
  acceptance: ['it works']
  verification: []
  risk: medium
```
PLAN
cp "$KIT_SRC/templates/plans-readme.md" docs/plans/README.md
"${B}factory-plan" validate > "$W/pv.txt" 2>&1; RC=$?
check "valid plan: both contracts listed, README skipped, exit 0" '[ "$RC" -eq 0 ] && grep -q "^mul-t01	low" "$W/pv.txt" && grep -q "^mul-t02	medium	depends on: mul-t01" "$W/pv.txt" && grep -q "2 contract(s), 0 error(s)" "$W/pv.txt"'
check "a folded block scalar reads as one line" '[ "$(node "$KIT_SRC/lib/contracts.mjs" get docs/plans/mul.md mul-t02 | jq -r .goal)" = "A second task, written with a folded block scalar as software-factory'"'"'s plans do" ]'
cat > "$W/bad.md" <<'PLAN'
```yaml
- id: Bad_Id
  goal: "TODO later"
  spec_refs: []
  depends_on: [nope-t09]
  non_goals: []
  acceptance: []
  verification: ["gh pr merge 1"]
  risk: extreme
  colour: blue
- id: cyc-t01
  goal: "a"
  spec_refs: []
  depends_on: [cyc-t02]
  non_goals: []
  acceptance: ["a"]
  verification: []
  risk: low
- id: cyc-t02
  goal: "b"
  spec_refs: []
  depends_on: [cyc-t01]
  non_goals: []
  acceptance: ["b"]
  verification: []
  risk: low
```
PLAN
"${B}factory-plan" validate "$W/bad.md" > "$W/pv2.txt" 2>&1; RC=$?
check "invalid plan: every problem named, exit 1" '[ "$RC" -eq 1 ] && grep -q "must be workstream-prefixed" "$W/pv2.txt" && grep -q "goal has a placeholder" "$W/pv2.txt" && grep -q "unknown dependency nope-t09" "$W/pv2.txt" && grep -q "acceptance is empty" "$W/pv2.txt" && grep -q "do it by hand: gh pr merge 1" "$W/pv2.txt" && grep -q "risk must be one of" "$W/pv2.txt" && grep -q "unknown key colour" "$W/pv2.txt" && grep -q "dependency cycle: cyc-t0" "$W/pv2.txt"'
printf '```yaml\n- id: x-t01\n  goal: {a: 1}\n```\n' > "$W/bad2.md"
check "unsupported YAML is reported with its line, not guessed" '! "${B}factory-plan" validate "$W/bad2.md" 2> "$W/pv3.txt" && grep -q "line 3: unsupported YAML" "$W/pv3.txt"'

echo "== task contracts: the issue carries one, the runner holds the work to it"
"${B}factory-feature" --spec docs/superpowers/specs/2026-12-12-mul-design.md --plan docs/superpowers/plans/2026-12-12-mul.md \
  --title "Add mul by contract" --contract docs/plans/mul.md#mul-t01 > "$W/cf.out" 2>&1; CN="$(tail -n 1 "$W/cf.out")"; CN="${CN##*/}"
body_of "$CN" > "$W/cbody.md"
check "the issue carries the contract between markers, and its id, dependencies and path" 'grep -Fxq "<!-- factory-contract:begin -->" "$W/cbody.md" && grep -qx "  goal: \"mul(a, b) in src/math.js\"" "$W/cbody.md" && grep -qx "task_id: mul-t01" "$W/cbody.md" && grep -qx "depends_on: " "$W/cbody.md" && grep -qx "contract_path: docs/plans/mul.md" "$W/cbody.md"'
check "without --done-when, done_when is the acceptance criteria" 'grep -qx "done_when: mul(2, 3) returns 6; test/mul.test.js covers zero and negative factors" "$W/cbody.md"'
check "the contract is part of the approved hash" 'sed "s/Changing add()/Changing nothing/" "$W/cbody.md" > "$W/cbody2.md" && bash -c ". \"$KIT_SRC/lib/common.sh\"; [ \"\$(content_hash_of_body feature \"$W/cbody2.md\")\" != \"\$(content_hash_of_body feature \"$W/cbody.md\")\" ]"'
check "an invalid contract is refused" '! "${B}factory-feature" --spec docs/superpowers/specs/2026-12-12-mul-design.md --plan docs/superpowers/plans/2026-12-12-mul.md --title x --contract "$W/bad.md#Bad_Id" --dry-run >/dev/null 2>&1'
run good "$CN"
check "PR opened" '[ "$RC" -eq 0 ]'
check "implementer and verifier were given the contract, acceptance numbered" 'for r in implementer verifier; do grep -q "The task contract (approved with the spec; binding)" "$FAKE_CLAUDE_DIR/$r-1.prompt" && grep -q "^1. mul(2, 3) returns 6" "$FAKE_CLAUDE_DIR/$r-1.prompt" && grep -q "^- Division" "$FAKE_CLAUDE_DIR/$r-1.prompt" || exit 1; done && grep -q "check each acceptance criterion by its number" "$FAKE_CLAUDE_DIR/verifier-1.prompt"'
check "the runner ran the verification command itself" 'grep -q "CONTRACT_VERIFY: status=PASSED commands=1" "$(last_run_dir)/run.log" && grep -q "=== verification 1: node --test test/mul.test.js" "$(last_run_dir)/contract-verify-1.log"'
check "PR: out of scope from the contract, the verification line, the contract folded" 'P="$FAKE_GH_DIR/prs/body.md"; grep -qx -- "- Changing add()" "$P" && grep -q "CONTRACT_VERIFY: status=PASSED commands=1" "$P" && grep -q "<summary>Task contract <code>mul-t01</code>" "$P" && grep -q "the verifier checked each of its 2 acceptance criteria" "$P"'
check "run.json records the contract" 'jq -e ".contract.id == \"mul-t01\" and .contract.path == \"docs/plans/mul.md\"" "$(last_run_dir)/run.json" >/dev/null'

echo "== task contracts: a failing verification command is fed back"
setup
mkdir -p docs/plans
cat > docs/plans/v.md <<'PLAN'
```yaml
- id: v-t01
  goal: "mul"
  spec_refs: []
  depends_on: []
  non_goals: []
  acceptance: ["mul works"]
  verification: ["node -e 'process.exit(3)'"]
  risk: low
```
PLAN
VN="$("${B}factory-feature" --spec docs/superpowers/specs/2026-12-12-mul-design.md --plan docs/superpowers/plans/2026-12-12-mul.md --title "v" --contract docs/plans/v.md#v-t01 2>/dev/null)"; VN="${VN##*/}"
run good "$VN"
check "every round fails it -> handed back, the agent told which command" '[ "$RC" -eq 6 ] && grep -q "verification commands must pass" "$FAKE_CLAUDE_DIR/implementer-2.prompt" && grep -q "exited 3" "$FAKE_CLAUDE_DIR/implementer-2.prompt" && jq -e ".rounds[0].categories | index(\"contract_verification_failed\")" "$(last_run_dir)/run.json" >/dev/null && [ ! -e "$FAKE_GH_DIR/prs/body.md" ]'

echo "== shared settings in the repository; language presets"
setup
mkdir -p .factory
cat > .factory/config.conf <<'CONF'
# shared
GATE_CMD_LINT="node -e 'console.log(\"shared lint\")'"
PROTECTED_GLOBS="src/secret/**"
ALLOWED_AUTHORS="mallory"
MAX_TEST_LINES=900 # a comment
X=$(touch /tmp/factory-pwned-$$)
CONF
git add .factory/config.conf; git commit -q -m "shared factory settings"; git push -q origin main
check "the shared file is read: a gate command, a limit" 'bash -c ". \"$KIT_SRC/lib/common.sh\"; FACTORY_QUIET_CONFIG=1; load_config; [ \"\$MAX_TEST_LINES\" = 900 ] && [ \"\$GATE_CMD_LINT\" = \"node -e '"'"'console.log(\\\"shared lint\\\")'"'"'\" ]"'
check "a repository only adds protected paths, never sets who may queue work, never runs code" 'bash -c ". \"$KIT_SRC/lib/common.sh\"; load_config 2>/dev/null; case \" \$PROTECTED_GLOBS \" in *\" .factory/** \"*\" src/secret/** \"*) ;; *) exit 1 ;; esac; [ -z \"\$ALLOWED_AUTHORS\" ]" && ! ls /tmp/factory-pwned-* >/dev/null 2>&1'
check "the hub still wins over the shared file" 'echo "MAX_TEST_LINES=700" >> "$ST/config.conf"; bash -c ". \"$KIT_SRC/lib/common.sh\"; FACTORY_QUIET_CONFIG=1; load_config; [ \"\$MAX_TEST_LINES\" = 700 ]"'
"${B}factory-gates" fast > "$W/g.txt" 2>&1
check "the gates use the shared lint command" 'grep -q "shared lint" "$W/g.txt" && grep -q "status=GREEN" "$W/g.txt"'
mkdir -p "$W/go" "$W/rs" "$W/py"; (cd "$W/go" && git init -q && touch go.mod) ; (cd "$W/rs" && git init -q && touch Cargo.toml); (cd "$W/py" && git init -q && touch pyproject.toml uv.lock)
preset() { (cd "$1" && bash -c ". \"$KIT_SRC/lib/common.sh\"; load_config; printf \"%s|%s|%s|%s|%s\" \"\$LANGUAGE\" \"\$TEST_FILE_REGEX\" \"\$TEST_FILES_CMD\" \"\$GATE_CMD_TEST\" \"\$REQUIRED_FULL\""); }
check "Go: detected; _test.go files are tests; go test" '[ "$(preset "$W/go")" = "go|_test\.go\$|factory-test-files go|go test ./...|types lint test" ]'
check "Rust: tests/ files; cargo" '[ "$(preset "$W/rs")" = "rust|(^|/)tests/.*\.rs\$|factory-test-files cargo|cargo test|types lint test" ]'
check "Python with uv, no mypy: lint and test required" '[ "$(preset "$W/py")" = "python|(^|/)tests?/.*\.py\$|(^|/)test_[^/]*\.py\$|_test\.py\$|uv run pytest -q|uv run pytest -q|lint test" ]'
check "Node stays as it was" '[ "$(bash -c ". \"$KIT_SRC/lib/common.sh\"; FACTORY_QUIET_CONFIG=1; load_config; echo \"\$LANGUAGE \$TEST_FILES_CMD \$REQUIRED_FULL\"")" = "node node --test types lint test" ]'
mkdir -p "$W/fakebin"; printf '#!/bin/sh\necho "$0 $*" > "%s/fakebin/args"\n' "$W" > "$W/fakebin/go"; cp "$W/fakebin/go" "$W/fakebin/cargo"; chmod +x "$W/fakebin/go" "$W/fakebin/cargo"
check "factory-test-files go: the files' packages" 'PATH="$W/fakebin:$PATH" "$KIT_SRC/bin/factory-test-files" go internal/a/x_test.go internal/a/y_test.go z_test.go >/dev/null && grep -q "go test ./internal/a .$" "$W/fakebin/args"'
check "factory-test-files cargo: one --test per tests/ file" 'PATH="$W/fakebin:$PATH" "$KIT_SRC/bin/factory-test-files" cargo tests/store.rs tests/queue.rs >/dev/null && grep -q "cargo test --test store --test queue$" "$W/fakebin/args"'

echo "== factory init --shared: the files a team commits"
setup
"${B}factory-init" --shared > "$W/is.txt" 2>&1; RC=$?
check "writes the shared config with the detected preset, the plans README, the AGENTS.md section" '[ "$RC" -eq 0 ] && grep -qx "LANGUAGE=node" .factory/config.conf && grep -qx "TEST_FILES_CMD='"'"'npm test --'"'"'" .factory/config.conf && [ -f docs/plans/README.md ] && grep -Fxq "<!-- factory-kit:begin -->" AGENTS.md && grep -q "^## Software factory" AGENTS.md'
check "what it writes reads back as it wrote it" 'bash -c ". \"$KIT_SRC/lib/common.sh\"; load_config 2> \"$W/lc.err\"; [ ! -s \"$W/lc.err\" ] && [ \"\$TEST_FILE_REGEX\" = \"(^|/)(__tests__|tests?)/|\\.(test|spec)\\.[cm]?[jt]sx?\$\" ]"'
check "the plans README holds no contract" '"${B}factory-plan" validate docs/plans/README.md 2>&1 | grep -q "0 contract(s), 0 error(s)"'
printf '# Agents\n\nOur own rules.\n' > AGENTS.md; "${B}factory-init" --shared >/dev/null 2>&1; "${B}factory-init" --shared > "$W/is2.txt" 2>&1
check "AGENTS.md keeps its own text; run twice, nothing changes" 'grep -qx "Our own rules." AGENTS.md && [ "$(grep -c "factory-kit:begin" AGENTS.md)" = 1 ] && grep -q "nothing changed" "$W/is2.txt"'
check "the guarantee still holds: init without --shared writes nothing in the repository" 'git stash -q -u && "${B}factory-init" >/dev/null 2>&1 && [ -z "$(git status --porcelain)" ]; git stash pop -q'

echo "== stacking: a task waits for, then builds on, the pull request of the task it depends on"
# push_to BRANCH FILE TEXT : someone (a review round) adds a commit to BRANCH on origin.
push_to() {
  local c="$W/push-$RANDOM"
  git clone -q "$ORIGIN" "$c" 2>/dev/null; git -C "$c" config user.email t@t; git -C "$c" config user.name t
  git -C "$c" checkout -q "$1"; printf '%s\n' "$3" >> "$c/$2"; git -C "$c" add -A; git -C "$c" commit -q -m "review: $2"
  git -C "$c" push -q origin "$1"
}
stack_setup
check "the dependency is recorded on the issue" 'body_of "$T2" | grep -qx "depends_on: s-t01"'
run pow "$T2"
check "before the task it depends on has a PR: exit 8, nothing claimed, still ready" '[ "$RC" -eq 8 ] && grep -q "waits for the tasks it depends on" <<<"$OUT" && grep -q "has no pull request yet" <<<"$OUT" && [ "$(labels_of "$T2")" = "factory:ready-to-implement" ] && ! remote_has "factory/feat-$T2"'
check "the batch and the watch skip it" 'bash -c ". \"$KIT_SRC/lib/common.sh\"; load_config 2>/dev/null; runnable_ready_issues" > "$W/rr.txt"; ! grep -qx "$T2" "$W/rr.txt" && grep -qx "$T1" "$W/rr.txt"'
run good "$T1"
P1="$(jq -r 'map(select(.headRefName == "factory/feat-'"$T1"'"))[0].number' "$FAKE_GH_DIR/prs.json")"
check "the first task's PR targets main" '[ "$RC" -eq 0 ] && [ "$(jq -r "map(select(.number == $P1))[0].baseRefName" "$FAKE_GH_DIR/prs.json")" = main ]'
check "now the second one is runnable" 'bash -c ". \"$KIT_SRC/lib/common.sh\"; load_config 2>/dev/null; runnable_ready_issues" | grep -qx "$T2"'
run pow "$T2"
P2="$(jq -r 'map(select(.headRefName == "factory/feat-'"$T2"'"))[0].number' "$FAKE_GH_DIR/prs.json")"
B2="$(jq -r "map(select(.number == $P2))[0].body" "$FAKE_GH_DIR/prs.json")"
check "stacked: built on the first PR's branch, its PR targets that branch" '[ "$RC" -eq 0 ] && [ "$(jq -r "map(select(.number == $P2))[0].baseRefName" "$FAKE_GH_DIR/prs.json")" = "factory/feat-$T1" ] && git fetch -q origin && git merge-base --is-ancestor "origin/factory/feat-$T1" "origin/factory/feat-$T2"'
check "its tests needed the first task's code (pow uses mul) and passed" 'grep -q "CONTRACT_VERIFY: status=PASSED" <<<"$B2" && grep -q "PROVE_TEST: status=PROVEN" <<<"$B2"'
check "the PR says what it is stacked on; the marker records it" 'grep -q "^\*\*Stacked on https://github.com/me/demo/pull/$P1\*\*" <<<"$B2" && grep -q "trunk=main stacked_on=factory/feat-$T1 " <<<"$B2"'
"${B}factory-restack" > "$W/rs0.txt" 2>&1
check "restack: nothing to do while the base has not moved" 'grep -qx "nothing to restack" "$W/rs0.txt"'
next_second
jq --argjson n "$P2" --arg t "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '(.[] | select(.number == $n) | .comments) += [{author: {login: "me"}, authorAssociation: "OWNER", body: "Name the loop variable.", createdAt: $t}]' \
  "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"
next_second; gh issue edit "$T2" --remove-label factory:awaiting-review --add-label factory:changes-requested >/dev/null
OLD2="$(git ls-remote origin "refs/heads/factory/feat-$T2" | cut -f1)"
for f in "${FAKE_CLAUDE_DIR:?}"/*.count; do [ -f "$f" ] && mv "$f" "$f.old"; done
run pow "$T2"
check "a review round on a stacked PR builds on its base branch, pushes fast-forward" '[ "$RC" -eq 0 ] && grep -q "factory/feat-$T1" "$(last_run_dir)/run.log" && NEW2="$(git ls-remote origin "refs/heads/factory/feat-$T2" | cut -f1)" && [ "$NEW2" != "$OLD2" ] && git fetch -q origin && git merge-base --is-ancestor "$OLD2" "$NEW2" && [ "$(labels_of "$T2")" = "factory:awaiting-review" ]'

push_to "factory/feat-$T1" docs/review-notes.md "reviewed"
OLD2="$(git ls-remote origin "refs/heads/factory/feat-$T2" | cut -f1)"
"${B}factory-restack" > "$W/rs1.txt" 2>&1
git fetch -q origin
check "the base got a review commit: the stacked PR is replayed on top, gates green, said on the PR" 'grep -q "#$P2: moved onto factory/feat-$T1" "$W/rs1.txt" && git merge-base --is-ancestor "origin/factory/feat-$T1" "origin/factory/feat-$T2" && [ "$(git rev-parse "origin/factory/feat-$T2")" != "$OLD2" ] && grep -q "Factory moved this PR onto .factory/feat-$T1." "$FAKE_GH_DIR/prs/comments-$P2.md" && grep -q "status=GREEN" "$FAKE_GH_DIR/prs/comments-$P2.md"'
check "its marker points at the new base" 'jq -r "map(select(.number == $P2))[0].body" "$FAKE_GH_DIR/prs.json" | grep -q "base_sha=$(git rev-parse "origin/factory/feat-$T1") "'

merge_pr "$P1" squash
"${B}factory-restack" > "$W/rs2.txt" 2>&1
git fetch -q origin
check "the base was squash-merged: replayed onto main, targets main, only its own commits" 'grep -q "#$P2: moved onto main" "$W/rs2.txt" && [ "$(jq -r "map(select(.number == $P2))[0].baseRefName" "$FAKE_GH_DIR/prs.json")" = main ] && git merge-base --is-ancestor origin/main "origin/factory/feat-$T2" && ! git log --format=%s origin/main..origin/factory/feat-$T2 | grep -q "feat: add mul" && [ "$(git diff --name-only origin/main "origin/factory/feat-$T2" -- src test | sort | tr "\n" " ")" = "src/math.js src/pow.js test/pow.test.js " ] && [ "$(git diff origin/main "origin/factory/feat-$T2" -- src/math.js | grep -c "^[-+][^-+]")" = 1 ]'
check "the PR body: no longer stacked, marker cleared, note left" 'PB="$(jq -r "map(select(.number == $P2))[0].body" "$FAKE_GH_DIR/prs.json")"; grep -q "stacked_on= locked" <<<"$PB" && grep -q "^_Was stacked on .factory/feat-$T1." <<<"$PB" && ! grep -q "^\*\*Stacked on" <<<"$PB" && grep -q "squash or rebase" "$FAKE_GH_DIR/prs/comments-$P2.md"'
"${B}factory-restack" > "$W/rs3.txt" 2>&1
check "then nothing more to do" 'grep -qx "nothing to restack" "$W/rs3.txt"'

echo "== stacking: a merge commit only changes the base; a conflict changes nothing; STACKING=false waits"
stack_setup
run good "$T1"; P1="$(jq -r 'map(select(.headRefName == "factory/feat-'"$T1"'"))[0].number' "$FAKE_GH_DIR/prs.json")"
run pow "$T2"; P2="$(jq -r 'map(select(.headRefName == "factory/feat-'"$T2"'"))[0].number' "$FAKE_GH_DIR/prs.json")"
OLD2="$(git ls-remote origin "refs/heads/factory/feat-$T2" | cut -f1)"
merge_pr "$P1" merge
"${B}factory-restack" > "$W/rs4.txt" 2>&1
check "merge commit: targets main, nothing rewritten" 'grep -q "#$P2: now targets main" "$W/rs4.txt" && [ "$(jq -r "map(select(.number == $P2))[0].baseRefName" "$FAKE_GH_DIR/prs.json")" = main ] && [ "$(git ls-remote origin "refs/heads/factory/feat-$T2" | cut -f1)" = "$OLD2" ] && grep -q "merged with a merge commit" "$FAKE_GH_DIR/prs/comments-$P2.md"'

stack_setup
run good "$T1"; P1="$(jq -r 'map(select(.headRefName == "factory/feat-'"$T1"'"))[0].number' "$FAKE_GH_DIR/prs.json")"
run pow "$T2"; P2="$(jq -r 'map(select(.headRefName == "factory/feat-'"$T2"'"))[0].number' "$FAKE_GH_DIR/prs.json")"
c="$W/conflict"; git clone -q "$ORIGIN" "$c" 2>/dev/null; git -C "$c" config user.email t@t; git -C "$c" config user.name t; git -C "$c" checkout -q "factory/feat-$T1"
printf 'module.exports = { pow: () => 0 };\n' > "$c/src/pow.js"; git -C "$c" add -A; git -C "$c" commit -q -m "a conflicting pow"; git -C "$c" push -q origin "factory/feat-$T1"
OLD2="$(git ls-remote origin "refs/heads/factory/feat-$T2" | cut -f1)"
"${B}factory-restack" > "$W/rs5.txt" 2>&1; "${B}factory-restack" > "$W/rs6.txt" 2>&1
check "conflict: nothing pushed, one comment however often it runs" 'grep -q "#$P2: conflicts moving onto factory/feat-$T1: src/pow.js" "$W/rs5.txt" && [ "$(git ls-remote origin "refs/heads/factory/feat-$T2" | cut -f1)" = "$OLD2" ] && [ "$(grep -c "factory-restack:conflict" "$FAKE_GH_DIR/prs/comments-$P2.md")" = 1 ] && grep -q "conflicts in src/pow.js" "$FAKE_GH_DIR/prs/comments-$P2.md"'

stack_setup
echo "STACKING=false" >> "$ST/config.conf"
run good "$T1"; run pow "$T2"
check "STACKING=false: waits until the PR it depends on is merged" '[ "$RC" -eq 8 ] && grep -q "is not merged yet (STACKING=false)" <<<"$OUT"'
P1="$(jq -r 'map(select(.headRefName == "factory/feat-'"$T1"'"))[0].number' "$FAKE_GH_DIR/prs.json")"
merge_pr "$P1" squash; run pow "$T2"
check "...then builds on main" '[ "$RC" -eq 0 ] && [ "$(jq -r "map(select(.headRefName == \"factory/feat-$T2\"))[0].baseRefName" "$FAKE_GH_DIR/prs.json")" = main ]'

echo "== stacking: a stacked PR merged after its base had merged is flagged"
jq --arg h "factory/feat-$T2" 'map(if .headRefName == $h then .baseRefName = "factory/feat-'"$T1"'" | .state = "MERGED" | .mergedAt = "2999-01-01T00:00:00Z" else . end)' \
  "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"
"${B}factory-restack" > "$W/rs7.txt" 2>&1; "${B}factory-restack" > /dev/null 2>&1
P2="$(jq -r 'map(select(.headRefName == "factory/feat-'"$T2"'"))[0].number' "$FAKE_GH_DIR/prs.json")"
check "warned once: its changes never reached the trunk" 'grep -q "merged into a branch that had already merged" "$W/rs7.txt" && [ "$(grep -c "factory-restack:lost" "$FAKE_GH_DIR/prs/comments-$P2.md")" = 1 ]'

finish
