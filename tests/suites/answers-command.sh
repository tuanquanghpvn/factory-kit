#!/usr/bin/env bash
# weight: 342
# covers: src/batch/answer.ts src/batch/words.ts src/batch/source.ts src/commands/batch.ts src/lib/agent-answers.ts bin/factory-batch
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

echo "== answers: factory-batch answer"
setup; export FACTORY_BATCH_POLL=0.3 FAKE_SCENARIO=ask
run ask; C0="$(n_comments 1)"
check "the hand-back names the command and the skill" 'grep -q "factory batch answer 1 \"" "$FAKE_GH_DIR/comments/1.md" && grep -q "/factory:run" "$FAKE_GH_DIR/comments/1.md"'
ans 1 "  "; check "empty: refused, nothing changed" 'unchanged && grep -q "is empty" <<<"$OUT"'
ans 1 "x <!-- factory-park:v1 --> y"; check "a factory marker: refused" 'unchanged && grep -q "factory marker" <<<"$OUT"'
ans 1 "ok" --test-change "src/math.js: x"; check "--test-change on a file that is no test: refused" 'unchanged && grep -q "not a relative test file" <<<"$OUT"'
ans 1 $'Like this:\n~~~\ncode' --test-change "test/add.test.js: x"; check "a code fence left open would hide the --test-change line: refused" 'unchanged && grep -q "code fence" <<<"$OUT"'
ans 1 "Use key AKIAABCDEFGHIJKLMNOP"; check "a key in the text: refused, and not printed" 'unchanged && grep -q "key or token" <<<"$OUT" && ! grep -q AKIAABCDEFGHIJKLMNOP <<<"$OUT"'
ans 1 Half up; check "a text without quotes around it: refused" 'unchanged && grep -q "in quotes" <<<"$OUT"'
ans 1 --file "$W/nope.md"; check "a file that cannot be read: refused" 'unchanged && grep -q "nope.md" <<<"$OUT"'
echo 'ALLOWED_AUTHORS="someone-else"' >> "$ST/config.conf"; ans 1 "ok"; check "an account whose comment would not count: refused" 'unchanged && grep -q ALLOWED_AUTHORS <<<"$OUT"'
sed -i.bak '/someone-else/d' "$ST/config.conf"
mv "$ST/parked/1" "$W/p1"; ans 1 "ok"; check "no saved state here: refused" 'unchanged && grep -q "no saved work" <<<"$OUT"'; mv "$W/p1" "$ST/parked/1"
jq 'map(.state = "CLOSED")' "$FAKE_GH_DIR/issues.json" > "$W/i" && mv "$W/i" "$FAKE_GH_DIR/issues.json"
ans 1 "ok"; check "closed on GitHub: refused" 'unchanged && grep -q "not open" <<<"$OUT"'
jq 'map(.state = "OPEN")' "$FAKE_GH_DIR/issues.json" > "$W/i" && mv "$W/i" "$FAKE_GH_DIR/issues.json"
mkdir "$W/bin"; printf '#!/usr/bin/env bash\ncase "$1 $2" in "issue comment") exit 1 ;; esac\nexec "%s/fake/gh" "$@"\n' "$HERE" > "$W/bin/gh"; chmod +x "$W/bin/gh"
P0="$PATH"; PATH="$W/bin:$PATH"; ans 1 "ok"; PATH="$P0"; check "the comment cannot be posted: the label stays" 'unchanged && grep -q "could not post" <<<"$OUT"'
WORDS='Làm tròn "half up"; not `$(touch '"$W"'/pwned)` or {{TITLE}} $HOME'
: > "$FAKE_GH_DIR/calls.log"; printf '%s' "$WORDS" | "${B}factory-batch" answer 1 --file - > "$W/ans.txt" 2>&1
"${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
BODY="$(jq -r --argjson c "$C0" '.[0].comments[$c].body' "$FAKE_GH_DIR/issues.json")"
check "no batch: it starts one, and the issue ends as a PR" '[ "$(labels_of 1)" = "factory:awaiting-review" ] && grep -q "batch .* started" "$W/ans.txt"'
check "question quoted, words exact, for the issue and the agent" 'grep -q "^> .*half up (recommended)" <<<"$BODY" && [ "$(tail -n 1 <<<"$BODY")" = "$WORDS" ] && grep -Fq "$WORDS" "$(last_run_dir)/guidance.md" && [ ! -e "$W/pwned" ]'
check "comment before label" '[ "$(grep -n "gh issue comment 1" "$FAKE_GH_DIR/calls.log" | head -n 1 | cut -d: -f1)" -lt "$(grep -n "gh issue edit 1 .*add-label factory:ready" "$FAKE_GH_DIR/calls.log" | head -n 1 | cut -d: -f1)" ]'
ans 1 "again"; check "not handed back any more: refused" '[ "$RC" -ne 0 ] && [ "$(labels_of 1)" = "factory:awaiting-review" ]'
ans 100 "again"; check "the number of its pull request means the issue" '[ "$RC" -ne 0 ] && grep -q "#1 is not waiting" <<<"$OUT"'
setup; N2="$(new_feature two)"; N3="$(new_feature three)"; run ask 1
FAKE_SLEEP=60 "${B}factory-batch" start "$N2" "$N3" >/dev/null 2>&1; until_running 1; ans 1 "Half up."
check "a batch runs: first in its queue" '[ "$RC" -eq 0 ] && [ "$(batch_status | jq -c .batch.queued)" = "[1,$N3]" ]'
agents_go; "${B}factory-batch" wait --timeout 120 >/dev/null 2>&1
check "and it ran before the rest" '[ "$(batch_status | jq -c "[.batch.finished[].issue]")" = "[$N2,1,$N3]" ]'
setup; N2="$(new_feature two)"; run ask 1
FAKE_SLEEP=60 "${B}factory-batch" start "$N2" >/dev/null 2>&1; until_running 1; "${B}factory-batch" stop >/dev/null; ans 1 "Half up."
check "the batch is stopping: the answer is kept, the issue stays ready, and it says so" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && grep -q "stays ready" <<<"$OUT"'
agents_go; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
# The worker has looked for work at the limit and found none; the answer comes before it stops.
setup; N2="$(new_feature two)"; N3="$(new_feature three)"; run ask 1; echo MAX_REVIEW=1 >> "$ST/config.conf"; : > "$W/answer-now"
mkdir "$W/bin"; cat > "$W/bin/gh" <<SH
#!/usr/bin/env bash
O="\$("$HERE/fake/gh" "\$@")" || exit 1
case "\$*" in "issue list "*factory:ready-to-implement*)
  if rm "$W/answer-now" 2>/dev/null; then "${B}factory-batch" answer 1 "Half up." > "$W/ans.txt" 2>&1; fi ;; esac
