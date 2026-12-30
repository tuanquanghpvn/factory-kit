#!/usr/bin/env bash
# weight: 105
# covers: src/commands/guard.ts hooks/guard.sh src/run/rules.ts src/run/agent.ts src/watch/stop.ts src/code-review/** src/commands/code-review.ts settings/verifier.json tests/suites/lib/reviews.sh
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/reviews.sh
. "$(dirname "$0")/lib/reviews.sh"

echo "== guard: investigator and fixer roles"
setup
# expect_guard / expect_gi EXPECTED ROLE JSON [LOCKED]: compare the hook's exit code
# here, not inside an eval'd "$(...)": bash 3.2 misparses escaped quotes there.
expect_guard() { [ "$(guard "$2" "$3")" = "$1" ]; }
expect_gi() { [ "$(gi "$2" "$3" "${4:-}")" = "$1" ]; }
gi() { printf '%s' "$2" | FACTORY_RUN=1 FACTORY_ROLE="$1" FACTORY_WORKTREE="$PWD" FACTORY_BASE_SHA="$(git rev-parse HEAD)" \
  FACTORY_LOCKED_FILES="${3:-}" bash "$KIT_SRC/hooks/guard.sh" >/dev/null 2>&1; echo $?; }
check "investigator may add a new test" 'expect_gi 0 investigator "{\"tool_name\":\"Write\",\"tool_input\":{\"file_path\":\"$PWD/test/new.test.js\"}}"'
check "investigator may write its report" 'expect_gi 0 investigator "{\"tool_name\":\"Write\",\"tool_input\":{\"file_path\":\"$PWD/.factory-context/rootcause.md\"}}"'
check "investigator may not edit product code" 'expect_gi 2 investigator "{\"tool_name\":\"Edit\",\"tool_input\":{\"file_path\":\"$PWD/src/math.js\"}}"'
check "investigator may not edit the bug report" 'expect_gi 2 investigator "{\"tool_name\":\"Write\",\"tool_input\":{\"file_path\":\"$PWD/.factory-context/bug.md\"}}"'
check "fixer may edit product code" 'expect_gi 0 fixer "{\"tool_name\":\"Edit\",\"tool_input\":{\"file_path\":\"$PWD/src/math.js\"}}" "test/add-strings.test.js"'
check "fixer may not edit a locked regression test" 'expect_gi 2 fixer "{\"tool_name\":\"Edit\",\"tool_input\":{\"file_path\":\"$PWD/test/add-strings.test.js\"}}" "test/add-strings.test.js"'

# More than a pipe holds (64 KB), with the edited file first: grep is done before all is written.
LONG_LIST="test/add-strings.test.js"$'\n'"$(seq -f 'test/generated/a-long-folder-name/case-%05g.test.js' 1 2000)"
check "...also when the list of locked tests is very long" 'expect_gi 2 fixer "{\"tool_name\":\"Edit\",\"tool_input\":{\"file_path\":\"$PWD/test/add-strings.test.js\"}}" "$LONG_LIST"'

echo "== guard hook"
setup
G="$KIT_SRC/hooks/guard.sh"
guard() { # role json -> exit code
  printf '%s' "$2" | FACTORY_RUN=1 FACTORY_ROLE="$1" FACTORY_WORKTREE="$PWD" FACTORY_BASE_SHA="$(git rev-parse HEAD)" \
    bash "$G" >/dev/null 2>&1; echo $?
}
check "inactive outside runs" '[ "$(printf "{}" | bash "$G"; echo $?)" = 0 ]'
check "blocks git push" 'expect_guard 2 implementer "{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"npm test && git push origin x\"}}"'
check "blocks gh" 'expect_guard 2 implementer "{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"gh pr merge 1\"}}"'
check "allows npm test" 'expect_guard 0 implementer "{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"npm test\"}}"'
check "blocks editing an existing test" 'expect_guard 2 implementer "{\"tool_name\":\"Edit\",\"tool_input\":{\"file_path\":\"$PWD/test/add.test.js\"}}"'
gt() { printf '%s' "$2" | FACTORY_RUN=1 FACTORY_ROLE="$1" FACTORY_WORKTREE="$PWD" FACTORY_BASE_SHA="$(git rev-parse HEAD)" \
  FACTORY_TEST_CHANGES="test/add.test.js" bash "$KIT_SRC/hooks/guard.sh" >/dev/null 2>&1; echo $?; }
