#!/usr/bin/env bash
# weight: 306
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

echo "== answers: a fix and a stacked issue continue too"
setup; make_bug; run bug-good 2; say_on 2 "Keep the change small."; approve 2; run bug-fix-ask 2
check "a blocked fix with commits is saved" '[ "$RC" -eq 6 ] && (. "$ST/parked/2/state.env"; [ "$PARKED_PHASE" = fix ] && . "$ST/bugs/2/state.env" && [ "$SAVED_IMPL_BASE" = "$INVESTIGATED_SHA" ])'
IB="$(. "$ST/parked/2/state.env"; echo "$SAVED_IMPL_BASE")"; H1="$(git rev-parse factory/fix-2)"
ready_again 2; run bug-fix-ask 2
check "ready without an answer: refused on the issue" 'refused_ok 2 no_answer && [ -f "$ST/parked/2/state.env" ] && [ -f "$ST/bugs/2/state.env" ]'
say_on 2 "Yes, zero."; echo x > "$WTD/fix-2/stray.txt"; ready_again 2; run bug-fix-ask 2
check "a worktree changed since the hand-back: refused on the issue" 'refused_ok 2 worktree_changed && [ ! -e "$ST/bugs/2.lock" ]'
rm "$WTD/fix-2/stray.txt"; ready_again 2; run bug-fix-ask 2
check "it resumes with the answer, the regression test still locked" '[ "$RC" -eq 0 ] && grep -q "Yes, zero" "$(last_run_dir)/guidance.md" && grep -q "Should empty strings" "$(last_run_dir)/guidance.md" && grep -q "FACTORY_LOCKED_FILES=test/add-strings.test.js" "$FAKE_CLAUDE_DIR/fixer-2.env" && [ ! -e "$ST/parked/2" ] && [ ! -e "$ST/bugs/2" ]'
check "what steered the fix before it stopped stays in" 'grep -q "Keep the change small" "$(last_run_dir)/guidance.md"'
check "same branch and session, measured from the investigated commit" 'git merge-base --is-ancestor "$H1" factory/fix-2 && grep -q -- "--resume sess-fake" "$FAKE_CLAUDE_DIR/fixer-2.args" && grep -q "impl_base=$IB " "$FAKE_GH_DIR/prs/body.md" && grep -q "PROVE_TEST: status=PROVEN" "$FAKE_GH_DIR/prs/body.md"'
P="$FAKE_CLAUDE_DIR/fixer-2.prompt"
check "the prompt is the resume prompt, with a fix's inputs, method and locked tests" 'grep -q "This continues work" "$P" && grep -q "\.factory-context/bug\.md" "$P" && grep -q "\.factory-context/rootcause\.md" "$P" && grep -q "systematic-debugging" "$P" && grep -q "After three more failed fixes, stop" "$P" && grep -q "Do not modify the locked regression tests .test/add-strings.test.js" "$P" && ! grep -q "{{" "$P"'
setup; make_bug; run bug-good 2; approve 2; run bug-fix-ask 2; say_on 2 "ok"
FAKE_GH_ACTOR=stranger ready_again 2; run bug-fix-ask 2
check "ready by someone not allowed does not approve a fix: refused, said on the issue" 'refused_ok 2 approval_missing && grep -q "by .stranger., who is not in .ALLOWED_AUTHORS., at 20" "$FAKE_GH_DIR/comments/2.md"'
ready_again 2; jq 'map(if .number == 2 then .events[-1].created_at = "2000-01-01T00:00:00Z" else . end)' "$FAKE_GH_DIR/issues.json" > "$W/i" && mv "$W/i" "$FAKE_GH_DIR/issues.json"; run bug-fix-ask 2
check "a label from before the question: refused, with both times" 'refused_ok 2 approval_missing && grep -Eq "by .me. at 2000-01-01T00:00:00Z, before the factory stopped for you \(20[0-9TZ:-]+\)" "$FAKE_GH_DIR/comments/2.md"'
sed -i.bak "s/^INVESTIGATED_AT=.*/INVESTIGATED_AT=2099-01-01T00:00:00Z/" "$ST/bugs/2/state.env"; ready_again 2; run bug-fix-ask 2
check "a clock ahead of GitHub's loses neither the approval nor the answer" '[ "$RC" -eq 0 ] && grep -qx "ok" "$(last_run_dir)/guidance.md"'
stack_setup; run good "$T1"; run pow-ask "$T2"
merge_pr "$(jq -r '.[0].number' "$FAKE_GH_DIR/prs.json")" squash; git push -q origin --delete "factory/feat-$T1"
say_on "$T2" "Go on."; ready_again "$T2"; run pow-ask "$T2"
check "the base branch is gone: the PR opens against the trunk, marker kept" '[ "$RC" -eq 0 ] && [ "$(jq -r ".[-1].baseRefName" "$FAKE_GH_DIR/prs.json")" = main ] && jq -r ".[-1].body" "$FAKE_GH_DIR/prs.json" | grep -q "stacked_on=factory/feat-$T1 "'
check "its description says so" 'jq -r ".[-1].body" "$FAKE_GH_DIR/prs.json" | grep "^\*\*Stacked on " | grep -q "is gone from origin, so this one targets .main."'
"${B}factory-restack" > "$W/rs.txt" 2>&1
check "restack then moves it as usual, and keeps the range of the answers" 'jq -r ".[-1].body" "$FAKE_GH_DIR/prs.json" | grep -Eq "base_sha=$(git rev-parse origin/main) trunk=main stacked_on= answers=[0-9TZ:-]+\.\.[0-9TZ:-]+ locked_tests= -->"'

