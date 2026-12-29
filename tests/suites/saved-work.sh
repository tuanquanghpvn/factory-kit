#!/usr/bin/env bash
# weight: 110
# covers: src/lib/saved*.ts src/lib/ignored.ts src/lib/same-name.ts src/lib/parked.ts tests/suites/lib/saved-work.sh src/run/handback.ts src/run/worktree.ts src/run/pick.ts
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/saved-work.sh
. "$(dirname "$0")/lib/saved-work.sh"

echo "== by default nothing is shared"
setup; run ask-dirty
check "no ref on origin, no record, the comment as before" '[ "$RC" -eq 6 ] && [ -z "$(git ls-remote origin "refs/factory/*")" ] && [ ! -e "$ST/saved" ] && jq -e "has(\"saved_work\") | not" "$(last_run_dir)/run.json" >/dev/null && ! comments_of 1 | grep -q "factory-saved\|SAVED_WORK"'
setup; mkdir -p .factory; printf 'SAVED_WORK=remote\nALLOW_SAVED_WORK_ON_PUBLIC_REPO=true\n' > .factory/config.conf; git add -A; git commit -qm shared; git push -q origin main; run ask
check "the repository cannot turn it on" '[ "$RC" -eq 6 ] && [ -z "$(git ls-remote origin "refs/factory/*")" ] && grep -q "SAVED_WORK is not a shared setting" <<<"$OUT"'
setup; echo 'SAVED_WORK=everywhere' >> "$ST/config.conf"; run ask
check "another value is told and is local" '[ -z "$(git ls-remote origin "refs/factory/*")" ] && grep -q "SAVED_WORK must be local or remote" <<<"$OUT"'

echo "== handed back on A, answered, continued on B"
two; run ask-dirty
S1="$(tip feat-1)"; H1="$(git rev-parse factory/feat-1)"
check "handed back, with its work on origin" '[ "$RC" -eq 6 ] && [ -n "$S1" ] && [ "$(where)" = "origin " ] && comments_of 1 | grep -q "Any machine set up for this repository" && [ -f "$ST/parked/1/state.env" ]'
check "the uncommitted files are only there, not on a branch" 'git -C "$ORIGIN" cat-file -e "$S1:work/src/draft.js" && [ -z "$(git -C "$ORIGIN" log --branches --format=%h -- src/draft.js)" ] && [ "$(git -C "$ORIGIN" rev-parse "$S1^1")" = "$H1" ] && [ "$(git -C "$WTD/feat-1" status --porcelain)" = "?? src/draft.js" ]'
check "the Claude session does not travel" '! git -C "$ORIGIN" show "$S1:state.json" | grep -q "PARKED_SESSION\|sess-fake"'
say_on 1 "Round half up."; ready_again 1
at B
check "B can run it; a dry run changes nothing" '[ "$(runnable)" = "1 " ] && run good --dry-run && grep -q "saved work on origin would continue here" <<<"$OUT" && [ ! -e "$ST/parked/1" ] && [ "$(tip feat-1)" = "$S1" ]'
export FAKE_SCENARIO=good; FAKE_SLEEP=60 "${B}factory-run" > "$W/b-run.log" 2>&1 & BG=$!
for _ in $(seq 1 120); do [ -e "$FAKE_CLAUDE_DIR/implementer-1.pid" ] && break; sleep 0.25; done
check "claimed by B while it works, by an ordinary push" 'subject feat-1 | grep -q "^factory: claimed by run " && git -C "$ORIGIN" merge-base --is-ancestor "$S1" "$(tip feat-1)" && [ "$(labels_of 1)" = "factory:in-progress" ]'
check "with the uncommitted file, still uncommitted" '[ "$(git -C "$WTD/feat-1" status --porcelain)" = "?? src/draft.js" ] && cmp -s "$WTD/feat-1/src/draft.js" "$W/wt/me__demo/feat-1/src/draft.js"'
at A; gh issue edit 1 --add-label factory:ready-to-implement; run good 1; RCA=$RC; OUTA="$OUT"
check "A, which comes meanwhile, leaves it alone and forgets its copy" '[ "$RCA" -eq 4 ] && [ "$(why)" = "claimed_elsewhere saved_work" ] && grep -q "went on on another machine" <<<"$OUTA" && [ ! -e "$ST/parked/1" ] && [ ! -e "$WTD/feat-1" ] && ! git show-ref -q --verify refs/heads/factory/feat-1 && [ ! -e "$FAKE_CLAUDE_DIR/implementer-2.pid" ]'
gh issue edit 1 --remove-label factory:ready-to-implement
at B; agents_go; wait "$BG"; RC=$?
P="$FAKE_CLAUDE_DIR/implementer-1.prompt"; G="$(last_run_dir)/guidance.md"
check "B opens the pull request with the work of both" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = "factory:awaiting-review" ] && git merge-base --is-ancestor "$H1" "$(git ls-remote origin refs/heads/factory/feat-1 | cut -f1)"'
check "a fresh session, with the answer, the reason and the summary" '! grep -q -- "--resume" "$FAKE_CLAUDE_DIR/implementer-1.args" && grep -q "Round half up\." "$G" && grep -q "with the uncommitted changes it stopped with" "$P" && [ -s "$(last_run_dir)/handback.md" ]'
check "nothing is left on origin or on B" '[ -z "$(tip feat-1)" ] && [ ! -e "$ST/parked/1" ] && [ ! -e "$ST/saved/1.json" ]'

