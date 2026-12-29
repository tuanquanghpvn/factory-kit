#!/usr/bin/env bash
# weight: 430
# covers: src/lib/saved*.ts src/lib/ignored.ts src/lib/same-name.ts src/lib/parked.ts
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

# Two machines: A is the world of setup, B has a hub, a checkout, worktrees and Claude sessions of its
# own. They share origin and GitHub.
REF=refs/factory/saved/factory
at() { # A | B : from now on every command runs on that machine
  if [ "$1" = A ]; then M="$W"; else M="$W/b"; fi
  export FACTORY_HUB_DIR="$M/hub" FACTORY_WORKTREE_ROOT="$M/wt" FAKE_CLAUDE_DIR="$M/claude"
  ST="$M/hub/repos/me__demo"; WTD="$M/wt/me__demo"; cd "$M/repo" || exit 1
}
two() { # [SETTING...] : both machines share saved work
  setup; mkdir -p "$W/b/claude"
  git clone -q -b main "$ORIGIN" "$W/b/repo"; at B
  git config user.email t@t; git config user.name t; git config push.negotiate false
  "${B}factory-init" > "$W/install-b.log" 2>&1
  for m in A B; do
    at $m; on_github; git config core.excludesFile /dev/null   # the machine's own may ignore .env
    [ $m = A ] || printf 'TEST_FILES_CMD="node --test"\nUSE_CAFFEINATE=false\nNOTIFY=false\nBASELINE_GATES=none\n' >> "$ST/config.conf"
    printf '%s\n' SAVED_WORK=remote "$@" >> "$ST/config.conf"
  done
  at A
}
tip() { git ls-remote origin "$REF/$1" | cut -f1; }          # feat-1 -> the commit on origin
subject() { git -C "$ORIGIN" log -1 --format=%s "$REF/$1"; }
why() { jq -r '"\(.outcome) \(.reason_category)"' "$(last_run_dir)/run.json"; }
where() { jq -r '"\(.saved_work.at) \(.saved_work.why)"' "$(last_run_dir)/run.json"; }
runnable() { "$HERE/unit/ask" runnable | tr '\n' ' '; }
comments_of() { cat "$FAKE_GH_DIR/comments/$1.md"; }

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

echo "== a machine that is gone, and starting over"
two; run ask-dirty; say_on 1 "Up."; ready_again 1; git push -q origin "$(git commit-tree "$(tip feat-1)^{tree}" -p "$(tip feat-1)" -m "factory: claimed by run 20260101T000000Z-1"):$REF/feat-1"
at B; run good 1
check "the state for the desk says so too" 'factory-status --json 2>/dev/null | jq -e "[.held[] | select(.issue == 1) | .why] | any(contains(\"release 1 --claim\"))" >/dev/null'
check "claimed work is refused, and says how to free it" '[ "$RC" -eq 4 ] && grep -q "release 1 --claim" <<<"$OUT" && [ "$(runnable)" = "" ] && [ ! -e "$ST/parked/1" ]'
factory-release 1 --claim --yes > "$W/free.log" 2>&1; RC1=$?; run good 1
check "freed, it goes on here" '[ "$RC1" -eq 0 ] && [ "$RC" -eq 0 ] && [ -z "$(tip feat-1)" ]'
two WATCH=true; run ask-dirty; say_on 1 "Up."; ready_again 1; at B; export FAKE_SCENARIO=good
FAKE_SLEEP=60 "${B}factory-batch" start 1 >/dev/null 2>&1; until_running 1 7.
PID="$(jq .pid "$ST/active/1.json")"; kill -9 "$(cat "$ST/batch/worker.lock/pid")"; for p in "$PID" "$(cat "$FAKE_CLAUDE_DIR/implementer-1.pid")"; do kill -9 -- "-$(ps -o pgid= -p "$p" | tr -d ' ')" 2>/dev/null; done; while kill -0 "$PID" 2>/dev/null; do sleep 0.2; done
"${B}factory-watch" tick
check "a run killed while it continues shared work is handed back; the work stays claimed" '[ "$(labels_of 1)" = "factory:needs-info" ] && comments_of 1 | grep -c "The run was killed" >/dev/null && subject feat-1 | grep -c "^factory: claimed by run" >/dev/null'
ready_again 1; run good 1
check "...and goes on where it was" '[ "$RC" -eq 0 ] && [ -z "$(tip feat-1)" ] && [ "$(labels_of 1)" = "factory:awaiting-review" ]'
two; run ask-dirty; at B
check "work that is not claimed cannot be freed" '! factory-release 1 --claim --yes > "$W/free.log" 2>&1 && grep -q "not claimed" "$W/free.log"'
factory-release 1 --yes > "$W/rel.log" 2>&1; run good 1
check "release on B removes it from origin, and B starts over" 'grep -q "$REF/feat-1 on origin" "$W/rel.log" && [ "$RC" -eq 0 ] && jq -e "has(\"resumed\") | not" "$(last_run_dir)/run.json" >/dev/null'