echo "== answers: verifier, pull request, review rounds, existing tests"
setup; run ask; say_on 1 "Round half up."; ready_again 1; run ask
V="$FAKE_CLAUDE_DIR/verifier-1.prompt"; PRB="$(jq -r '.[0].body' "$FAKE_GH_DIR/prs.json")"
check "the verifier gets questions and answers as binding, not the author's account" 'grep -q "guidance.md" "$V" && grep -q "binding" "$V" && ! grep -q "stopped before rounding" "$V"'
check "it is told that the answers win over spec and plan, and nothing of the hand-back's reason" 'grep -q "The human answered questions" "$V" && grep -q "win over the spec and the plan" "$V" && ! grep -q "handback" "$V"'
check "the PR shows them, and its marker keeps the range" 'grep -q "^## Answered during the run" <<<"$PRB" && grep -q "Round half up\." <<<"$PRB" && grep -Eq "stacked_on= answers=[0-9TZ:-]+\.\.[0-9TZ:-]+ locked_tests= -->" <<<"$PRB"'
next_second; say_on 1 "Unrelated later note."; add_review me comment "Rename the variable."; next_second; request_changes; run ask
check "a review round reads the same answers again, for agent and verifier" '[ "$RC" -eq 0 ] && A="$(last_run_dir)/answers.md" && grep -q "Round half up\." "$A" && ! grep -q "Unrelated later" "$A" && grep -q "answers.md" "$FAKE_CLAUDE_DIR/implementer-3.prompt" && grep -q "answers.md" "$FAKE_CLAUDE_DIR/verifier-2.prompt"'
check "the new description still has them and the range, for the next round" 'E="$FAKE_GH_DIR/prs/body-edit-100.md"; grep -q "Updated after review" "$E" && grep -q "^Round half up\.$" "$E" && grep -q " answers=20" "$E"'
jq 'map(.body |= sub(" answers=[^ ]*"; " answers=.."))' "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"
next_second; add_review me comment "Once more."; next_second; request_changes; run ask
check "a range in the marker that is not two times: logged, and no answers are read" '[ "$RC" -eq 0 ] && grep -q "ignored.*answers=\.\." <<<"$OUT" && [ ! -e "$(last_run_dir)/answers.md" ] && ! grep -q "answers on the issue\|answers\.md" "$FAKE_CLAUDE_DIR/implementer-4.prompt" "$FAKE_CLAUDE_DIR/verifier-3.prompt"'
check "a range needs two full times, the first not after the second" '(. "$KIT_SRC/lib/common.sh"; A=2026-01-01T00:00:00Z; B=2026-01-01T00:00:01Z; valid_answers_range "$A..$B" && valid_answers_range "$A..$A" && for r in "" .. "$A" "$A.." "..$B" "$B..$A" "$A..$B..$B" "2026-01-01..$B" "x$A..$B" "$A..$B "; do ! valid_answers_range "$r" || exit 1; done)'
setup; run api-error; ready_again 1; run good; PRB="$(jq -r '.[0].body' "$FAKE_GH_DIR/prs.json")"
check "continued without an answer: the PR and the verifier are as for any run" '[ "$RC" -eq 0 ] && ! grep -q "Answered during the run" <<<"$PRB" && grep -q "stacked_on= locked_tests= -->" <<<"$PRB" && ! grep -q "The human answered questions" "$FAKE_CLAUDE_DIR/verifier-1.prompt"'
setup; run ask-test
check "the hand-back has the line ready to copy" 'grep -Fxq -- "- \`test/add.test.js\`: add now rounds" "$FAKE_GH_DIR/comments/1.md"'
say_on 1 '- `test/add.test.js`: a first thought'; say_on 1 $'Keep {{TRUNK}}:\n\n\n# as written'
say_on 1 '- `test/add.test.js`: add now rounds'; ready_again 1; run ask-test
check "an existing test named in an answer may change, and shows in the PR" '[ "$RC" -eq 0 ] && [ "$(cat "$FAKE_CLAUDE_DIR/implementer.count")" = 2 ] && jq -r ".[0].body" "$FAKE_GH_DIR/prs.json" | grep -Fq "| \`test/add.test.js\` | modified | add now rounds |" && grep -q "Existing tests the human allowed to change" "$FAKE_CLAUDE_DIR/verifier-1.prompt"'
check "named twice: one entry, with the last reason" 'jq -e ".tests_may_change == [{path: \"test/add.test.js\", reason: \"add now rounds\"}]" "$(last_run_dir)/run.json" >/dev/null'
check "the human's words are in the PR as written: no blank line lost, nothing filled in" 'jq -r ".[0].body" "$FAKE_GH_DIR/prs.json" | grep -A3 -Fx "Keep {{TRUNK}}:" | paste -sd "|" - | grep -Fxq "Keep {{TRUNK}}:|||# as written"'
check "the table says that an answer can be what allowed the test" 'jq -r ".[0].body" "$FAKE_GH_DIR/prs.json" | grep -Fxq "| File | Change | Reason given in the approved issue or an answer of the human on it |"'
rm -rf "$W/share" "$W/share2"; "${B}factory-history" share "$W/share" >/dev/null 2>&1; "${B}factory-history" share "$W/share2" --with-text >/dev/null 2>&1
check "history share keeps the paths of such tests, not the reasons, unless --with-text" 'jq -s -e ".[-1] | .tests_may_change == [{path: \"test/add.test.js\"}] and .tests_changed == [{change: \"modified\", path: \"test/add.test.js\"}]" "$W/share/repos/me__demo/runs.jsonl" >/dev/null && jq -s -e ".[-1] | .tests_may_change[0].reason == \"add now rounds\" and .tests_changed[0].reason == \"add now rounds\"" "$W/share2/repos/me__demo/runs.jsonl" >/dev/null'
next_second; add_review me comment "Rename the variable."; next_second; request_changes; run ask-test
check "the test stays allowed in a review round" '[ "$RC" -eq 0 ] && jq -e "(.rounds | length) == 1 and .tests_may_change[0].reason == \"add now rounds\"" "$(last_run_dir)/run.json" >/dev/null && grep -q "add now rounds" "$FAKE_CLAUDE_DIR/implementer-3.prompt"'
for how in quoted fenced stranger none; do
  setup; run ask-test; say_on 1 "Go on."
  case "$how" in quoted) say_on 1 '> - `test/add.test.js`: x' ;; fenced) say_on 1 $'~~~\n- `test/add.test.js`: x\n~~~' ;; stranger) say_on 1 '- `test/add.test.js`: x' stranger ;; esac
  ready_again 1; run ask-test
  check "not allowed by an answer ($how): the change is fed back" 'jq -e ".rounds[0].categories | index(\"existing_test_changed\")" "$(last_run_dir)/run.json" >/dev/null'
  [ "$how" != fenced ] || check "and the log says that a code fence hides the line" 'grep -q "ignored.*test/add.test.js is in a code fence" <<<"$OUT"'
