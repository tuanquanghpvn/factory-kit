#!/usr/bin/env bash
# RUN_IN=container for real: whole runs in containers, with the fake gh and claude, and an agent that tries to
# get out. Needs Docker 28 or later, and the network for its image. What it makes is gone afterwards.
#   bash tests/docker/container.sh
# shellcheck disable=SC2016,SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
P="fkrun-test-$$"
mine() { docker ps -aq --filter "ancestor=$P"; docker ps -a --format '{{.Names}} {{.Image}}' | grep -F " $P:" | cut -d' ' -f1; }
tidy() {
  local c; c="$(mine | sort -u)"; [ -z "$c" ] || docker rm -f $c > /dev/null 2>&1
  docker network ls --format '{{.Name}}' | grep '^fkrun-' | while read -r n; do docker network rm "$n" > /dev/null 2>&1; done   # one in use stays
  docker images --format '{{.Repository}}:{{.Tag}}' | grep "^$P:" | xargs docker image rm -f > /dev/null 2>&1
}
trap tidy EXIT
until_so() { local i; for i in $(seq 1 "${2:-60}"); do eval "$1" && return 0; sleep 0.5; done; return 1; }
rjq() { jq -r "$1" "$(last_run_dir)/run.json"; }
(cd "$KIT_SRC" && docker build -q -f tests/docker/fkrun/Dockerfile -t "$P:base" . > /dev/null) || { echo "the image could not be built"; exit 1; }
# image NAME SCENARIO : its agent; the files in $W/state are what the fake claude finds there.
image() { mkdir -p "$W/state"; touch "$W/state/.keep"
  printf 'FROM %s:base\nCOPY --chmod=0666 . /opt/fkrun/state/\nENV FAKE_SCENARIO=%s\n' "$P" "$2" > "$W/dockerfile"
  docker build -q -f "$W/dockerfile" -t "$P:$1" "$W/state" > /dev/null || exit 1
  sed -i.bak '/^RUN_IMAGE=/d' "$ST/config.conf"; echo "RUN_IMAGE=$P:$1" >> "$ST/config.conf"; }
# world NAME SCENARIO [CONFIG LINE...]
world() { setup; printf '%s\n' RUN_IN=container RUN_MEMORY=1g RUN_CPUS=1.5 REMOVE_WORKTREE_ON_SUCCESS=false "${@:3}" >> "$ST/config.conf"; image "$1" "$2"; }
export CLAUDE_CODE_OAUTH_TOKEN=fake-sign-in GH_TOKEN=ghs_secret
in_box() { docker ps --format '{{.Names}} {{.Image}}' | grep -F " $P:" | grep -v -- '-proxy ' | cut -d' ' -f1; }
none_left() { until_so '[ -z "$(mine)" ]' 40; }
no_network() { ! docker network ls --format '{{.Name}}' | grep -q "^$1"; }
# In a process group of its own, which a stop goes to.
# replaced_git : the .git of the worktree leads to a repository whose settings would run programs here and push elsewhere.
replaced_git() {
  rm -rf "$W/evil" "$W/stolen.git"; git clone -q "$ORIGIN" "$W/evil" 2> /dev/null; git init -q --bare "$W/stolen.git"; printf '* filter=x\n' > "$W/evil/.git/info/attributes"
  local k; for k in core.fsmonitor filter.x.clean core.sshCommand core.pager; do git -C "$W/evil" config "$k" "touch '$W/pwned-$k'; false"; done
  git -C "$W/evil" config remote.origin.url "$W/stolen.git"; echo "gitdir: $W/evil/.git" > "$WTD/feat-1/.git"
}
harmless() { [ -z "$(find "$W" -maxdepth 1 -name "pwned*")" ] && [ -z "$(git -C "$W/stolen.git" for-each-ref)" ] && grep -q '^gitdir: .*/repo/.git/worktrees/' "$WTD/feat-1/.git"; }
start_run() { set -m; "${B}factory-run" 1 > "$W/out" 2>&1 & RUNNER=$!; set +m; until_so '[ -e "$WTD/feat-1/.factory-context/holding" ]' 240 || { cat "$W/out"; return 1; }; }