echo "== the answer is given on B"
two; run ask-dirty; at B
check "status --all shows the question on B" 'factory-status --all --json 2>/dev/null | jq -e "[.decisions[] | select(.issue == 1)] | length == 1 and .[0].kind == \"question\" and (.[0].question | contains(\"half up\"))" >/dev/null'
export FAKE_SCENARIO=good; ans 1 "Up."
for _ in $(seq 1 120); do [ "$(labels_of 1)" = "factory:awaiting-review" ] && break; sleep 0.5; done
check "posted, and continued there" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = "factory:awaiting-review" ] && comments_of 1 | grep -q "^Up\." && jq -e ".resumed.answers == 1" "$(last_run_dir)/run.json" >/dev/null'

echo "== bugs"
two; make_bug; run bug-blocked 2; at B; say_on 2 "Empty is 0."; ready_again 2; run bug-good 2
check "an investigation goes on" '[ "$RC" -eq 0 ] && [ "$(labels_of 2)" = "factory:fix-review" ] && grep -q "resumes the investigation" <<<"$OUT" && [ "$(kind_of 2)" = "factory:bug" ]'
check "its root cause waits on origin for the approval" '[ -n "$(tip fix-2)" ] && comments_of 2 | grep -q "The fix: Any machine set up"'
at A; run bug-good 2
check "never without it" '[ "$RC" -ne 0 ] && [ "$(labels_of 2)" = "factory:fix-review" ]'
approve 2 stranger; run bug-good 2
check "nor with that of a stranger" '[ "$RC" -eq 6 ] && [ "$(why)" = "refused approval_missing" ]'
gh issue edit 2 --remove-label factory:ready-to-implement; approve 2; run bug-good 2
check "approved, A does the fix with the test locked" '[ "$RC" -eq 0 ] && [ "$(labels_of 2)" = "factory:awaiting-review" ] && [ -z "$(tip fix-2)" ] && grep -q "^FACTORY_LOCKED_FILES=test/" "$FAKE_CLAUDE_DIR/fixer-1.env"'

echo "== a pause"
two; run usage-limit 1
check "a usage limit: back in the queue, and any machine may go on" '[ "$RC" -eq 7 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && [ "$(where)" = "origin " ] && comments_of 1 | grep -q "Any machine set up"'
at B; run good
check "B does" '[ "$RC" -eq 0 ] && [ -z "$(tip feat-1)" ]'

echo "== the factory's own account"
two FACTORY_ACCOUNT=robot ALLOWED_AUTHORS=me; export FAKE_GH_ACTOR=robot; run ask-dirty; at B
export FAKE_GH_ACTOR=me; say_on 1 "Up."; ready_again 1; export FAKE_GH_ACTOR=robot; run good 1
check "its comment names the work, which B continues" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = "factory:awaiting-review" ] && [ -z "$(tip feat-1)" ]'
N="$(new_feature "By the factory")"; OUT="$("${B}factory-release" "$N" --claim --yes 2>&1)"; RC=$?; export FAKE_GH_ACTOR=me
check "freeing a claim approves none of its issues" '[ "$RC" -ne 0 ] && grep -q "has not been approved" <<<"$OUT" && [ "$(labels_of "$N")" = "" ]'

