#!/usr/bin/env bash
# weight: 95
# covers: src/commands/run.ts src/commands/release.ts src/run/build.ts src/run/checks.ts src/run/plan.ts src/run/preflight.ts src/run/worktree.ts src/run/run.ts src/lib/approval.ts bin/factory-release src/lib/config.ts
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

echo "== test that passes without the fix -> NOT_PROVEN, fixed in round 2"
setup; run weak-test
check "exit 0 after 2 rounds" '[ "$RC" -eq 0 ] && [ "$(cat "$FAKE_CLAUDE_DIR/implementer.count")" = 2 ]'
check "round 2 told the tests do not test the change" 'grep -q "do not test the change" "$FAKE_CLAUDE_DIR/implementer-2.prompt"'

echo "== no summary from the verifier -> one built from the diff; non-goals from the spec"
setup
printf '# Multiply\n\nAdd `mul(a, b)` to src/math.js.\n\n## Non-goals\n\n- Division\n- Big numbers\n' > docs/superpowers/specs/2026-12-12-mul2-design.md
N2="$("${B}factory-feature" --spec docs/superpowers/specs/2026-12-12-mul2-design.md \
   --plan docs/superpowers/plans/2026-12-12-mul.md --title "Add mul again" --done-when "test/mul.test.js passes" 2>/dev/null)"; N2="${N2##*/}"
run no-summary "$N2"
check "PR opened; title from the issue" '[ "$RC" -eq 0 ] && [ "$(sed -n 1p "$FAKE_GH_DIR/prs/meta.txt")" = "feat: Add mul again" ]'
check "summary built from the diff, said so" 'P="$FAKE_GH_DIR/prs/body.md"; grep -q "^Implements #$N2, \*Add mul again\*" "$P" && grep -Eq "^- .test/mul.test.js.: \+[0-9]+/-0" "$P" && grep -q "The verifier gave no summary" "$P"'
check "what to check lists the verifier's minor findings" 'grep -Fq -- "- 1. [minor] src/math.js:2 fine." "$FAKE_GH_DIR/prs/body.md" || grep -Fq -- "- [minor] src/math.js:2 fine." "$FAKE_GH_DIR/prs/body.md"'
check "Out of scope lists the spec's non-goals" 'P="$FAKE_GH_DIR/prs/body.md"; grep -qx "## Out of scope" "$P" && grep -qx -- "- Division" "$P" && grep -qx -- "- Big numbers" "$P"'

echo "== verifier rejects once"
setup; run reject-once
check "exit 0, two verifier sessions" '[ "$RC" -eq 0 ] && [ "$(cat "$FAKE_CLAUDE_DIR/verifier.count")" = 2 ]'
check "findings reached the implementer" 'grep -q "overflow case" "$FAKE_CLAUDE_DIR/implementer-2.prompt"'

echo "== uncommitted leftovers -> fed back"
setup; run dirty
check "exit 0 after 2 rounds" '[ "$RC" -eq 0 ] && grep -q "Uncommitted changes" "$FAKE_CLAUDE_DIR/implementer-2.prompt"'

echo "== a spec and plan from a linked worktree (Orca); a worktree root that moved"
setup
git worktree add -q "$W/plan" -b planning
cp docs/superpowers/specs/2026-12-12-mul-design.md "$W/plan/docs/superpowers/specs/orca-design.md"
cp docs/superpowers/plans/2026-12-12-mul.md "$W/plan/docs/superpowers/plans/orca-plan.md"
N="$(cd "$W/plan" && "${B}factory-feature" --spec docs/superpowers/specs/orca-design.md --plan docs/superpowers/plans/orca-plan.md --title "From Orca" --done-when "x" 2>/dev/null)"; N="${N##*/}"
check "factory-feature run in a linked worktree reads paths relative to it" '[ -n "$N" ] && jq -r --argjson n "$N" "map(select(.number==\$n))[0].body" "$FAKE_GH_DIR/issues.json" | grep -q "^spec_path: docs/superpowers/specs/orca-design.md$"'
run protected
check "a parked run keeps its worktree under WORKTREE_ROOT" '[ -d "$WTD/feat-1" ] && grep -q "^worktree: $WTD/feat-1$" <<<"$(jq -r "\"worktree: \" + .worktree" "$(last_run_dir)/run.json")"'
FACTORY_WORKTREE_ROOT="$W/wt-moved" "${B}factory-release" 1 --yes >/dev/null 2>&1
check "after WORKTREE_ROOT changes, release still finds and removes it" '[ ! -e "$WTD/feat-1" ] && ! git worktree list | grep -q "feat-1"'

