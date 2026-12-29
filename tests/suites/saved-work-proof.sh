#!/usr/bin/env bash
# weight: 105
# covers: src/lib/saved*.ts src/lib/ignored.ts src/lib/same-name.ts src/lib/parked.ts tests/suites/lib/saved-work.sh src/run/handback.ts src/run/worktree.ts src/run/pick.ts
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/saved-work.sh
. "$(dirname "$0")/lib/saved-work.sh"

echo "== only this machine's git ignores it"
two; echo local.cfg > "$W/ignored"; git config core.excludesFile "$W/ignored"; drop_in local.cfg "port=77"; run ask-dirty; unset FAKE_DROP
check "the comment names it, without what is in it, and it is not shared" '[ "$(where)" = "origin " ] && comments_of 1 | grep -q "only the git of this machine ignores it: .local\.cfg." && ! comments_of 1 | grep -q "port=77" && ! git -C "$ORIGIN" cat-file -e "$(tip feat-1):work/local.cfg" 2>/dev/null'
say_on 1 "Up."; ready_again 1; at B; run good; at A; run good 1
check "the copy that has it stays, also when the work is finished elsewhere" '[ "$(cat "$WTD/feat-1/local.cfg")" = "port=77" ] && [ -e "$ST/parked/1/state.env" ] && grep -q "only this machine.s git ignores .local\.cfg." <<<"$OUT"'
rm "$WTD/feat-1/local.cfg"; run good 1
check "...until it is gone" '[ ! -e "$WTD/feat-1" ] && [ ! -e "$ST/parked/1" ]'
two; run ask-dirty; echo later.cfg > "$W/ignored"; git config core.excludesFile "$W/ignored"; echo mine > "$WTD/feat-1/later.cfg"
say_on 1 "Up."; ready_again 1; at B; run good; at A; run good 1
check "the same for one that came after it was shared" '[ "$(cat "$WTD/feat-1/later.cfg")" = mine ] && [ -e "$ST/parked/1/state.env" ]'

echo "== what the factory said was changed"
doubt() { [ "$RC" -eq 6 ] && [ "$(why)" = "refused saved_work_invalid" ] && [ "$(labels_of 1)" = factory:needs-info ] && [ -e "$ST/parked/1/state.env" ] && [ -e "$WTD/feat-1/src/draft.js" ] && [ ! -e "$FAKE_CLAUDE_DIR/implementer-1.pid" ]; }
DEL='.deleted = [{createdAt: (now | todate), actor: {login: "stranger"}, deletedCommentAuthor: {login: "me"}}]'
released; change 1 ".comments |= map(select(.body | contains(\"factory-saved:v1 released\") | not)) | $DEL"; run good 1
check "released, and somebody deleted that comment: it does not go on" 'doubt && grep -q "deleted a comment of the factory" <<<"$OUT"'
released; change 1 ".comments |= map(select(.body | contains(\"factory-saved:v1\") | not)) | $DEL"; run good 1
check "nor when they deleted all of them" 'doubt'
released; change 1 '.comments |= map(if (.body | contains("factory-saved:v1 released")) then .body = "x" | .editor = "stranger" else . end)'; run good 1
check "nor when they edited it" 'doubt && grep -q "was edited by someone outside" <<<"$OUT" && comments_of 1 | grep -q "factory-saved:v1 kept"'
next_second; say_on 1 "Up."; say_on 1 "<!-- factory-saved:v1 kept -->"; ready_again 1; run good 1
check "a person who may says that it goes on" '[ "$RC" -eq 0 ] && jq -e "has(\"resumed\")" "$(last_run_dir)/run.json" >/dev/null'
two; run ask-dirty; next_second; change 1 "$DEL"; ready_again 1; anew; run good 1
check "the same while origin still has it" 'doubt'

echo "== a pull request proves only what it has"
# by_hand BODY : somebody opens one from the branch; its ref is gone, and no comment says why.
by_hand() { two; run ask-dirty; git push -q origin ":$REF/feat-1" factory/feat-1; printf '%s\n' "$1" > "$W/pr.md"; gh pr create --head factory/feat-1 --base main --title x --body-file "$W/pr.md" >/dev/null; }
with_draft() { rm -rf "$W/p1"; git clone -q -b factory/feat-1 "$ORIGIN" "$W/p1"; cp "$WTD/feat-1/src/draft.js" "$W/p1/src/"; git -C "$W/p1" add -A; git -C "$W/p1" -c user.name=t -c user.email=t@t commit -qm draft; git -C "$W/p1" push -q; }
by_hand "mine"; with_draft; run good 1
check "one that the factory did not open: the copy stays" 'copy'
by_hand "<!-- factory-pr:v1 impl_base=x -->"; run good 1
check "one without the uncommitted files: the copy stays" 'copy'
with_draft; run good 1
check "with them it is finished" '[ ! -e "$ST/parked/1" ] && [ ! -e "$WTD/feat-1" ]'

finish