printf '%s\n' "\$O"
SH
chmod +x "$W/bin/gh"
PATH="$W/bin:$PATH" "${B}factory-batch" start "$N2" "$N3" >/dev/null 2>&1; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "answered while the batch decides to stop at the limit: it still runs" 'grep -q "runs next" "$W/ans.txt" && [ "$(batch_status | jq -c "[.batch.finished[].issue, .batch.queued]")" = "[1,[$N2,$N3]]" ] && batch_status | jq -r .batch.halted | grep -q "decisions waiting"'
check "a batch that has ended takes no more answers" '[ -e "$ST/batch/$(cat "$ST/batch/current")/closed" ]'
setup; run ask; mkdir -p "$ST/batch/old" "$ST/batch/worker.lock"; echo old > "$ST/batch/current"; : > "$ST/batch/old/queue"; : > "$ST/batch/old/closed"
sleep 3 & echo $! > "$ST/batch/worker.lock/pid"; ans 1 "Half up."; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "the batch has closed and its worker still exits: a new one runs it" '[ "$RC" -eq 0 ] && [ ! -s "$ST/batch/old/queue" ] && [ "$(batch_status | jq -c "[.batch.finished[].outcome]")" = "[\"pr_opened\"]" ]'
setup; run ask; sleep 3 & jq -n --argjson p $! '{pid: $p}' > "$ST/active/1.json"; ans 1 "Half up."; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "the run that handed it back still ends: waited for, so the batch does not skip the issue" '[ "$RC" -eq 0 ] && [ "$(batch_status | jq -c "[.batch.finished[].outcome]")" = "[\"pr_opened\"]" ]'
setup; run ask; export FAKE_CLAUDE_BROKEN=1; ans 1 "Half up."; unset FAKE_CLAUDE_BROKEN
check "Claude Code does not start: the answer stays on the issue, said so" '[ "$RC" -ne 0 ] && grep -q "Half up\." "$FAKE_GH_DIR/comments/1.md" && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && grep -q "answer is on the issue" <<<"$OUT"'
setup; run ask-test; ans 1 --test-change "test/add.test.js: add now rounds"; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "--test-change alone is an answer" 'jq -r ".[0].comments[1].body" "$FAKE_GH_DIR/issues.json" | grep -Fxq -- "- \`test/add.test.js\`: add now rounds"'
check "and the test may change" '[ "$(labels_of 1)" = "factory:awaiting-review" ] && jq -e ".tests_may_change == [{path: \"test/add.test.js\", reason: \"add now rounds\"}]" "$(last_run_dir)/run.json" >/dev/null'
# Read back as the runner does: a question of several paragraphs with an HTML comment in it, a
# text that starts with a line like the question's, and a file named from another folder.
setup; run ask; jq '.[0].comments[0].body |= sub("- half down"; "\n<!-- a note -->\n\n- half down")' "$FAKE_GH_DIR/issues.json" > "$W/i" && mv "$W/i" "$FAKE_GH_DIR/issues.json"
printf '%s\n' '> - half up (recommended)' '' '  That one; ask ops@example.com. Token: semicolon' '```js' 'f("<b>&amp;")' '```' > src/words.md
export FAKE_CLAUDE_BROKEN=1; (cd src && "${B}factory-batch" answer 1 --file words.md --test-change "test/add.test.js: one: two" >/dev/null 2>&1); unset FAKE_CLAUDE_BROKEN
{ cat src/words.md; printf '\n- `test/add.test.js`: one: two\n'; } > "$W/want.md"
check "read back: the quoted question goes, every byte of the words stays, the test line counts" '(. "$ST/parked/1/state.env"; jq ".[0]" "$FAKE_GH_DIR/issues.json" > "$W/one.json"
  "$HERE/unit/ask" answers "$W/one.json" "$PARKED_RUN" "$PARKED_AT" me | jq -j ".[-1].body" | cmp - "$W/want.md" && "$HERE/unit/ask" answered-tests "$W/one.json" "$PARKED_RUN" "$PARKED_AT" me | jq -e ". == [{path: \"test/add.test.js\", reason: \"one: two\"}]" >/dev/null) && grep -Fxq "> &lt;!-- a note -->" "$FAKE_GH_DIR/comments/1.md"'