expect_gt() { [ "$(gt "$2" "$3")" = "$1" ]; }
check "an existing test the issue lists may be edited by the implementer" 'expect_gt 0 implementer "{\"tool_name\":\"Edit\",\"tool_input\":{\"file_path\":\"$PWD/test/add.test.js\"}}"'
check "...and by the fixer" 'expect_gt 0 fixer "{\"tool_name\":\"Edit\",\"tool_input\":{\"file_path\":\"$PWD/test/add.test.js\"}}"'
check "...but not by the investigator, even with the list set" 'expect_gt 2 investigator "{\"tool_name\":\"Edit\",\"tool_input\":{\"file_path\":\"$PWD/test/add.test.js\"}}"'
check "allows a new test file" 'expect_guard 0 implementer "{\"tool_name\":\"Write\",\"tool_input\":{\"file_path\":\"$PWD/test/new.test.js\"}}"'
check "blocks protected path" 'expect_guard 2 implementer "{\"tool_name\":\"Write\",\"tool_input\":{\"file_path\":\".factory/local.conf\"}}"'
check "blocks writes outside the worktree" 'expect_guard 2 implementer "{\"tool_name\":\"Write\",\"tool_input\":{\"file_path\":\"/tmp/x.js\"}}"'
check "blocks .. escapes" 'expect_guard 2 implementer "{\"tool_name\":\"Write\",\"tool_input\":{\"file_path\":\"$PWD/src/../../x.js\"}}"'
check "verifier cannot edit" 'expect_guard 2 verifier "{\"tool_name\":\"Edit\",\"tool_input\":{\"file_path\":\"$PWD/src/math.js\"}}"'
check "allows cleaning the superpowers workspace" 'expect_guard 0 implementer "{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"rm -rf $PWD/.superpowers/sdd/plan\"}}"'
check "blocks rm with .. traversal" 'expect_guard 2 implementer "{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"rm -rf $PWD/.superpowers/sdd/../../src\"}}"'
check "verifier cannot commit" 'expect_guard 2 verifier "{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"git commit -am x\"}}"'

check "a reader (code review of a PR whose code must not run) has no shell" 'expect_guard 2 reader "{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"ls\"}}"'
check "...and cannot write" 'expect_guard 2 reader "{\"tool_name\":\"Write\",\"tool_input\":{\"file_path\":\"$PWD/x.md\"}}"'
check "a reviewer (trusted code review) cannot edit or commit" 'expect_guard 2 reviewer "{\"tool_name\":\"Edit\",\"tool_input\":{\"file_path\":\"$PWD/src/math.js\"}}" && expect_guard 2 reviewer "{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"git commit -am x\"}}" && expect_guard 0 reviewer "{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"npm test\"}}"'

echo "== guard: an agent may delete the files it made"
setup
rm_says() { # COMMAND [ROLE] [CWD] -> allow, none (left to the settings) or blocked
  local o; o="$(jq -n -c --arg c "$1" --arg d "${3:-$PWD}" '{tool_name: "Bash", cwd: $d, tool_input: {command: $c}}' \
    | FACTORY_RUN=1 FACTORY_ROLE="${2:-implementer}" FACTORY_WORKTREE="$PWD" FACTORY_BASE_SHA="$(git rev-parse HEAD)" bash "$KIT_SRC/hooks/guard.sh" 2>/dev/null)" || { echo blocked; return; }
  if [ -z "$o" ]; then echo none; else jq -r .hookSpecificOutput.permissionDecision <<<"$o"; fi
}
all_say() { local want="$1" c got; shift; for c in "$@"; do got="$(rm_says "$c")"; [ "$got" = "$want" ] || { echo "$c: $got"; return 1; }; done; }
CTXD=.factory-context; mkdir -p "$CTXD/scratch" .github/workflows ignored
printf '*\n' > "$CTXD/.gitignore"; printf '*\n' > ignored/.gitignore
echo x | tee "$CTXD/scratch/a.ts" "$CTXD/bug.md" test/tmp.test.js src/tmp.js ignored/secret .github/workflows/new.yml "$W/outside.js" >/dev/null
ln -s "$W" out; ln -s src/math.js link.js
check "scratch files and new files: allowed" 'all_say allow "rm $CTXD/scratch/a.ts" "rm -f test/tmp.test.js src/tmp.js" "rm -- \"$PWD/src/tmp.js\""'
check "...from another folder, by the folder of the call" '[ "$(rm_says "rm tmp.js" implementer "$PWD/src")" = allow ] && [ "$(rm_says "rm math.js" implementer "$PWD/src")" = none ] && [ "$(rm_says "rm src/tmp.js" implementer "$W")" = none ]'
check "...for the investigator and the fixer, not for who only reads" '[ "$(rm_says "rm src/tmp.js" investigator)" = allow ] && [ "$(rm_says "rm src/tmp.js" fixer)" = allow ] && [ "$(rm_says "rm src/tmp.js" verifier)" != allow ] && [ "$(rm_says "rm src/tmp.js" reviewer)" != allow ]'
check "files in git, ignored, protected or approved input: not allowed" 'all_say none "rm src/math.js" "rm src/tmp.js src/math.js" "rm ignored/secret" "rm .github/workflows/new.yml" "rm $CTXD/bug.md" "rm .git/HEAD"'
check "links, folders and files outside: not allowed" 'all_say none "rm link.js" "rm out/outside.js" "rm $W/outside.js" "rm src" "rm missing.js"'
check "more than a plain rm: not allowed" 'all_say none "rm -r src/tmp.js" "rm -rf src" "rm src/*.js" "rm src/tmp.js; ls" "rm src/tmp.js && ls" "rm \$(ls)" "rm ~/x" "rm src/tmp.js > src/math.js" "ls" "$(printf "rm src/tmp.js\nls")"'
git rm -q --cached src/math.js
check "a file of the base stays, also when it was taken out of the index" '[ "$(rm_says "rm src/math.js")" = none ]'