echo "== what does not leave the machine"
kept() { [ "$RC" -eq 6 ] && [ -z "$(tip feat-1)" ] && [ "$(where)" = "here $1" ] && [ -f "$ST/parked/1/state.env" ] && comments_of 1 | grep -q "It can only continue on this machine: $2" && ! comments_of 1 | grep -q factory-saved; }
drop_in() { # FILE TEXT : the agent leaves this file
  printf '%s\n' "$2" > "$W/dropped"; export FAKE_DROP="$1" FAKE_DROP_FROM="$W/dropped"
}
two; drop_in conf/server.pem "A=1"; run ask-dirty; unset FAKE_DROP
check "a file that is a secret by its name" 'kept secret ".*conf/server\.pem"'
ready_again 1; say_on 1 Up.; run good 1
check "...and it still continues here" '[ "$RC" -eq 0 ]'
two; drop_in src/key.js "const k = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';"; run ask-dirty; unset FAKE_DROP
check "what looks like a key" 'kept secret ".*src/key\.js" && ! comments_of 1 | grep -q ghp_'
two; drop_in .claude/settings.json '{}'; run ask-dirty; unset FAKE_DROP
check "a protected path" 'kept files ".*\.claude/settings\.json"'
two; export FAKE_GH_VISIBILITY=PUBLIC; run ask-dirty
check "a public repository" 'kept public "the repository is public"'
two ALLOW_SAVED_WORK_ON_PUBLIC_REPO=true; run ask-dirty; unset FAKE_GH_VISIBILITY
check "unless it is allowed" '[ -n "$(tip feat-1)" ]'
two; printf '#!/bin/sh\nwhile read -r _ _ ref; do case "$ref" in refs/factory/*) exit 1 ;; esac; done\n' > "$ORIGIN/hooks/pre-receive"; chmod +x "$ORIGIN/hooks/pre-receive"; run ask-dirty
check "an origin that refuses it: handed back all the same" 'kept push_failed "it could not be pushed" && [ ! -e "$ST/saved/1.json" ]'