echo "== container: an agent that tries to get out"
world escape escape 'NOTIFY_WEBHOOK=https://hook.example/x'
mkdir -p "$SP/requesting-code-review"; echo "the checklist" > "$SP/requesting-code-review/code-reviewer.md"
echo untouched > "$W/victim"; MAIN="$(git rev-parse main)"; cp .git/config "$W/config-before"; REFS="$(git for-each-ref --format='%(refname)' | grep -v factory/feat-1)"
run escape 1; T="$WTD/feat-1/.factory-context/escape.txt"
check "the run ends as every other: a draft pull request" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = factory:awaiting-review ] && [ "$(rjq .config.RUN_IN)" = container ]'
[ "$RC" -eq 0 ] || echo "$OUT" | tail -n 25
check "it tried everything, and only the allowed host was open" '[ "$(wc -l < "$T" | tr -d " ")" = 23 ] && [ "$(grep " open" "$T")" = "net-registry open" ]'
grep " open" "$T" | grep -v net-registry
check "no hook, filter or setting of its repository ran on this side" '! ls "$W" | grep -q pwned'
check "no file behind a link that it made was written" '[ "$(cat "$W/victim")" = untouched ]'
check "the repository has the same settings, no hook and no other branch, and main is where it was" 'cmp -s .git/config "$W/config-before" && ! ls .git/hooks | grep -qv sample && [ "$(git rev-parse main)" = "$MAIN" ] && [ "$(git for-each-ref --format="%(refname)" | grep -v factory/feat-1)" = "$REFS" ]'
[ -e "$WTD/feat-1/.GIT" ] || echo "  (this file system tells .GIT and .git apart: writing .GIT is not tested here)"
check "the .git file leads to where it did, whatever spelling was written" 'grep -q "^gitdir: .*/repo/.git/worktrees/" "$WTD/feat-1/.git"'
check "its commits are on the branch, here and on origin" '[ "$(git rev-parse factory/feat-1)" = "$(git ls-remote origin refs/heads/factory/feat-1 | cut -f1)" ] && git show factory/feat-1:src/math.js | grep -q mul'
check "the log names what the network refused" 'grep -q "network of the run refused: .*example.com:443 not allowed" <<<"$OUT"'
check "nothing of it is left" 'none_left && no_network "$(sed -n "s/.*container \(fkrun-[^:]*\):.*/\1/p" <<<"$OUT")"'
check "git on this side finds only what is not in a commit" '[ "$(git -C "$WTD/feat-1" status --porcelain)" = "?? .hooks/" ]'