echo "== budgets: MAX_COST_PER_RUN hands a run back"
setup; echo 'MAX_COST_PER_RUN=0.10' >> "$ST/config.conf"
run good
check "over the per-run budget after a call: handed back as budget_exceeded" '[ "$RC" -eq 6 ] && [ "$(labels_of 1)" = "factory:needs-info" ] && [ "$(jq -r .reason_category "$(last_run_dir)/run.json")" = "budget_exceeded" ] && grep -q "MAX_COST_PER_RUN" "$FAKE_GH_DIR/comments/1.md"'
check "...after the first call, not later" '[ "$(cat "$FAKE_CLAUDE_DIR/implementer.count")" = 1 ] && [ ! -e "$FAKE_CLAUDE_DIR/verifier.count" ]'

echo "== budgets: a resumed session reports all it has cost, and a run counts only its own part"
setup; run ask; say_on 1 "Half up."; ready_again 1
echo 'MAX_COST_PER_RUN=0.60' >> "$ST/config.conf"; run ask; RJ="$(last_run_dir)/run.json"
check "the run before is not counted again: under the budget, PR opened" '[ "$RC" -eq 0 ] && grep -q -- "--resume" "$FAKE_CLAUDE_DIR/implementer-2.args" && jq -e ".claude.cost_usd == 0.5 and .claude.calls[0].cost_usd == 0.25 and .claude.calls[0].session_cost_usd == 0.5" "$RJ" >/dev/null'
setup; run ask; F="$(last_run_dir)/run.json"
jq 'del(.claude.calls[].session_cost_usd)' "$F" > "$W/old" && mv "$W/old" "$F"   # as kit 7.0.0 wrote it
say_on 1 "Half up."; ready_again 1; run ask
check "also after a run of an older kit" '[ "$RC" -eq 0 ] && [ "$(jq ".claude.calls[0].cost_usd" "$(last_run_dir)/run.json")" = 0.25 ]'

echo "== Claude usage limit: a feature goes back to the queue, the watch pauses"
setup
run usage-limit
check "exit 7, issue back to ready, branch, worktree and state kept" '[ "$RC" -eq 7 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && remote_has factory/feat-1 && [ -d "$WTD/feat-1" ] && git show-ref --verify --quiet refs/heads/factory/feat-1 && [ "$(. "$ST/parked/1/state.env"; echo "$PARKED_REASON")" = usage_limit ]'
check "the issue says why, when it resets, and that the work is kept" 'C="$FAKE_GH_DIR/comments/1.md"; grep -q "usage limit" "$C" && grep -q "back in the queue" "$C" && grep -q "The work so far is kept" "$C" && grep -q "factory release 1 --to ready" "$C"'
check "the watch is paused until the reset Claude reported" '[ "$(sed -n 1p "$FACTORY_HUB_DIR/watch/paused-until")" = 1999999999 ] && [ "$(jq -r .outcome "$(last_run_dir)/run.json")" = requeued ]'
check "the news: the issue is paused, which is nothing to act on" 'jq -s -e ".[-2] | (.kind == \"started\" and .state == \"paused\" and .what == \"Claude usage limit\" and .title == \"Factory: #1 paused\" and (.next | startswith(\"the loop starts it again around 2033-\")))" "$ST/news.jsonl" >/dev/null'
setup; make_bug; run usage-limit "$BUG_N"
check "a bug keeps its state: handed back, not requeued" '[ "$RC" -eq 7 ] && [ "$(labels_of "$BUG_N")" = "factory:needs-info" ] && [ "$(jq -r .reason_category "$(last_run_dir)/run.json")" = usage_limit ]'
setup
export FAKE_SCENARIO=usage-limit
"${B}factory-batch" start 1 >/dev/null 2>&1; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "a batch stops starting issues at a usage limit" '"${B}factory-batch" status --json | jq -e ".batch.halted | test(\"usage limit\")" >/dev/null'