echo "== protected path -> parked, no PR"
setup; run protected
check "exit 6" '[ "$RC" -eq 6 ]'
check "issue -> needs-info with reason" '[ "$(labels_of 1)" = "factory:needs-info" ] && grep -q "protected" "$FAKE_GH_DIR/comments/1.md"'
check "no PR" '[ ! -e "$FAKE_GH_DIR/prs/body.md" ]'
check "worktree kept for inspection" '[ -d $WTD/feat-1 ]'
check "context folder hides itself from git (no .git/info/exclude needed)" '[ -f $WTD/feat-1/.factory-context/.gitignore ] && [ -z "$(git -C $WTD/feat-1 status --porcelain)" ]'

echo "== diff over the line limit -> parked"
setup; run big
check "exit 6, needs-info, size named" '[ "$RC" -eq 6 ] && [ "$(labels_of 1)" = "factory:needs-info" ] && grep -q "lines of code (tests and files deleted whole not counted); the limit is 400" "$FAKE_GH_DIR/comments/1.md"'

echo "== files deleted whole are counted apart (MAX_DELETED_LINES)"
with_legacy() { # a 300-line module on main that the change deletes
  seq 1 300 | sed 's/^/\/\/ legacy line /' > src/legacy.js
  git add src/legacy.js && git commit -q -m "legacy module" && git push -q origin main
}
setup; with_legacy; echo 'MAX_CHANGED_LINES=50' >> "$ST/config.conf"
run delete-legacy
check "a 300-line file deleted whole does not count toward MAX_CHANGED_LINES" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = "factory:awaiting-review" ]'
check "the diff shows the deleted file apart" 'jq -r .diff "$(last_run_dir)/run.json" | grep -q "1 file(s) deleted -300" && jq -r ".[-1].body" "$FAKE_GH_DIR/prs.json" | grep -q "1 file(s) deleted -300"'
check "run.json records the limit; the agent is told it" 'jq -e ".config.MAX_DELETED_LINES == 2000" "$(last_run_dir)/run.json" >/dev/null && grep -q "under 2000" "$FAKE_CLAUDE_DIR/implementer-1.prompt"'
setup; with_legacy; echo 'MAX_DELETED_LINES=100' >> "$ST/config.conf"
run delete-legacy
check "over MAX_DELETED_LINES -> parked with its own reason" '[ "$RC" -eq 6 ] && grep -q "deletes 1 file(s) with 300 lines; the limit for files deleted whole is 100" "$FAKE_GH_DIR/comments/1.md" && [ "$(jq -r .reason_category "$(last_run_dir)/run.json")" = "check:deleted_too_large" ]'

echo "== dead code outside the spec: left in place, never a reason to reject"
setup; run good
check "the implementer leaves unused code the spec does not remove, and lists it" 'grep -q "removed only if the spec or the plan says so" "$FAKE_CLAUDE_DIR/implementer-1.prompt" && grep -q "Left in place (outside the spec):" "$FAKE_CLAUDE_DIR/implementer-1.prompt"'
check "the verifier never rejects for work the spec does not ask for" 'grep -q "Never reject for work the" "$FAKE_CLAUDE_DIR/verifier-1.prompt" && grep -q "follow-up" "$FAKE_CLAUDE_DIR/verifier-1.prompt"'