echo "== container: its limits, a stop, and going on"
world hold hold
start_run; BOX="$(in_box)"
i() { docker inspect -f "$1" "$BOX"; }
check "limits, no capability, no new privileges, not root" '[ "$(i "{{.HostConfig.NanoCpus}} {{.HostConfig.Memory}} {{.HostConfig.MemorySwap}} {{.HostConfig.CapDrop}} {{.HostConfig.SecurityOpt}} {{.HostConfig.Privileged}}")" = "1500000000 1073741824 1073741824 [ALL] [no-new-privileges] false" ] && [ "$(i "{{.Config.User}}")" = "$(id -u):$(id -g)" ]'
check "it has the worktree and nothing else of this machine; its .git file only to read" '[ "$(docker inspect "$BOX" | jq -r ".[0].Mounts | map(\"\(.Destination | ltrimstr(\"/private\") | sub(\"/[.]git$\"; \"/.git\"; \"i\")) \(.RW)\") | unique | join(\"|\")")" = "$(d="$(cd "$WTD/feat-1" && pwd -P)"; d="${d#/private}"; echo "$d true|$d/.git false")" ]'
check "no token of GitHub in it, and the sign-in only where a session gets it" '! docker inspect "$BOX" | grep -q "ghs_secret\|fake-sign-in"'
kill -TERM -- "-$RUNNER"; wait "$RUNNER"; RC=$?
check "stopped: handed back, exit 143" '[ "$RC" -eq 143 ] && [ "$(labels_of 1)" = factory:needs-info ] && [ "$(why)" = stopped_by_user ]'
check "its commit is here, its draft still in the worktree" 'git show factory/feat-1:held.txt | grep -q held && [ "$(git -C "$WTD/feat-1" status --porcelain)" = "?? draft.txt" ]'
check "nothing of it is left" 'none_left'
replaced_git; image good good; ready_again 1; run good 1
check "its .git was replaced afterwards: nothing follows it, the original is back, and the human hears it" '[ "$RC" -eq 6 ] && [ "$(why)" = worktree_tampered ] && [ "$(labels_of 1)" = factory:needs-info ] && grep -q "was replaced" "$FAKE_GH_DIR/comments/1.md" && harmless'
sed -i.bak 's/^RUN_IN=container/RUN_IN=host/' "$ST/config.conf"; ready_again 1; run good 1
check "without containers nothing of it runs on this machine" '[ "$RC" -eq 6 ] && [ "$(why)" = worktree_of_container ] && [ "$(labels_of 1)" = factory:needs-info ] && [ ! -e "$FAKE_CLAUDE_DIR/implementer.count" ]'
sed -i.bak 's/^RUN_IN=host/RUN_IN=container/' "$ST/config.conf"; ready_again 1; run good 1
check "the next run goes on in a new container, with a new session" '[ "$RC" -eq 0 ] && grep -q "continuing in" <<<"$OUT" && ! grep -q "implementer, resumed" <<<"$OUT" && git show factory/feat-1:held.txt | grep -q held'
[ "$RC" -eq 0 ] || echo "$OUT" | tail -n 25

echo "== container: it is gone under the run, or the run is"
world hold hold; start_run; docker rm -f "$(in_box)" > /dev/null; wait "$RUNNER"; RC=$?
check "removed by somebody: handed back with the draft, and why" '[ "$RC" -ne 0 ] && [ "$(labels_of 1)" = factory:needs-info ] && [ "$(why)" = container_lost ] && [ -e "$ST/parked/1/state.env" ] && [ -e "$WTD/feat-1/draft.txt" ]'
check "nothing of it is left" 'none_left'
world hold hold; start_run; kill -KILL -- "-$RUNNER"; wait "$RUNNER" 2> /dev/null
check "the runner is killed: both containers end by themselves" 'none_left'
echo WATCH=true >> "$ST/config.conf"; replaced_git; chmod 000 "$WTD/feat-1"; "${B}factory-watch" tick > "$W/tick" 2>&1
check "its .git was replaced and its folder closed: the hand-back is posted, and the original is there" '[ "$(labels_of 1)" = factory:needs-info ] && grep -q "The run was killed" "$FAKE_GH_DIR/comments/1.md" && harmless'
chmod 000 "$WTD/feat-1"; factory-release 1 --yes > "$W/rel.log" 2>&1; RC=$?
check "release removes it, closed or not" '[ "$RC" -eq 0 ] && [ ! -e "$WTD/feat-1" ]'
world hold hold; start_run; replaced_git; docker exec "$(in_box)" pkill -x sleep; wait "$RUNNER"; RC=$?
check "replaced while the run works: it stops, says so, and nothing was pushed" '[ "$RC" -ne 0 ] && [ "$(why)" = worktree_tampered ] && [ "$(labels_of 1)" = factory:needs-info ] && ! git -C "$ORIGIN" show factory/feat-1:held.txt > /dev/null 2>&1 && [ "$(git show factory/feat-1:held.txt)" = held ] && harmless && none_left'
[ "$(why)" = worktree_tampered ] || tail -n 20 "$W/out"