setup; make_bug; run bug-blocked 2; ans 2 "ok" --test-change "test/add.test.js: x"
check "an investigation changes no existing test: refused" '[ "$RC" -ne 0 ] && grep -q investigation <<<"$OUT" && [ "$(n_comments 2)" = 1 ]'
export FAKE_SCENARIO=bug-resume; ans 2 "Empty strings are 0."; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "its answer reaches the investigator" '[ "$(labels_of 2)" = "factory:fix-review" ] && grep -q "Empty strings are 0\." "$(last_run_dir)/guidance.md"'
approve 2; run usage-limit 2; C0="$(n_comments 2)"; ans 2 "ok" --test-change "test/add-strings.test.js: x"
check "a locked regression test: refused" '[ "$RC" -ne 0 ] && grep -q locked <<<"$OUT" && [ "$(n_comments 2)" = "$C0" ] && [ "$(labels_of 2)" = "factory:needs-info" ]'
export FAKE_SCENARIO=bug-good; ans 2 "Go on."; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "a fix stopped by the usage limit, without a question, is answered too" '[ "$(labels_of 2)" = "factory:awaiting-review" ] && grep -q "Go on\." "$(last_run_dir)/guidance.md"'
# What can go wrong around the label change and the batch.
setup; run ask; jq '.[0].comments = []' "$FAKE_GH_DIR/issues.json" > "$W/i" && mv "$W/i" "$FAKE_GH_DIR/issues.json"; ans 1 "ok" --test-change "test/add.test.js: x"
check "--test-change without the question on the issue would not count: refused" '[ "$RC" -ne 0 ] && grep -q "question is not on" <<<"$OUT" && [ "$(n_comments 1)" = 0 ] && [ "$(labels_of 1)" = "factory:needs-info" ]'
setup; run ask; sleep 3 & jq -n --argjson p $! '{pid: $p}' > "$ST/active/1.json"
(sleep 1; jq '.[0].state = "CLOSED"' "$FAKE_GH_DIR/issues.json" > "$W/i" && mv "$W/i" "$FAKE_GH_DIR/issues.json") & ans 1 "ok"
check "closed while it waited for the run to end: refused" '[ "$RC" -ne 0 ] && grep -q "not open" <<<"$OUT" && [ "$(n_comments 1)" = 1 ]'
setup; run ask; mkdir "$W/bin"; printf '#!/usr/bin/env bash\ncase "$1 $2" in "issue edit") exit 1 ;; esac\nexec "%s/fake/gh" "$@"\n' "$HERE" > "$W/bin/gh"; chmod +x "$W/bin/gh"
P0="$PATH"; PATH="$W/bin:$PATH"; ans 1 "Half up."; PATH="$P0"
check "the label cannot be changed: the answer is posted, no batch starts, and it says what to do" '[ "$RC" -ne 0 ] && [ "$(n_comments 1)" = 2 ] && [ "$(labels_of 1)" = "factory:needs-info" ] && grep -q "Do not answer again" <<<"$OUT" && [ ! -e "$ST/batch/current" ]'
# The limit is reached between the worker's look and the run's own, and the answer comes just then.
setup; N2="$(new_feature two)"; run ask 1; mkdir "$W/bin"; cat > "$W/bin/gh" <<SH
#!/usr/bin/env bash
case "\$*" in "issue list "*factory:awaiting-review*)
  if ! mkdir "$W/look-1" 2>/dev/null && mkdir "$W/look-2" 2>/dev/null; then
    "${B}factory-batch" answer 1 "Half up." > "$W/ans.txt" 2>&1
    jq -n '[range(90; 99) | {number: ., createdAt: "2026-01-01T00:00:00Z"}]'; exit 0
  fi ;; esac