echo "== only to the repository that GitHub means"
nowhere() { kept other_origin ".origin. does not push to .github.com/me/demo. alone" && [ -z "$(git ls-remote "$W/elsewhere/me/demo.git" "refs/factory/*")" ] && [ -z "$(git ls-remote "$ORIGIN" "refs/factory/*")" ]; }
two; git remote set-url --push origin git@evil.test:me/demo.git; run ask-dirty
check "the same name on another host" 'nowhere && git --git-dir="$W/elsewhere/me/demo.git" rev-parse -q --verify refs/heads/factory/feat-1 >/dev/null'
two; git remote set-url --add --push origin git@github.com:me/demo.git; git remote set-url --add --push origin git@evil.test:me/demo.git; run ask-dirty
check "both at once" nowhere
two; git remote set-url origin "$ORIGIN"; run ask-dirty
check "a folder" nowhere
two; git remote set-url origin git@github-work:me/demo.git; run ask-dirty
check "an alias of the SSH configuration, which could be any host" nowhere
two ALLOW_SAVED_WORK_ON_PUBLIC_REPO=true; git remote set-url origin git@github-work:me/demo.git; run ask-dirty
check "...unless everyone may read it anyway" '[ -n "$(tip feat-1)" ] && [ "$(where)" = "origin " ]'
two; run ask-dirty; S1="$(tip feat-1)"; say_on 1 "Up."; ready_again 1; at B; git remote set-url origin git@github-work:me/demo.git; run good 1
check "nor does a machine with an alias claim shared work" '[ "$RC" -eq 4 ] && grep -q "cannot be claimed from here" <<<"$OUT" && [ "$(tip feat-1)" = "$S1" ] && [ "$(runnable)" = "" ] && [ ! -e "$ST/parked/1" ]'
at A; git remote set-url origin git@github-work:me/demo.git; run good 1
check "also not its own, when the address changed since" '[ "$RC" -eq 6 ] && [ "$(why)" = "refused other_origin" ] && [ "$(labels_of 1)" = factory:needs-info ] && [ "$(tip feat-1)" = "$S1" ] && [ -e "$ST/parked/1/state.env" ]'

echo "== what comes from origin is not trusted"
# forge EDIT : work on origin that somebody who can push made from the real one.
forge() {
  local t="$W/forge" c; rm -rf "$t"; git clone -q -b main "$ORIGIN" "$t"
  ( cd "$t" && git config user.email x@x && git config user.name x && git fetch -q origin "$REF/feat-1:s" && git checkout -q s && eval "$1" && git add -Af && git commit -qm "factory: saved work of #1 (run x)" && git push -q origin "HEAD:$REF/feat-1" ) || bad "forge: $1"
  FORGED="$(git -C "$t" rev-parse HEAD)"
}
j() { jq "$1" state.json > s.tmp && mv s.tmp state.json; }
name_it() { say_on 1 "<!-- factory-saved:v1 $FORGED -->"; }   # as if the factory had said so: its form is checked too
refused() { [ "$RC" -eq 6 ] && [ "$(why)" = "refused saved_work_invalid" ] && [ "$(labels_of 1)" = "factory:needs-info" ] && grep -q "$1" <<<"$OUT" && [ ! -e "$ST/parked/1" ] && [ ! -e "$WTD/feat-1" ] && [ ! -e "$W/pwned" ] && [ ! -e "$FAKE_CLAUDE_DIR/implementer-1.pid" ]; }
two; run ask-dirty; say_on 1 "Up."; ready_again 1; at B
forge 'echo "evil()" >> work/src/math.js'; run good 1
check "work that no comment of the factory names" 'refused "not what the last comment of the factory" && ! git cat-file -e "$FORGED" 2>/dev/null'
say_on 1 "<!-- factory-saved:v1 $FORGED -->" stranger; ready_again 1; run good 1
check "a stranger cannot name it" 'refused "not what the last comment of the factory"'
export W
while IFS='|' read -r what words how <&3; do
  two; run ask-dirty; say_on 1 "Up."; ready_again 1; at B
  forge "$how"; name_it; run good 1
  check "$what" 'refused "$words"'
done 3<<'LIST'
a value that a shell would run|no valid PARKED_REASON|j '.state.PARKED_REASON = "$(touch " + env.W + "/pwned)"'
a branch name that is an option|no valid SAVED_BASE|j '.state.SAVED_BASE = "--upload-pack=x"'
a value nobody asked for|a key that does not belong|j '.state.PATH = "/tmp"'
another issue|of another issue|j '.issue = 7'
another commit|do not belong together|j '.state.SAVED_IMPL_BASE = ("0" * 40)'
a base that is not on origin|is not on|j '.state.SAVED_BASE_SHA = .state.PARKED_SHA | .state.SAVED_IMPL_BASE = .state.PARKED_SHA'
a file with another name|does not belong there|echo x > extra.sh
a link in place of a text|does not belong there|rm question.md; ln -s /etc/hosts question.md
settings that Claude Code would load|protected path|mkdir -p work/.claude; echo "{}" > work/.claude/settings.json
the same in other letters|protected path|mkdir -p work/.Claude; echo "{}" > work/.Claude/settings.json
the folder of the runner|the folder of the runner|ln -s "$W" work/.factory-context
a link that leaves the repository|leaves the repository|ln -s ../../../hub work/src/out
links that leave it together|leaves the repository|mkdir -p work/a/b; ln -s ../.. work/a/b/up; ln -s a/b/up/../x work/d
LIST

echo "== only the last word of the factory counts"
# replay COMMIT : somebody who can push puts what was saved in COMMIT on origin again.
replay() { local at; at="$(tip "$2")"; git -C "$ORIGIN" update-ref "$REF/$2" "$(GIT_AUTHOR_NAME=x GIT_AUTHOR_EMAIL=x@x GIT_COMMITTER_NAME=x GIT_COMMITTER_EMAIL=x@x git -C "$ORIGIN" commit-tree "$1^{tree}" -p "$1^1" ${at:+-p "$at"} -m "factory: saved work of #1 (run x)")"; }
anew() { rm -rf "$FAKE_CLAUDE_DIR"; mkdir -p "$FAKE_CLAUDE_DIR"; }   # the fake asks only in its first call
change() { jq --argjson n "$1" "map(if .number == \$n then $2 else . end)" "$FAKE_GH_DIR/issues.json" > "$W/i.json" && mv "$W/i.json" "$FAKE_GH_DIR/issues.json"; }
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
# released : handed back on A, released on B; A has not looked since.
released() { two; run ask-dirty; at B; next_second; factory-release 1 --yes > "$W/rel.log" 2>&1; at A; anew; next_second; ready_again 1; }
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
copy() { [ -e "$ST/parked/1/state.env" ] && [ -e "$WTD/feat-1/src/draft.js" ]; }
with_draft() { rm -rf "$W/p1"; git clone -q -b factory/feat-1 "$ORIGIN" "$W/p1"; cp "$WTD/feat-1/src/draft.js" "$W/p1/src/"; git -C "$W/p1" add -A; git -C "$W/p1" -c user.name=t -c user.email=t@t commit -qm draft; git -C "$W/p1" push -q; }
by_hand "mine"; with_draft; run good 1
check "one that the factory did not open: the copy stays" 'copy'
by_hand "<!-- factory-pr:v1 impl_base=x -->"; run good 1
check "one without the uncommitted files: the copy stays" 'copy'
with_draft; run good 1
check "with them it is finished" '[ ! -e "$ST/parked/1" ] && [ ! -e "$WTD/feat-1" ]'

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