echo "== notifications to a phone (NOTIFY_WEBHOOK)"
setup
mkdir -p "$W/bin"; cat > "$W/bin/curl" <<'SH'
#!/bin/sh
{ printf 'ARGS:'; for a in "$@"; do printf ' [%s]' "$a"; done; printf '\nBODY:'; cat; printf '\n'; } >> "$FAKE_GH_DIR/curl.log"
SH
chmod +x "$W/bin/curl"; OLDPATH="$PATH"; export PATH="$W/bin:$PATH"
echo 'NOTIFY_WEBHOOK=https://ntfy.sh/factory-test-topic' >> "$ST/config.conf"
run good
check "ntfy: a draft PR is posted with its title and link" 'grep -q "\[Title: Factory: draft PR ready\]" "$FAKE_GH_DIR/curl.log" && grep -q "Click: https://github.com/me/demo/pull/" "$FAKE_GH_DIR/curl.log" && grep -q "BODY:#1 Add mul" "$FAKE_GH_DIR/curl.log"'
export PATH="$OLDPATH"

echo "== code review of a pull request"
setup
export FAKE_SCENARIO=review
add_pr 200 me false "Closes #1"
review 200
check "trusted PR (author allowed, same repository): reviewed in a worktree after the gates ran" '[ "$REVIEW_RC" -eq 0 ] && [ "$(cat "$FAKE_CLAUDE_DIR/reviewer.count")" = 1 ] && grep -q "/review-pr-200$" "$FAKE_CLAUDE_DIR/reviewer-1.cwd" && grep -q "^FACTORY_GATES:" "$RV/gates.log"'
check "...against the approved spec of the issue it closes" 'grep -q "Approved spec of issue #1" "$FAKE_CLAUDE_DIR/reviewer-1.prompt" && grep -qx "spec.md" "$FAKE_CLAUDE_DIR/reviewer-1.ctx" && grep -qx "pr.diff" "$FAKE_CLAUDE_DIR/reviewer-1.ctx"'
check "...and the worktree is removed afterwards" '[ ! -d "$WTD/review-pr-200" ] && ! git worktree list | grep -q review-pr-200'
check "without --post nothing is posted; the review is printed" '[ ! -e "$FAKE_GH_DIR/prs/review-200-1.json" ] && grep -q "^## Factory code review" <<<"$REVIEW_OUT" && grep -q "Needs changes" <<<"$REVIEW_OUT"'
check "review.json: mode, spec, verdict, findings by severity, cost" 'jq -e ".outcome == \"reviewed\" and .posted == false and .mode == \"ran-gates\" and .spec_issue == 1 and .verdict == \"needs_changes\" and .findings == {important: 1, minor: 2} and .claude.cost_usd == 0.25" "$RV/review.json" >/dev/null'
review 200 --post
PJ="$FAKE_GH_DIR/prs/review-200-1.json"
check "posted as a COMMENT review on the PR's commit, never APPROVE or REQUEST_CHANGES" 'jq -e --arg s "$(jq -r "map(select(.number == 200))[0].headRefOid" "$FAKE_GH_DIR/prs.json")" ".event == \"COMMENT\" and .commit_id == \$s" "$PJ" >/dev/null && ! grep -rq "APPROVE\|REQUEST_CHANGES" "$FAKE_GH_DIR/prs/"'
check "inline comments only on lines of the diff; the rest stays in the body" 'jq -e ".comments == [{path: \"src/math.js\", line: 2, side: \"RIGHT\", body: .comments[0].body}]" "$PJ" >/dev/null && jq -r .body "$PJ" | grep -q "src/nope.js:5" && jq -r .body "$PJ" | grep -q "no test for negative numbers"'
check "secrets are scrubbed from everything posted" '! grep -q "ghp_abcdef" "$PJ" && grep -q "REDACTED TOKEN" "$PJ"'
check "the body says what was checked and that it never approves" 'jq -r .body "$PJ" | grep -q "Checked against the approved spec of #1" && jq -r .body "$PJ" | grep -q "never approves"'
FAKE_GH_REVIEW_422=1 review 200 --post
check "inline comments refused (422): the review is posted without them" '[ "$REVIEW_RC" -eq 0 ] && jq -e ".comments == []" "$FAKE_GH_DIR/prs/review-200-2.json" >/dev/null && jq -r .body "$FAKE_GH_DIR/prs/review-200-2.json" | grep -q "src/math.js:2"'
add_pr 201 stranger false ""
review 201 --post
check "someone outside ALLOWED_AUTHORS: read only, nothing run, no repository, no shell" '[ "$REVIEW_RC" -eq 0 ] && [ "$(cat "$FAKE_CLAUDE_DIR/reader.count")" = 1 ] && ! grep -q "^\.git$" "$FAKE_CLAUDE_DIR/reader-1.ls" && grep -qx "code" "$FAKE_CLAUDE_DIR/reader-1.ls" && grep -qx "pr.diff" "$FAKE_CLAUDE_DIR/reader-1.ls" && [ ! -e "$RV/gates.log" ] && jq -e ".permissions.deny | index(\"Bash\")" "$RV/settings.json" >/dev/null'
check "...and the review says why it is read only" 'grep -q "@stranger is not in ALLOWED_AUTHORS" "$FAKE_CLAUDE_DIR/reader-1.prompt" && jq -r .body "$FAKE_GH_DIR/prs/review-201-1.json" | grep -q "read only" && grep -q "No approved spec" "$FAKE_CLAUDE_DIR/reader-1.prompt"'
add_pr 202 me true ""
review 202
check "a fork is read only, even from an allowed author" '[ "$(cat "$FAKE_CLAUDE_DIR/reader.count")" = 2 ] && grep -q "the PR comes from a fork" "$FAKE_CLAUDE_DIR/reader-2.prompt"'
echo 'CODE_REVIEW_RUN_CODE=never' >> "$ST/config.conf"; review 200
check "CODE_REVIEW_RUN_CODE=never makes every review read only" '[ "$(cat "$FAKE_CLAUDE_DIR/reader.count")" = 3 ] && grep -q "CODE_REVIEW_RUN_CODE=never" "$FAKE_CLAUDE_DIR/reader-3.prompt"'
sed -i.bak '/^CODE_REVIEW_RUN_CODE=/d' "$ST/config.conf"
FAKE_SCENARIO=review-nojson review 201
check "a reply without the json block: posted as text, verdict cannot_judge" '[ "$REVIEW_RC" -eq 0 ] && jq -e ".verdict == \"cannot_judge\"" "$RV/review.json" >/dev/null && grep -q "Looks fine to me" <<<"$REVIEW_OUT"'
jq 'map(if .number == 202 then .state = "CLOSED" else . end)' "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"
review 202
check "a PR that is not open is refused (exit 6)" '[ "$REVIEW_RC" -eq 6 ]'
FAKE_SCENARIO=usage-limit review 201 --post
check "a usage limit: exit 7, nothing posted, the watch pauses" '[ "$REVIEW_RC" -eq 7 ] && [ ! -e "$FAKE_GH_DIR/prs/review-201-2.json" ] && [ -f "$FACTORY_HUB_DIR/watch/paused-until" ]'
rm -f "$FACTORY_HUB_DIR/watch/paused-until"
add_pr 203 me false "" factory:ai-review
add_pr 204 stranger false "" factory:ai-review
check "--pending: PRs labeled factory:ai-review by an allowed author only" '[ "$("${B}factory-code-review" --pending | tr "\n" " ")" = "203 " ]'
review 203 --post
check "once the review is posted, it is the turn of a person" 'jq -e "map(select(.number == 203))[0].labels | map(.name) == [\"factory:human-review\"]" "$FAKE_GH_DIR/prs.json" >/dev/null'
FACTORY_KIT_DIR="$KIT_SRC" "$FACTORY_HUB_DIR/bin/factory" > "$W/cmds.txt" 2>&1
check "factory code-review, loop, watch and stop are in the terminal command" 'grep -q "^  code-review " "$W/cmds.txt" && grep -q "^  loop " "$W/cmds.txt" && grep -q "^  watch " "$W/cmds.txt" && grep -q "^  stop " "$W/cmds.txt"'

setup; link_kit; add_pr 200 me false ""; review 200
check "kit reached through a folder with a space: the reviewer may run the gates by the real path, bare or quoted" '[ "$REVIEW_RC" -eq 0 ] && allows "$RV/settings.json" "Bash(bash $KIT_GATES:*)" "Bash(bash \"$KIT_GATES\":*)"'
check "...and its prompt quotes that path" 'grep -Fq "bash \"$KIT_GATES\" full" "$FAKE_CLAUDE_DIR/reviewer-1.prompt"'

finish
