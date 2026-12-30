#!/usr/bin/env bash
# weight: 60
# covers: src/batch/answer.ts src/batch/worker.ts src/batch/queue.ts src/commands/batch.ts
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

echo "== answers: around the label change and the batch"
export FACTORY_BATCH_POLL=0.3 FAKE_SCENARIO=ask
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
case "\$*" in "issue list "*factory:human-review*)
  if ! mkdir "$W/look-1" 2>/dev/null && mkdir "$W/look-2" 2>/dev/null; then
    "${B}factory-batch" answer 1 "Half up." > "$W/ans.txt" 2>&1
    jq -n '[range(90; 99) | {number: ., createdAt: "2026-01-01T00:00:00Z", labels: [{name: "factory:human-review"}]}]'; exit 0
  fi ;; esac
exec "$HERE/fake/gh" "\$@"
SH
chmod +x "$W/bin/gh"
PATH="$W/bin:$PATH" "${B}factory-batch" start "$N2" >/dev/null 2>&1; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "answered while a run stops at the limit by itself: it still runs" 'grep -q "runs next" "$W/ans.txt" && [ "$(batch_status | jq -c "[.batch.finished[].outcome]")" = "[\"queue_full\",\"pr_opened\"]" ] && [ "$(labels_of 1)" = "factory:human-review" ]'
# The same with two answers: one of them is out of the queue again before that run ends.
setup; N2="$(new_feature two)"; N3="$(new_feature three)"; run ask 1; rm -f "$FAKE_CLAUDE_DIR/implementer.count"; run ask "$N3"; mkdir "$W/bin"; cat > "$W/bin/gh" <<SH
#!/usr/bin/env bash
case "\$*" in "issue list "*factory:human-review*)
  if ! mkdir "$W/look-1" 2>/dev/null && mkdir "$W/look-2" 2>/dev/null; then
    kill -STOP "\$(cat "$ST/batch/worker.lock/pid")"   # both are queued before it takes one
    "${B}factory-batch" answer 1 "Half up." > "$W/ans.txt" 2>&1
    "${B}factory-batch" answer "$N3" "Half up." >> "$W/ans.txt" 2>&1
    kill -CONT "\$(cat "$ST/batch/worker.lock/pid")"
    for _ in \$(seq 1 100); do ! ls "$ST"/batch/*/running/1 "$ST"/batch/*/running/$N3 2>/dev/null | grep -q . || break; sleep 0.1; done
    jq -n '[range(90; 99) | {number: ., createdAt: "2026-01-01T00:00:00Z", labels: [{name: "factory:human-review"}]}]'; exit 0
  fi ;; esac
exec "$HERE/fake/gh" "\$@"
SH
chmod +x "$W/bin/gh"
PATH="$W/bin:$PATH" FAKE_SLEEP=3 "${B}factory-batch" start --parallel 2 "$N2" >/dev/null 2>&1; "${B}factory-batch" wait --timeout 90 >/dev/null 2>&1
check "two answered, one already taken from the queue: the other still runs" '[ "$(grep -c "runs next" "$W/ans.txt")" = 2 ] && [ "$(batch_status | jq -c "[.batch.finished[].outcome] | sort")" = "[\"pr_opened\",\"pr_opened\",\"queue_full\"]" ] && [ "$(labels_of 1),$(labels_of "$N3")" = "factory:human-review,factory:human-review" ]'
# A batch of every ready issue takes the issue as soon as its label is back, before answer has queued it.
setup; N2="$(new_feature two)"; run ask 1; mkdir "$W/bin"; cat > "$W/bin/gh" <<SH
#!/usr/bin/env bash
case "\$*" in
  "issue edit 1 "*"--add-label factory:ready-to-implement"*)
    "$HERE/fake/gh" "\$@"; : > "$W/labeled"
    for _ in \$(seq 1 100); do [ ! -e "$W/taken" ] || exit 0; sleep 0.1; done; exit 0 ;;
  "issue list "*factory:human-review*) if [ -e "$W/labeled" ] && mkdir "$W/taken" 2>/dev/null; then sleep 3; fi ;;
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
check "which runs it" '[ "$(batch_status | jq -c "[.batch.finished[].issue]")" = "[$N2,1]" ] && [ "$(labels_of 1)" = "factory:human-review" ]'
unset FACTORY_BATCH_POLL

finish