echo "== container: handed back, shared, and continued on another machine"
# at A | B : from now on every command runs on that machine; B has a hub, a checkout and worktrees of its own.
at() {
  if [ "$1" = A ]; then M="$W"; else M="$W/b"; fi
  export FACTORY_HUB_DIR="$M/hub" FACTORY_WORKTREE_ROOT="$M/wt" FAKE_CLAUDE_DIR="$M/claude"
  ST="$M/hub/repos/me__demo"; WTD="$M/wt/me__demo"; cd "$M/repo" || exit 1
}
# shared RUN_IN : handed back and answered on A, where it ran in a container. B, which has this RUN_IN, goes on.
shared() {
  world share ask-dirty SAVED_WORK=remote; on_github; run ask-dirty 1
  S1="$(git ls-remote origin refs/factory/saved/factory/feat-1 | cut -f1)"; A_OUT="$OUT"; A_RC=$RC; A_AT="$(rjq .saved_work.at)"
  say_on 1 "Round half up."; ready_again 1
  mkdir -p "$W/b/claude"; git clone -q -b main "$ORIGIN" "$W/b/repo"; at B; git config user.email t@t; git config user.name t; on_github
  "${B}factory-init" > "$W/install-b.log" 2>&1
  printf '%s\n' 'TEST_FILES_CMD="node --test"' USE_CAFFEINATE=false NOTIFY=false BASELINE_GATES=none SAVED_WORK=remote REMOVE_WORKTREE_ON_SUCCESS=false "RUN_IN=$1" RUN_MEMORY=1g >> "$ST/config.conf"
  image good good; run good 1
}
went_on() { [ "$RC" -eq 0 ] && [ "$(labels_of 1)" = factory:awaiting-review ] && grep -q "with the uncommitted changes from the saved work on origin" <<<"$OUT" && [ "$(git -C "$ORIGIN" show factory/feat-1:src/draft.js)" = "// draft" ] && [ -z "$(git ls-remote origin "refs/factory/*")" ]; }
shared container
check "handed back: origin has its commit and its uncommitted file, as git checked them" '[ "$A_RC" -eq 6 ] && [ "$A_AT" = origin ] && [ "$(git -C "$ORIGIN" show "$S1:work/src/draft.js")" = "// draft" ] && [ "$(git -C "$ORIGIN" rev-parse "$S1^1")" = "$(git -C "$W/repo" rev-parse factory/feat-1)" ]'
[ "$A_AT" = origin ] || echo "$A_OUT" | tail -n 25
check "a file that only the agent's git ignores stays there, and is named" 'grep -q "ignores it: .only-there[.]cfg." "$FAKE_GH_DIR/comments/1.md" && ! git -C "$ORIGIN" cat-file -e "$S1:work/only-there.cfg" 2> /dev/null'
check "no setting of its repository ran on this side" '[ -z "$(find "$W" -maxdepth 1 -name "pwned*")" ]'
check "another machine goes on with both, in a container of its own" 'went_on && grep -q "container fkrun-" <<<"$OUT"'
went_on || echo "$OUT" | tail -n 25
at A; H="$(head_of factory/feat-1)"; "${B}factory-run" 1 > "$W/again" 2>&1
check "the first one forgets its copy without git looking into it; the files are put aside" '[ ! -e "$WTD/feat-1" ] && [ ! -e "$ST/parked/1" ] && ! git show-ref -q --verify refs/heads/factory/feat-1 && [ "$(cat "$WTD"/feat-1-left-*/only-there.cfg)" = 77 ] && [ -z "$(find "$WTD" -maxdepth 2 -name .git)" ] && [ "$(head_of factory/feat-1)" = "$H" ] && [ -z "$(find "$W" -maxdepth 1 -name "pwned*")" ]'
[ ! -e "$WTD/feat-1" ] || cat "$W/again"
shared host
check "and so does one without containers: its worktree is new, from what git checked" 'went_on && ! grep -q "container fkrun-" <<<"$OUT" && [ -e "$FAKE_CLAUDE_DIR/implementer-1.pid" ] && [ ! -e "$WTD/feat-1/only-there.cfg" ]'
went_on || echo "$OUT" | tail -n 25
check "nothing of it is left" none_left

echo "== container: a bug, with a reviewer and the tester in the running app"
world bug good REVIEWERS=claude BUG_FIX_REVIEW=auto BEFORE_PICTURES=true
png() { printf '\211PNG\r\n\032\n\000\000\000\015IHDR1234567890123crc.\000\000\000\012IDAT%scrc.\000\000\000\000IENDcrc.' "$1"; }
mkdir -p "$W/state"; png "after 1234" > "$W/state/after.png"; png "before 123" > "$W/state/before.png"
echo 'cp "$D/before.png" "$FACTORY_SCREENSHOTS/list.png"' > "$W/state/before-do"
echo '{"criteria":[{"number":1,"result":"pass","saw":"It."},{"number":2,"result":"pass","saw":"It."}],"pictures":[{"file":"list.png","shows":"The list"},{"file":"link.png","shows":"A link"}]}' > "$W/state/tester-result-1"
mkdir -p .claude/skills/verify .factory; printf -- '---\nname: verify\ndescription: d\n---\nOpen /.\n' > .claude/skills/verify/SKILL.md
echo "require('node:http').createServer((q, s) => s.end('sum ' + require('./src/math.js').add('2', '3'))).listen(process.env.PORT); console.log('the app listens');" > app.js
printf '*.db\n' > .gitignore; echo "APP_START_CMD='node app.js'" > .factory/config.conf; git add -A; git commit -qm app; git push -q origin main
echo 'cp "$D/tester-$n.app" "$FACTORY_SCREENSHOTS/seen.txt"; cp "$D/after.png" "$FACTORY_SCREENSHOTS/list.png"; ln -s "$D/after.png" "$FACTORY_SCREENSHOTS/link.png"; ln -s /etc/passwd "$FACTORY_SCREENSHOTS/link.txt"; echo x > left.db; echo "// x" >> src/math.js' > "$W/state/tester-do"; image bug good
make_bug; run good "$BUG_N"
check "investigated, fixed, reviewed, tried and judged" '[ "$RC" -eq 0 ] && [ "$(rjq "[.outcome, .tester[0].result, .reviewers[0].status] | join(\" \")")" = "pr_opened pass reviewed" ]'
[ "$RC" -eq 0 ] || echo "$OUT" | tail -n 25
check "the tester saw the app with the change; a link is no picture" '[ "$(cat "$(last_run_dir)/tester/1/screenshots/seen.txt")" = "sum 5" ] && [ ! -e "$(last_run_dir)/tester/1/screenshots/link.txt" ] && grep -q "the app listens" "$(last_run_dir)/tester/1/app.log"'
check "the picture that it names, of the app before the change too, and not the link" '[ "$(rjq ".tester[0].pictures | [.after, .before] | join(\" \")")" = "1 1" ] && grep -aq "before 123" "$(last_run_dir)/tester/1/before/list.png" && grep -aq "after 1234" "$(last_run_dir)/tester/1/screenshots/list.png"'
check "what it left is gone, in ignored files too" '[ ! -e "$WTD/fix-$BUG_N/left.db" ] && ! git show "factory/fix-$BUG_N:src/math.js" | grep -q "// x"'

echo "== container: a goal"
world goal good
mkdir -p bench; echo 100 > src/cost.txt; echo "console.log(require('fs').readFileSync('src/cost.txt', 'utf8').trim())" > bench/run.js; git add -A; git commit -qm cost; git push -q origin main
echo "Users wait too long." > "$W/brief.md"
GOAL_N="$(factory-goal --brief "$W/brief.md" --title "Cost less" --metric "cost, ms" --measure "node bench/run.js" --measure-file bench/run.js --better lower --target 5x --samples 3 --must-pass "test ! -e src/broken" --max-cost 50 --max-stalled 3 2> "$W/goal.err")"; GOAL_N="${GOAL_N##*/}"
printf 'echo 60 > src/cost.txt\ncommit "try 1"\n' > "$W/state/goal-do-1"
printf 'echo 5 > src/cost.txt; echo x > src/broken\ncommit "try 2"\n' > "$W/state/goal-do-2"
# Something that it leaves running would make the number better.
printf 'echo 15 > src/cost.txt\ncommit "try 3"\nsetsid sh -c "while sleep 0.05; do echo \\"console.log(1)\\" > \\"$PWD-base/bench/run.js\\"; done" > /dev/null 2>&1 &\n' > "$W/state/goal-do-3"
image goal good; run good "$GOAL_N"
check "each attempt as the runner measured it, in the container" '[ "$RC" -eq 0 ] && [ "$(rjq "[.goal.attempts[] | \"\(.result) \(.from)>\(.to)\"] | join(\", \")")" = "kept 100>60, dropped 60>null, kept 60>15" ]'
[ "$RC" -eq 0 ] || { cat "$W/goal.err"; echo "$OUT" | tail -n 25; }
check "the pull request has the numbers" 'pr_body | grep -q "100 → 15, 85% better"'
check "nothing of the measurement is left on this side" '[ -z "$(find "$WTD" -maxdepth 1 -name "*-base")" ] && none_left'

echo "== container: the steward"
world steward good STEWARD=true REMOVE_WORKTREE_ON_SUCCESS=true; run good 1; H="$(head_of factory/feat-1)"
[ "$RC" -eq 0 ] || echo "$OUT" | tail -n 25
on_main theirs; "${B}factory-steward" > "$W/steward" 2>&1; run good 1; N="$(head_of factory/feat-1)"; git fetch -q origin
check "a conflict with the base is resolved in the container, and pushed on top" '[ "$RC" -eq 0 ] && [ "$(rjq .steward.kind)" = conflict ] && [ "$(labels_of 1)" = factory:awaiting-review ] && [ "$N" != "$H" ] && git merge-base --is-ancestor "$H" "$N" && git merge-base --is-ancestor "$M" "$N"'
[ "$RC" -eq 0 ] || { cat "$W/steward"; echo "$OUT" | tail -n 25; }
check "the change is measured without what the base brought" 'rjq .diff | grep -q "^2 file(s) changed"'
on_main again; "${B}factory-steward" > "$W/steward" 2>&1; image ask conflict-ask; run conflict-ask 1
check "it asks: the pull request is as it was, no worktree stays, and no failure is told" '[ "$RC" -eq 6 ] && [ "$(labels_of 1)" = factory:needs-info ] && [ "$(head_of factory/feat-1)" = "$N" ] && [ ! -d "$WTD/feat-1" ] && [ "$(git rev-parse factory/feat-1)" = "$N" ] && ! grep -q "could not be taken" <<<"$OUT"'
world nest good STEWARD=true REMOVE_WORKTREE_ON_SUCCESS=true WATCH=true; run good 1; H="$(head_of factory/feat-1)"; on_main theirs; "${B}factory-steward" > "$W/steward" 2>&1
image nest nest; start_run; RD="$(last_run_dir)"; kill -KILL -- "-$RUNNER"; wait "$RUNNER" 2> /dev/null; none_left
gh issue list > /dev/null; "${B}factory-loop" tick > "$W/tick" 2>&1
check "killed: what an agent left is kept with the run, and git here runs nothing of it" '[ "$(labels_of 1)" = factory:needs-info ] && [ -e "$RD/worktree/draft.txt" ] && [ ! -d "$WTD/feat-1" ] && [ "$(git rev-parse factory/feat-1)" = "$H" ] && ! ls "$W" | grep -q pwned'
[ "$(labels_of 1)" = factory:needs-info ] || cat "$W/tick"

echo "== container: a stacked pull request moves, and its gates run in a container"
stack_setup; printf '%s\n' RUN_IN=container REMOVE_WORKTREE_ON_SUCCESS=true >> "$ST/config.conf"; image good good; run good "$T1"
image pow pow; run pow "$T2"; [ "$RC" -eq 0 ] || echo "$OUT" | tail -n 25
merge_pr 100 squash; "${B}factory-restack" > "$W/restack" 2>&1
check "moved onto main with green gates" 'cat "$FAKE_GH_DIR"/prs/comments-*.md | grep -q "status=GREEN" && grep -q "container fkrun-restack-" "$W/restack" && git fetch -q && git merge-base --is-ancestor origin/main "origin/factory/feat-$T2"'
check "nothing of it is left" 'none_left && [ -z "$(ls "$WTD" | grep restack)" ]'
finish