exec "$HERE/fake/gh" "\$@"
SH
chmod +x "$W/bin/gh"
PATH="$W/bin:$PATH" "${B}factory-batch" start "$N2" >/dev/null 2>&1; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "answered while a run stops at the limit by itself: it still runs" 'grep -q "runs next" "$W/ans.txt" && [ "$(batch_status | jq -c "[.batch.finished[].outcome]")" = "[\"queue_full\",\"pr_opened\"]" ] && [ "$(labels_of 1)" = "factory:awaiting-review" ]'
# The same with two answers: one of them is out of the queue again before that run ends.
setup; N2="$(new_feature two)"; N3="$(new_feature three)"; run ask 1; rm -f "$FAKE_CLAUDE_DIR/implementer.count"; run ask "$N3"; mkdir "$W/bin"; cat > "$W/bin/gh" <<SH
#!/usr/bin/env bash
case "\$*" in "issue list "*factory:awaiting-review*)
  if ! mkdir "$W/look-1" 2>/dev/null && mkdir "$W/look-2" 2>/dev/null; then
    kill -STOP "\$(cat "$ST/batch/worker.lock/pid")"   # both are queued before it takes one
    "${B}factory-batch" answer 1 "Half up." > "$W/ans.txt" 2>&1
    "${B}factory-batch" answer "$N3" "Half up." >> "$W/ans.txt" 2>&1
    kill -CONT "\$(cat "$ST/batch/worker.lock/pid")"
    for _ in \$(seq 1 100); do ! ls "$ST"/batch/*/running/1 "$ST"/batch/*/running/$N3 2>/dev/null | grep -q . || break; sleep 0.1; done
    jq -n '[range(90; 99) | {number: ., createdAt: "2026-01-01T00:00:00Z"}]'; exit 0
  fi ;; esac
