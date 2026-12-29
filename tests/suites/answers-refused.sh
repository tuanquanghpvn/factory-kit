#!/usr/bin/env bash
# weight: 100
# covers: src/run/plan.ts src/run/worktree.ts src/lib/parked.ts src/lib/approval.ts
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

echo "== answers: a resume that cannot go on is refused, and says so"
setup; run ask
check "a hand-back is back to the human" 'jq -e ".back_to_human == true" "$(last_run_dir)/run.json" >/dev/null'
ready_again 1; run ask --dry-run
check "a dry run says it and changes nothing" '[ "$RC" -eq 6 ] && [ "$(jq -r .reason_category "$(last_run_dir)/run.json")" = no_answer ] && jq -e ".back_to_human == null" "$(last_run_dir)/run.json" >/dev/null && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && ! grep -q "factory-resume-refused" "$FAKE_GH_DIR/comments/1.md" && [ ! -e "$ST/parked/1/refused" ]'
run ask
check "agent_blocked, ready but no answer: refused, the state stays" 'refused_ok 1 no_answer && [ -f "$ST/parked/1/state.env" ] && [ "$(cat "$FAKE_CLAUDE_DIR/implementer.count")" = 1 ]'
check "the refusal is next to the state, with its run and reason; no lock is left" 'F="$ST/parked/1/refused"; [ "$(sed -n 1p "$F")" = "$(basename "$(last_run_dir)")" ] && sed 1d "$F" | grep -q "Answer" && [ "$(jq -r .outcome "$(last_run_dir)/run.json")" = refused ] && [ ! -e "$ST/bugs/1.lock" ]'
say_on 1 "Half up." stranger; ready_again 1; run ask
check "an answer by someone not allowed is no answer" 'refused_ok 1 no_answer'
say_on 1 "Half up."; echo x > "$WTD/feat-1/stray.txt"; ready_again 1; run ask
check "a worktree changed since: refused, naming it" 'refused_ok 1 worktree_changed && grep -q "stray.txt" <<<"$OUT" && [ ! -e "$ST/bugs/1.lock" ]'
rm "$WTD/feat-1/stray.txt"; ready_again 1; run ask
check "cleaned up: the earlier answer still counts" '[ "$RC" -eq 0 ]'
setup; run protected; git -C "$WTD/feat-1" rm -rq .github; git -C "$WTD/feat-1" commit -qm "drop ci"; ready_again 1; run good
check "new commits by someone else are refused too" 'refused_ok 1 worktree_changed'
git worktree remove --force "$WTD/feat-1"; ready_again 1; run good
check "also when the worktree is gone: none is made" 'refused_ok 1 worktree_changed && [ ! -e "$WTD/feat-1" ]'
setup; run ask; say_on 1 "Half up."; echo broken > "$(git -C "$WTD/feat-1" rev-parse --git-dir)/index"; ready_again 1; run ask
check "a worktree git cannot read is refused, never passed" 'refused_ok 1 worktree_changed && [ "$(cat "$FAKE_CLAUDE_DIR/implementer.count")" = 1 ]'
check "the label is set before the comment is posted" '[ "$(grep -oE "^gh issue (edit|comment) 1 " "$FAKE_GH_DIR/calls.log" | tail -n 2 | paste -sd, -)" = "gh issue edit 1 ,gh issue comment 1 " ]'
setup; run ask; say_on 1 "Half up."; git -C "$WTD/feat-1" checkout -q -b elsewhere; ready_again 1; run ask
check "the worktree is on another branch at the same commit: refused" 'refused_ok 1 worktree_changed && grep -q "elsewhere" "$ST/parked/1/refused"'
git -C "$WTD/feat-1" checkout -q --detach; ready_again 1; run ask
check "so is a detached one" 'refused_ok 1 worktree_changed && [ "$(cat "$FAKE_CLAUDE_DIR/implementer.count")" = 1 ]'
git worktree remove --force "$WTD/feat-1"; git checkout -q factory/feat-1; ready_again 1; run ask
check "the branch is checked out in the main checkout: refused with git's words, no worktree, no lock" 'refused_ok 1 worktree_changed && grep -q "^fatal: .*factory/feat-1" "$FAKE_GH_DIR/comments/1.md" && grep -q "^fatal: .*factory/feat-1" "$ST/parked/1/refused" && [ ! -e "$WTD/feat-1" ] && [ ! -e "$ST/bugs/1.lock" ]'
git checkout -q main; cp "$ST/config.conf" "$W/config.bak"; ready_again 1
echo 'SETUP_CMD="echo boom; echo api_key=abcdef123456; false"' >> "$ST/config.conf"; run ask
check "setup fails in the worktree made again: the comment has the end of its output, scrubbed" 'refused_ok 1 setup_failed && C="$FAKE_GH_DIR/comments/1.md" && grep -qx "boom" "$C" && ! grep -q "abcdef123456" "$C" "$ST/parked/1/refused" "$(last_run_dir)/run.json" && [ ! -e "$WTD/feat-1" ]'
echo 'SETUP_CMD="echo x > leftover.txt"' >> "$ST/config.conf"; ready_again 1; run ask
check "setup leaves files there: refused, naming them, without advice for a fresh run" 'refused_ok 1 setup_failed && grep -q "leftover.txt" "$ST/parked/1/refused" && ! grep -qi "lockfile" "$ST/parked/1/refused" && [ ! -e "$WTD/feat-1" ]'
cp "$W/config.bak" "$ST/config.conf"; ready_again 1; run ask
check "with the causes gone it continues" '[ "$RC" -eq 0 ]'
setup; echo 'SETUP_CMD="false"' >> "$ST/config.conf"; run good
check "setup fails in a fresh run: exit 5 as before, the issue stays ready" '[ "$RC" -eq 5 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && [ ! -e "$FAKE_GH_DIR/comments/1.md" ]'
setup; run ask; jq 'map(.body |= sub("Add `mul"; "Add `div"))' "$FAKE_GH_DIR/issues.json" > "$W/i" && mv "$W/i" "$FAKE_GH_DIR/issues.json"; ready_again 1; run ask
check "an invalid issue with saved work: the refusal is next to the state" '[ "$RC" -eq 6 ] && [ "$(labels_of 1)" = "factory:needs-info" ] && [ "$(sed -n 1p "$ST/parked/1/refused")" = "$(basename "$(last_run_dir)")" ] && grep -q "hash mismatch" "$ST/parked/1/refused"'
setup; run ask-twice; say_on 1 "Half up."; ready_again 1; run ask-twice; ready_again 1; run ask-twice
check "asked again: the answer to the first question is not enough" 'refused_ok 1 no_answer && [ "$(cat "$FAKE_CLAUDE_DIR/implementer.count")" = 2 ]'
setup; run ask-twice; say_on 1 "Half up."; ready_again 1; run ask-twice
jq 'map(if .number == 1 then .comments[1].createdAt = .comments[2].createdAt else . end)' "$FAKE_GH_DIR/issues.json" > "$W/i" && mv "$W/i" "$FAKE_GH_DIR/issues.json"; ready_again 1; run ask-twice
check "...nor when it was written in the same second as the next question" 'refused_ok 1 no_answer && [ "$(cat "$FAKE_CLAUDE_DIR/implementer.count")" = 2 ]'
say_on 1 "Round 0.5 up too."; ready_again 1; run ask-twice
check "...and an answer after that question continues the work" '[ "$RC" -eq 0 ] && [ "$(cat "$FAKE_CLAUDE_DIR/implementer.count")" = 3 ]'
setup; run api-error; ready_again 1; run good
check "any other reason: ready alone means continue" '[ "$RC" -eq 0 ]'
setup; run ask; say_on 1 "Half up."; git worktree remove --force "$WTD/feat-1"; git branch -qD factory/feat-1; ready_again 1; run ask
check "the branch is gone: refused, points to release" 'refused_ok 1 branch_gone && grep -q "factory release 1" "$FAKE_GH_DIR/comments/1.md"'
setup; run ask; say_on 1 "Half up."; ready_again 1
sed -i.bak "s/^SAVED_HASH=.*/SAVED_HASH=other/" "$ST/parked/1/state.env"; run ask
check "the approved work changed: refused" 'refused_ok 1 content_changed'
setup; mkdir -p "$ST/parked/1"; echo old > "$ST/parked/1/refused"; run ask
check "a new save removes an old refusal" '[ -f "$ST/parked/1/state.env" ] && [ ! -e "$ST/parked/1/refused" ]'
# GitHub does not take the label: the issue is not back with the human.
mkdir "$W/bin"; printf '#!/usr/bin/env bash\ncase "$1 $2 $*" in "issue edit "*needs-info*) exit 1 ;; esac\nexec "%s/fake/gh" "$@"\n' "$HERE" > "$W/bin/gh"; chmod +x "$W/bin/gh"
ready_again 1; P0="$PATH"; PATH="$W/bin:$PATH"; run ask; PATH="$P0"
check "the label could not be set: refused, not back to the human" '[ "$RC" -eq 6 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && jq -e ".reason_category == \"no_answer\" and .back_to_human == null" "$(last_run_dir)/run.json" >/dev/null && [ -f "$ST/parked/1/refused" ]'
setup; jq '.[0].body |= sub("kind: feature"; "kind: other")' "$FAKE_GH_DIR/issues.json" > "$W/i.json"; cp "$W/i.json" "$FAKE_GH_DIR/issues.json"; run good
check "an issue that could not start is back to the human too" '[ "$RC" -eq 6 ] && [ "$(labels_of 1)" = "factory:needs-info" ] && jq -e ".back_to_human == true" "$(last_run_dir)/run.json" >/dev/null'
check "the news: the issue is not valid" 'jq -s -e "last | .state == \"stopped\" and .what == \"the issue is not valid\"" "$ST/news.jsonl" >/dev/null'

finish