done
setup; cp test/add.test.js test/old.test.js; git add -A; git commit -qm "another test"; git push -q origin main
tc_issue --test-change "test/add.test.js: the reason in the issue"; run ask-test "$TC_N"
say_on "$TC_N" $'- `test/add.test.js`: another reason\n- `test/old.test.js`: an old case goes\n- `test/nope.test.js`: x\n- `src/math.js`: x'; ready_again "$TC_N"; run ask-test "$TC_N"
check "the issue's own reason stays; a test that does not exist is ignored, and the log says so" '[ "$RC" -eq 0 ] && jq -e ".tests_may_change == [{path: \"test/add.test.js\", reason: \"the reason in the issue\"}, {path: \"test/old.test.js\", reason: \"an old case goes\"}]" "$(last_run_dir)/run.json" >/dev/null && grep -q "ignored.*test/nope.test.js" <<<"$OUT"'
check "both are listed for the agent, one line each" 'grep -Fxq -- "  - \`test/add.test.js\`: the reason in the issue" "$FAKE_CLAUDE_DIR/implementer-2.prompt" && grep -Fxq -- "  - \`test/old.test.js\`: an old case goes" "$FAKE_CLAUDE_DIR/implementer-2.prompt"'
setup; make_bug; run bug-good 2; approve 2; run bug-fix-ask 2
say_on 2 '- `test/add-strings.test.js`: loosen it'; ready_again 2; run bug-good 2
check "a locked regression test stays locked" 'grep -q "ignored.*test/add-strings.test.js" <<<"$OUT" && ! jq -e ".tests_may_change" "$(last_run_dir)/run.json" >/dev/null'
check "the PR keeps who approved the root cause, and since when answers count" '[ "$RC" -eq 0 ] && PRB="$(jq -r ".[0].body" "$FAKE_GH_DIR/prs.json")" && grep -q "^## Root cause (approved by @me)" <<<"$PRB" && grep -Eq " answers=[0-9TZ:-]+\.\.[0-9TZ:-]+ locked_tests=test/add-strings.test.js -->" <<<"$PRB"'
next_second; add_review me comment "Explain the conversion."; next_second; gh issue edit 2 --remove-label factory:awaiting-review --add-label factory:changes-requested; run bug-good 2
check "a review round of a fix names the answers too" '[ "$RC" -eq 0 ] && grep -q "loosen it" "$(last_run_dir)/answers.md" && grep -q "answers\.md" "$(last_run_dir)/fixer-1.prompt.md" && grep -q "win over the bug report" "$(last_run_dir)/verify-1.prompt.md"'
setup; make_bug; run bug-good 2; say_on 2 '- `test/add.test.js`: before the hand-back'; approve 2; run bug-fix-ask-test 2
say_on 2 "Yes, zero."; ready_again 2; run bug-fix-ask-test 2
check "a test named before the first hand-back is guidance, but may not change" '[ "$RC" -eq 6 ] && jq -e "(.rounds[0].categories | index(\"existing_test_changed\")) and .tests_may_change == null" "$(last_run_dir)/run.json" >/dev/null && grep -q "before the hand-back" "$(last_run_dir)/guidance.md"'
check "and the log says that the line is too early" 'grep -q "ignored.*test/add.test.js was named before the first hand-back of the feature or the fix" <<<"$OUT"'
say_on 2 '- `test/add.test.js`: after the hand-back'; ready_again 2; run bug-fix-ask-test 2
check "named after it, the same test may change" '[ "$RC" -eq 0 ] && jq -e ".tests_may_change == [{path: \"test/add.test.js\", reason: \"after the hand-back\"}]" "$(last_run_dir)/run.json" >/dev/null'
fix_review bug-good
check "and still in a review round" '[ "$RC" -eq 0 ] && jq -e ".tests_may_change == [{path: \"test/add.test.js\", reason: \"after the hand-back\"}]" "$(last_run_dir)/run.json" >/dev/null'
jq 'map(.body |= sub(" handed_back=20[^ ]* impl_base="; " handed_back=2 impl_base="))' "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"; fix_review bug-good
check "a marker without a full time of the hand-back allows no test" 'jq -r ".[0].body" "$FAKE_GH_DIR/prs.json" | grep -q " handed_back=2 impl_base=" && jq -e "(.rounds[0].categories | index(\"existing_test_changed\")) and .tests_may_change == null" "$(last_run_dir)/run.json" >/dev/null'
setup; make_bug; run bug-good 2; say_on 2 '- `test/add.test.js`: before the hand-back'; approve 2; run bug-fix-ask 2; say_on 2 "Yes, zero."; ready_again 2; run bug-fix-ask 2; fix_review bug-good
check "a review round does not allow the one named before the hand-back either" '[ "$RC" -eq 0 ] && jq -e ".tests_may_change == null" "$(last_run_dir)/run.json" >/dev/null && grep -q "before the hand-back" "$(last_run_dir)/answers.md"'
cat > "$W/t.json" <<'JSON'
[{"kind":"question","at":"2026-01-01T00:00:01Z","by":"me","body":"An investigation asked, this clock was behind"},
 {"kind":"answer","at":"2026-01-01T00:00:02Z","by":"me","body":"- `test/a.test.js`: early"},
 {"kind":"answer","at":"2026-01-01T00:00:03Z","by":"me","body":"- `test/b.test.js`: same second, before"},
 {"kind":"question","at":"2026-01-01T00:00:03Z","by":"me","body":"- `test/c.test.js`: the agent asks"},
 {"kind":"answer","at":"2026-01-01T00:00:03Z","by":"me","body":"- `test/d.test.js`: yes\r\n````md\r\n```\r\n- `test/e.test.js`: fenced\r\n````\r\n- `test/f.test.js`: after the fence\r\n```\n- `test/g.test.js`: never closed"},
 {"kind":"answer","at":"2026-01-01T00:00:04Z","by":"me","body":"- `test/h.test.js`: another comment\n```x``` is no fence\n- `test/i.test.js`: last"}]