exec "$HERE/fake/gh" "\$@"
SH
chmod +x "$W/bin/gh"
PATH="$W/bin:$PATH" FAKE_SLEEP=3 "${B}factory-batch" start --parallel 2 "$N2" >/dev/null 2>&1; "${B}factory-batch" wait --timeout 90 >/dev/null 2>&1
check "two answered, one already taken from the queue: the other still runs" '[ "$(grep -c "runs next" "$W/ans.txt")" = 2 ] && [ "$(batch_status | jq -c "[.batch.finished[].outcome] | sort")" = "[\"pr_opened\",\"pr_opened\",\"queue_full\"]" ] && [ "$(labels_of 1),$(labels_of "$N3")" = "factory:awaiting-review,factory:awaiting-review" ]'
# A batch of every ready issue takes the issue as soon as its label is back, before answer has queued it.
setup; N2="$(new_feature two)"; run ask 1; mkdir "$W/bin"; cat > "$W/bin/gh" <<SH
#!/usr/bin/env bash
case "\$*" in
  "issue edit 1 "*"--add-label factory:ready-to-implement"*)
    "$HERE/fake/gh" "\$@"; : > "$W/labeled"
    for _ in \$(seq 1 100); do [ ! -e "$W/taken" ] || exit 0; sleep 0.1; done; exit 0 ;;
  "issue list "*factory:awaiting-review*) if [ -e "$W/labeled" ] && mkdir "$W/taken" 2>/dev/null; then sleep 3; fi ;;
esac
exec "$HERE/fake/gh" "\$@"
SH
chmod +x "$W/bin/gh"; P0="$PATH"; PATH="$W/bin:$PATH"
FAKE_SLEEP=60 "${B}factory-batch" start --all --parallel 2 >/dev/null 2>&1; until_running 1 7.; ans 1 "Half up."; PATH="$P0"; Q="$(batch_status | jq -c .batch.queued)"
check "the batch took it before answer could queue it: not queued twice, said so" '[ "$RC" -eq 0 ] && [ -e "$W/taken" ] && grep -q "runs already" <<<"$OUT" && [ "$Q" = "[]" ]'
agents_go; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "and it ran once" '[ "$(batch_status | jq -c "[.batch.finished[] | select(.issue == 1) | .outcome]")" = "[\"pr_opened\"]" ]'
# Another batch starts while start checks Claude Code.
setup; N2="$(new_feature two)"; run ask 1; : > "$W/race"; mkdir "$W/bin"; cat > "$W/bin/claude" <<SH
#!/usr/bin/env bash
if [ -z "\${FACTORY_ROLE:-}" ] && rm "$W/race" 2>/dev/null; then "${B}factory-batch" start "$N2" > "$W/other.txt" 2>&1 < /dev/null; fi
exec "$HERE/fake/claude" "\$@"
SH
chmod +x "$W/bin/claude"; P0="$PATH"; PATH="$W/bin:$PATH"; export FAKE_SLEEP=60; ans 1 "Half up."; unset FAKE_SLEEP; PATH="$P0"
check "another batch was faster: start says that its own did not run, and the answer goes to the other" '[ "$RC" -eq 0 ] && grep -q "started: issues $N2" "$W/other.txt" && grep -q "did not run" <<<"$OUT" && ! grep -q "started: issues" <<<"$OUT" && grep -q "runs next, in batch $(cat "$ST/batch/current")" <<<"$OUT"'
agents_go; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "which runs it" '[ "$(batch_status | jq -c "[.batch.finished[].issue]")" = "[$N2,1]" ] && [ "$(labels_of 1)" = "factory:awaiting-review" ]'
unset FACTORY_BATCH_POLL

finish