echo "== A comes back after B has finished"
two; run ask-dirty; say_on 1 "Up."; ready_again 1
at B; run good
at A; next_second; add_review me comment "Rename it."; next_second; request_changes; run good 1
check "its old worktree does not stand in the way of the review round" '[ "$RC" -eq 0 ] && grep -q "is finished or was released elsewhere" <<<"$OUT" && [ "$(labels_of 1)" = "factory:awaiting-review" ]'
two; run ask-dirty; say_on 1 "Up."; ready_again 1; echo mine >> "$WTD/feat-1/src/draft.js"
at B; run good
at A; gh issue edit 1 --add-label factory:ready-to-implement; run good 1
check "what a person changed in it since is never deleted" '[ "$RC" -eq 4 ] && grep -q mine "$WTD/feat-1/src/draft.js" && [ -e "$ST/parked/1/state.env" ] && [ "$(runnable)" = "" ] && [ "$(labels_of 1)" = "factory:awaiting-review,factory:ready-to-implement" ]'

echo "== handed back again on B, continued on A"
two; run ask-dirty; say_on 1 "Up."; ready_again 1
at B; run ask; S2="$(tip feat-1)"
check "B hands back with a question of its own" '[ "$RC" -eq 6 ] && [ "$(subject feat-1)" = "factory: saved work of #1 (run $(basename "$(last_run_dir)"))" ]'
RB="$(basename "$(last_run_dir)")"; next_second; say_on 1 "Really up."; ready_again 1
at A; run good
check "A goes on from the state of B, not from its own old one" '[ "$RC" -eq 0 ] && jq -e --arg r "$RB" ".resumed.run == \$r and .resumed.answers == 2" "$(last_run_dir)/run.json" >/dev/null && [ -z "$(tip feat-1)" ]'

echo "== both try at once"
two; run ask-dirty; say_on 1 "Up."; ready_again 1
# A gets as far as its claim, and B claims just before it.
mkdir "$W/bin"; cat > "$W/bin/git" <<SH
#!/usr/bin/env bash
case "\$*" in *"push -q --no-verify origin "*:$REF/feat-1)
  if mkdir "$W/raced" 2>/dev/null; then
    ( export PATH="$PATH" FACTORY_HUB_DIR="$W/b/hub" FACTORY_WORKTREE_ROOT="$W/b/wt" FAKE_CLAUDE_DIR="$W/b/claude" FAKE_SCENARIO=ask; cd "$W/b/repo" && "$KIT_SRC/bin/factory-run" 1 > "$W/b-run.log" 2>&1 )
  fi ;;
esac
exec "$(command -v git)" "\$@"
SH
chmod +x "$W/bin/git"; P0="$PATH"; PATH="$W/bin:$PATH"; run good 1; PATH="$P0"
check "one goes on, the other stops before it writes anything" '[ "$RC" -eq 4 ] && [ "$(why)" = "claimed_elsewhere saved_claim" ] && [ ! -e "$FAKE_CLAUDE_DIR/implementer-2.pid" ] && [ -e "$W/b/claude/implementer-1.pid" ] && [ "$(labels_of 1)" = "factory:needs-info" ]'
check "and nothing was forced: origin has the work of the first" 'subject feat-1 | grep -q "$(basename "$(ls -td "$W/b/hub/repos/me__demo/runs"/* | head -n 1)")"'

finish