JSON
check "only answers after that hand-back's own question count, outside code fences; without its time none" '(. "$KIT_SRC/lib/common.sh"; TEST_FILE_REGEX="\.test\.js$"; [ "$(answers_test_changes 2026-01-01T00:00:03Z < "$W/t.json" | cut -f1 | tr -d "\n")" = test/d.test.jstest/f.test.jstest/h.test.jstest/i.test.js ] && [ -z "$(answers_test_changes "" < "$W/t.json")" ] && [ -z "$(answers_test_changes 2026-01-01T00:00:05Z < "$W/t.json")" ])'
check "the others are listed as too early or in a fence" '(. "$KIT_SRC/lib/common.sh"; TEST_FILE_REGEX="\.test\.js$"; [ "$(answers_test_changes 2026-01-01T00:00:03Z early < "$W/t.json" | cut -f1 | paste -sd " " -)" = "test/a.test.js test/b.test.js" ] && [ "$(answers_test_changes 2026-01-01T00:00:03Z fenced < "$W/t.json" | cut -f1 | paste -sd " " -)" = "test/e.test.js test/g.test.js" ] && [ "$(answers_test_changes "" early < "$W/t.json" | wc -l | tr -d " ")" = 8 ])'
jq -n '[{kind: "question", at: "x", by: "me", body: "Use ````?"}, {kind: "answer", at: "x", by: "me", body: "fixes #12\n```\n# no heading\n```\n"}]' > "$W/a.json"
check "the PR section has each text in a fence longer than any in it" '(. "$KIT_SRC/lib/common.sh"; [ "$(answers_pr 7 < "$W/a.json")" = "$(printf "%s\n" "**Q:**" "" "\`\`\`\`\`text" "Use \`\`\`\`?" "\`\`\`\`\`" "" "**A** (@me):" "" "\`\`\`\`text" "fixes #12" "\`\`\`" "# no heading" "\`\`\`" "\`\`\`\`")" ])'
cut_ok() { # CHARACTER : a text of 60000 of them between two short ones
  (. "$KIT_SRC/lib/common.sh"; C="$W/cut.md"
   jq -n --arg c "$1" '[{body: "short"}, {body: ($c * 60000)}, {body: "never"}] | map(. + {kind: "answer", at: "x", by: "me"})' | answers_pr 7 > "$C"
   [ "$(wc -c < "$C")" -lt 20200 ] && [ "$(tail -n 1 "$C")" = "_Too long to repeat here in full: the rest is on #7._" ] \
     && grep -qx short "$C" && ! grep -qx never "$C" && [ $(( $(grep -c '^```' "$C") % 2 )) -eq 0 ])
}
check "a long section is cut, its last fence closed, and says where the rest is" 'cut_ok x && [ "$(wc -c < "$W/cut.md")" -gt 19000 ] && cut_ok "\`"'
stack_setup; run ask "$T1"; say_on "$T1" "Half up."; ready_again "$T1"; run ask "$T1"
check "a task contract: the verifier is told that the answers win over its acceptance criteria too" '[ "$RC" -eq 0 ] && grep -q "win over the spec, the plan and the task contract with its acceptance criteria" "$FAKE_CLAUDE_DIR/verifier-1.prompt"'
check "and so is the agent that continues" 'tr "\n" " " < "$FAKE_CLAUDE_DIR/implementer-2.prompt" | tr -s " " | grep -q "win over the other inputs there, the task contract with its acceptance criteria included"'
setup; echo 'BUG_FIX_REVIEW=auto' >> "$ST/config.conf"; make_bug; run bug-fix-ask 2; next_second; say_on 2 "Yes, zero."; ready_again 2; run bug-fix-ask 2
V="$FAKE_CLAUDE_DIR/verifier-1.prompt"
check "auto: investigated and fixed in one run, stopped, answered: it continues" '[ "$RC" -eq 0 ] && [ "$(cat "$FAKE_CLAUDE_DIR/investigator.count")" = 1 ] && [ "$(cat "$FAKE_CLAUDE_DIR/fixer.count")" = 2 ] && grep -q "Yes, zero" "$(last_run_dir)/guidance.md"'
check "auto: an answer is no approval of the root cause, in the PR and for the verifier" 'grep -q "^## Root cause (not reviewed by a human" "$FAKE_GH_DIR/prs/body.md" && grep -q "Root cause report (not reviewed by a human" "$V" && ! grep -q "approved by @" "$FAKE_GH_DIR/prs/body.md" "$V"'
check "auto: the verifier of a fix is told that the answers are binding" 'grep -q "The human answered questions" "$V" && grep -q "win over the bug report" "$V" && ! grep -q "handback" "$V"'
setup; run protected; say_on 1 "I allow .github."; ready_again 1; run protected
check "an answer does not lift protected paths" '[ "$RC" -eq 6 ] && [ "$(jq -r .reason_category "$(last_run_dir)/run.json")" = "check:protected_path" ]'

finish