echo "== code and tests are counted apart; generated snapshots are not counted"
setup; run test-heavy
check "300 lines of code + 500 of tests: within both limits, PR opened" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = "factory:awaiting-review" ] && jq -r .diff "$(last_run_dir)/run.json" | grep -q "code +30[0-9]/-[0-9]*, tests +50[0-9]"'
setup; run big-tests
check "tests over MAX_TEST_LINES -> parked with their own reason" '[ "$RC" -eq 6 ] && grep -q "The tests are .* the limit is 800" "$FAKE_GH_DIR/comments/1.md" && [ "$(jq -r .reason_category "$(last_run_dir)/run.json")" = "check:test_diff_too_large" ]'
setup; run snapshot
check "a 3000-line snapshot is not counted" '[ "$RC" -eq 0 ] && jq -r .diff "$(last_run_dir)/run.json" | grep -q "1 generated or binary file(s) not counted"'
check "the agent is told both limits" 'grep -q "under 400 changed lines of code and 800 lines of" "$FAKE_CLAUDE_DIR/implementer-1.prompt"'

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
check "nothing claimed" '! remote_has factory/feat-1 && [ ! -e "$FAKE_CLAUDE_DIR/implementer.count" ]'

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
for i in 1 2 3 4 5 6 7 8; do
  jq --argjson n $((i + 10)) '. + [{number: $n, title: "x", body: "", author: {login: "me"}, editor: null, state: "OPEN",
     labels: [{name: "factory:awaiting-review"}], url: "u", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z"}]' \
     "$FAKE_GH_DIR/issues.json" > "$W/i" && mv "$W/i" "$FAKE_GH_DIR/issues.json"
done
run good
check "exit 3, nothing claimed" '[ "$RC" -eq 3 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && ! remote_has factory/feat-1'

echo "== someone else holds the claim"
setup
git push -q origin main:refs/heads/factory/feat-1
run good
check "exit 4, labels untouched, no local leftovers" '[ "$RC" -eq 4 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && ! git show-ref --quiet refs/heads/factory/feat-1'

echo "== base branch not green -> stops before claiming"
BASELINE=full setup
printf 'function add(a, b) { return a - b; }\nmodule.exports = { add };\n' > src/math.js
git commit -q -am "break main"; git push -q origin main
run good
check "exit 5, no claim, local cleaned" '[ "$RC" -eq 5 ] && ! remote_has factory/feat-1 && [ ! -e $WTD/feat-1 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ]'

echo "== setup leaves files behind -> stops before claiming"
setup
git rm -q --cached package-lock.json; rm package-lock.json; git commit -q -m "drop lockfile"; git push -q origin main
run good
check "exit 5, explained, no claim" '[ "$RC" -eq 5 ] && grep -q "Commit the lockfile" <<<"$OUT" && ! remote_has factory/feat-1 && [ "$(labels_of 1)" = "factory:ready-to-implement" ]'

echo "== a new file takes the name of an existing test, but for a capital"
setup; run clash
check "the agent has to take it out, and then it passes" '[ "$RC" -eq 0 ] && jq -c "[.rounds[].categories[]]" "$(last_run_dir)/run.json" | grep -q name_clash && grep -q "there is .test/add.test.js" "$(last_run_dir)"/checks-*.md && ! git ls-tree -r --name-only factory/feat-1 | grep -q Add'

echo "== dry run"
setup; run good --dry-run
check "valid, nothing changed" '[ "$RC" -eq 0 ] && grep -q "dry run: issue is valid" <<<"$OUT" && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && ! remote_has factory/feat-1'

echo "== release"
setup; run protected
"${B}factory-release" 1 --yes >/dev/null 2>&1
check "claim removed, back to ready" '! remote_has factory/feat-1 && [ ! -e $WTD/feat-1 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ]'

finish
