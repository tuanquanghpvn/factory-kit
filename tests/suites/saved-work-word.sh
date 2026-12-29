#!/usr/bin/env bash
# weight: 145
# covers: src/lib/saved*.ts src/lib/ignored.ts src/lib/same-name.ts src/lib/parked.ts tests/suites/lib/saved-work.sh src/run/handback.ts src/run/worktree.ts src/run/pick.ts src/commands/release.ts
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/saved-work.sh
. "$(dirname "$0")/lib/saved-work.sh"

echo "== only the last word of the factory counts"
# replay COMMIT : somebody who can push puts what was saved in COMMIT on origin again.
replay() { local at; at="$(tip "$2")"; git -C "$ORIGIN" update-ref "$REF/$2" "$(GIT_AUTHOR_NAME=x GIT_AUTHOR_EMAIL=x@x GIT_COMMITTER_NAME=x GIT_COMMITTER_EMAIL=x@x git -C "$ORIGIN" commit-tree "$1^{tree}" -p "$1^1" ${at:+-p "$at"} -m "factory: saved work of #1 (run x)")"; }
two; run ask-dirty; S1="$(tip feat-1)"; next_second; say_on 1 "Up."; ready_again 1; anew; run ask; next_second; say_on 1 "Up."; ready_again 1
replay "$S1" feat-1; at B; run good 1
check "an older state, which the factory named before" 'refused "not what the last comment of the factory"'
two; make_bug; run bug-good 2; T1="$(tip fix-2)"; next_second; factory-release 2 --yes > "$W/rel.log" 2>&1; run bug-good 2; T2="$(tip fix-2)"; next_second; approve 2
check "two investigations, the second approved" '[ -n "$T1" ] && [ -n "$T2" ] && [ "$(git -C "$ORIGIN" rev-parse "$T1^1")" != "$(git -C "$ORIGIN" rev-parse "$T2^1")" ]'
replay "$T1" fix-2; at B; run bug-good 2
check "the first one is not fixed with that approval" '[ "$RC" -eq 6 ] && [ "$(why)" = "refused saved_work_invalid" ] && [ ! -e "$ST/bugs/2/state.env" ] && [ ! -e "$FAKE_CLAUDE_DIR/fixer-1.pid" ]'
next_second; say_on 2 "<!-- factory-saved:v1 $(tip fix-2) -->"; next_second; gh issue edit 2 --remove-label factory:needs-info; approve 2; run bug-good 2
check "nor when a comment names it: the root cause shown is another" '[ "$RC" -eq 6 ] && [ "$(why)" = "refused approval_missing" ] && grep -q "not the one that the factory last showed" <<<"$OUT" && [ ! -e "$FAKE_CLAUDE_DIR/fixer-1.pid" ]'
two; run ask-dirty; S1="$(tip feat-1)"; next_second; factory-release 1 --yes > "$W/rel.log" 2>&1; replay "$S1" feat-1; at B; run good 1
check "released work does not come back" '[ "$RC" -eq 0 ] && comments_of 1 | grep -c "factory-saved:v1 released" >/dev/null && grep -q "counts for nothing" <<<"$OUT" && [ -z "$(tip feat-1)" ] && jq -e "has(\"resumed\") | not" "$(last_run_dir)/run.json" >/dev/null'
two; run ask-dirty; S1="$(tip feat-1)"; next_second; say_on 1 "Up."; ready_again 1; run good 1; replay "$S1" feat-1; at B; gh issue edit 1 --add-label factory:ready-to-implement; run good 1
check "nor work that is in its pull request" '[ "$RC" -eq 4 ] && comments_of 1 | grep -c "holds this work" >/dev/null && [ -z "$(tip feat-1)" ] && [ ! -e "$ST/parked/1" ]'
two; run ask-dirty; next_second; say_on 1 "Up."; change 1 '.comments[-1].editor = "stranger"'; ready_again 1; at B; run good 1
check "a comment since, edited by someone else" 'refused "was edited by someone outside"'
two; run ask-dirty; next_second; say_on 1 "Up."; change 1 '.deleted = [{createdAt: (now | todate), actor: {login: "stranger"}, deletedCommentAuthor: {login: "me"}}]'; ready_again 1; at B; run good 1
check "a comment since, deleted by someone else" 'refused "deleted a comment of the factory"'
two; run ask-dirty; next_second; say_on 1 "Up."; ready_again 1; anew; drop_in conf/server.pem "A=1"; run ask-dirty; unset FAKE_DROP; next_second; say_on 1 "Up."; ready_again 1; at B; run good 1
check "work that went on, and could not be shared again" '[ "$RC" -eq 4 ] && grep -q "only on the machine that handed it back" <<<"$OUT" && [ ! -e "$ST/parked/1" ]'

echo "== nothing is deleted without proof"
two; run ask-dirty; git push -q origin ":$REF/feat-1"; N="$(new_feature "Another one")"; approve "$N"; run good "$N"
check "a ref that is gone proves nothing: the only copy stays" '[ "$RC" -eq 0 ] && [ -e "$ST/parked/1/state.env" ] && [ -e "$WTD/feat-1/src/draft.js" ] && git show-ref -q --verify refs/heads/factory/feat-1 && grep -q "The copy here stays" <<<"$OUT"'
say_on 1 "Up."; ready_again 1; run good 1
check "...and it continues here" '[ "$RC" -eq 0 ] && jq -e "has(\"resumed\")" "$(last_run_dir)/run.json" >/dev/null'

echo "== another machine, another git"
two; run ask-dirty; next_second; say_on 1 "Up."; ready_again 1; at B; echo draft.js > "$W/ignored"; git config core.excludesFile "$W/ignored"; run ask 1
check "a file that B ignores comes along, and goes on" '[ "$RC" -eq 6 ] && [ "$(where)" = "origin " ] && grep -q "with the uncommitted changes from the saved work" <<<"$OUT" && git -C "$ORIGIN" cat-file -e "$(tip feat-1):work/src/draft.js"'
two; run ask-dirty; S1="$(tip feat-1)"; next_second; say_on 1 "Up."; ready_again 1; at B; echo "src/draft.js filter=up" >> .git/info/attributes; git config filter.up.smudge "tr a-z A-Z"; run good 1
check "files that cannot be restored: refused before the claim, and kept" '[ "$RC" -eq 6 ] && [ "$(why)" = "refused saved_files" ] && [ "$(tip feat-1)" = "$S1" ] && [ ! -e "$WTD/feat-1" ] && [ ! -e "$FAKE_CLAUDE_DIR/implementer-1.pid" ]'

echo "== SAVED_WORK=local"
setup; run ask; GIT_TRACE="$W/trace" factory-release 1 --yes > "$W/rel.log" 2>&1; RC=$?
check "release does not ask origin for saved work, and says nothing of it" '[ "$RC" -eq 0 ] && [ -s "$W/trace" ] && ! grep -q "refs/factory" "$W/trace" && ! comments_of 1 | grep -q "factory-saved"'

echo "== with the steward"
sw SAVED_WORK=remote; on_github; on_main theirs; steward; run conflict-ask
check "its round shares nothing: the pull request has the work" '[ "$RC" -eq 6 ] && [ "$(labels_of 1)" = factory:needs-info ] && [ -z "$(git ls-remote origin "refs/factory/*")" ] && [ ! -e "$ST/parked/1" ] && ! comments_of 1 | grep -q "factory-saved"'
two STEWARD=true; run ask-dirty; S1="$(tip feat-1)"; say_on 1 "Round half up."; ready_again 1
at B; run good; next_second; rm -f "$FAKE_CLAUDE_DIR"/*.count; H1="$(head_of factory/feat-1)"; on_main theirs; BASE="$M"; steward; run good
check "a round on B merges the base into what A began" '[ -n "$S1" ] && [ "$RC" -eq 0 ] && [ "$(jq -r .steward.kind "$(last_run_dir)/run.json")" = conflict ] && [ "$(head_of factory/feat-1)" != "$H1" ] && git -C "$ORIGIN" merge-base --is-ancestor "$BASE" factory/feat-1 && [ -z "$(tip feat-1)" ]'
at A; run good
check "A still sees its work in the pull request, and forgets its copy" '[ ! -e "$ST/parked/1" ] && [ ! -e "$WTD/feat-1" ] && [ "$(labels_of 1)" = "factory:awaiting-review" ]'

finish
