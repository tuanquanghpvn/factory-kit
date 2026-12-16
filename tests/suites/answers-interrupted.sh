#!/usr/bin/env bash
# weight: 267
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

echo "== answers: the pull request was opened already"
# gh_first CASES : a gh in front of the fake one for the next runs, with these case branches on "$1 $2 $*".
gh_first() { mkdir -p "$W/bin"; printf '#!/usr/bin/env bash\ncase "$1 $2 $*" in\n%s\nesac\nexec "%s/fake/gh" "$@"\n' "$1" "$HERE" > "$W/bin/gh"; chmod +x "$W/bin/gh"; }
with_gh() { local p="$PATH"; PATH="$W/bin:$PATH"; "$@"; PATH="$p"; }
n_prs() { jq length "$FAKE_GH_DIR/prs.json"; }
calls() { cat "$FAKE_CLAUDE_DIR"/*.count | paste -sd " " -; }
parked_reason() { sed -n "s/^PARKED_REASON=//p" "$ST/parked/$1/state.env"; }
# The label of the finished issue fails: once, and after that it works.
label_fails() { setup; gh_first "\"issue edit \"*\"--add-label factory:awaiting-review\"*) [ -e '$W/failed' ] || { : > '$W/failed'; exit 1; } ;;"; }
finished_only() { [ "$RC" -eq 0 ] && [ "$(labels_of "$1")" = "factory:awaiting-review" ] && [ "$(n_prs)" = 1 ] && [ "$(calls)" = "$C0" ] && [ ! -e "$(last_run_dir)/claude-check.json" ] && [ ! -e "$ST/parked/$1" ]; }
label_fails; with_gh run good; C0="$(calls)"
check "the label fails after the pull request opened: handed back, with its state" '[ "$RC" -ne 0 ] && [ "$(labels_of 1)" = "factory:needs-info" ] && [ "$(n_prs)" = 1 ] && [ "$(parked_reason 1)" = runner_crashed ]'
ready_again 1; gh_first '"pr list "*) exit 1 ;;'; with_gh run good
check "whether one is open cannot be read: nothing claimed, no Claude call" '[ "$RC" -ne 0 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && [ "$(calls)" = "$C0" ] && [ -e "$ST/parked/1/state.env" ]'
echo x > "$WTD/feat-1/stray.txt"; run good
check "changes in the worktree are not thrown away: refused" 'refused_ok 1 worktree_changed && [ "$(calls)" = "$C0" ] && [ -e "$WTD/feat-1/stray.txt" ]'
rm "$WTD/feat-1/stray.txt"; ready_again 1; run good
check "continued: only what was left is done, without a Claude call" 'finished_only 1'
check "the run records the pull request" 'jq -e ".outcome == \"pr_opened\" and .pr_url == \"https://github.com/me/demo/pull/100\" and .rounds_to_accept == 1 and (.head_sha | length) == 40" "$(last_run_dir)/run.json" >/dev/null && [ ! -d "$WTD/feat-1" ] && [ "$(tail -n 1 <<<"$OUT")" = "https://github.com/me/demo/pull/100" ]'
setup; gh_first '"issue edit "*"--add-label factory:awaiting-review"*) kill -TERM "$PPID"; exit 0 ;;'; with_gh run good; C0="$(calls)"
check "stopped there: handed back too" '[ "$RC" -eq 143 ] && [ "$(labels_of 1)" = "factory:needs-info" ] && [ "$(parked_reason 1)" = stopped_by_user ]'
rm -rf "$WTD/feat-1"; ready_again 1; run good
check "continued, also when the worktree was deleted" 'finished_only 1'
label_fails; make_bug; run bug-good 2; approve 2; with_gh run bug-good 2; C0="$(calls)"; ready_again 2; run bug-good 2
check "a fix too" 'finished_only 2 && [ ! -e "$ST/bugs/2" ]'
label_fails; with_gh run good
sed -i.bak "s/^PARKED_REASON=.*/PARKED_REASON=agent_blocked/" "$ST/parked/1/state.env"; say_on 1 "Half up."; ready_again 1; run good
check "work that goes on after that updates the open pull request" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = "factory:awaiting-review" ] && [ "$(n_prs)" = 1 ] && jq -r ".[0].body" "$FAKE_GH_DIR/prs.json" | grep -q "^Half up\." && grep -q -- "--title feat: " "$FAKE_GH_DIR/prs/edits.log"'
label_fails; with_gh run good; H1="$(git rev-parse origin/factory/feat-1)"
sed -i.bak "s/^PARKED_REASON=.*/PARKED_REASON=agent_blocked/" "$ST/parked/1/state.env"; git -C "$WTD/feat-1" commit -q --allow-empty -m "more"
sed -i.bak "s/^PARKED_SHA=.*/PARKED_SHA=$(git rev-parse factory/feat-1)/" "$ST/parked/1/state.env"; say_on 1 "Half up."; ready_again 1
gh_first '"pr edit "*--body-file*) exit 1 ;;'; with_gh run good; git fetch -q origin
check "its description cannot be updated: nothing is pushed, so the next run does not take it for finished" '[ "$RC" -ne 0 ] && [ "$(labels_of 1)" = "factory:needs-info" ] && [ "$(git rev-parse origin/factory/feat-1)" = "$H1" ] && [ "$(parked_reason 1)" = runner_crashed ]'
ready_again 1; run good
check "which then updates both" '[ "$RC" -eq 0 ] && [ "$(n_prs)" = 1 ] && pr_body | grep -q "^Half up\." && git fetch -q origin && [ "$(git rev-parse origin/factory/feat-1)" = "$(git rev-parse factory/feat-1)" ]'
label_fails; with_gh run good; "${B}factory-release" 1 --yes > "$W/rel.txt" 2>&1; RC=$?
check "release with an open pull request and saved state: the pull request stays, the state goes" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = "factory:awaiting-review" ] && [ "$(jq -r ".[0].state" "$FAKE_GH_DIR/prs.json")" = OPEN ] && remote_has factory/feat-1 && [ ! -e "$ST/parked/1" ] && [ ! -d "$WTD/feat-1" ]'
setup; echo '[{"number": 100, "url": "https://github.com/me/demo/pull/100", "title": "x", "headRefName": "factory/feat-1", "state": "OPEN", "isCrossRepository": true, "body": "<!-- factory-pr:v1 -->", "reviews": [], "comments": [], "review_comments": [], "commits": []}]' > "$FAKE_GH_DIR/prs.json"; run good
check "a fork's pull request from a branch of that name is not ours" '[ "$RC" -eq 0 ] && [ "$(n_prs)" = 2 ] && [ "$(jq -r ".[0].body" "$FAKE_GH_DIR/prs.json")" = "<!-- factory-pr:v1 -->" ]'

echo "== answers: the call that asks also reaches the budget"
over_at() { setup; echo "MAX_COST_PER_RUN=$1" >> "$ST/config.conf"; }
over_at 0.10; run ask
check "the question is kept: saved, on the issue, with the budget" '[ "$RC" -eq 6 ] && [ "$(jq -r .reason_category "$(last_run_dir)/run.json")" = agent_blocked ] && [ "$(parked_reason 1)" = agent_blocked ] && grep -q "half up (recommended)" "$ST/parked/1/question.md" && C="$FAKE_GH_DIR/comments/1.md" && grep -q "half up (recommended)" "$C" && grep -q "MAX_COST_PER_RUN" "$C" && ! grep -q "Nothing to decide" "$C"'
ready_again 1; run ask
check "and needs an answer" 'refused_ok 1 no_answer'
over_at 0.10; run blocked
check "blocked without a block: its reason is the question" '[ "$(parked_reason 1)" = agent_blocked ] && grep -qx "rounding mode undecided" "$ST/parked/1/question.md" && grep -q "MAX_COST_PER_RUN" "$ST/parked/1/reason.md"'
over_at 0.10; run ask-done
check "a question block counts without the status line too" '[ "$(parked_reason 1)" = agent_blocked ] && grep -q "half up (recommended)" "$ST/parked/1/question.md"'
over_at 0.10; make_bug; run bug-blocked 2
check "so for an investigation" '[ "$(jq -r .reason_category "$(last_run_dir)/run.json")" = investigation_blocked ] && grep -q "empty strings" "$ST/bugs/2/question.md" && grep -q "MAX_COST_PER_RUN" "$FAKE_GH_DIR/comments/2.md"'
over_at 0.30; run reject-once
check "a rejection that reaches the budget keeps its findings for the next run" '[ "$(parked_reason 1)" = budget_exceeded ] && [ "$(calls)" = "1 1" ] && grep -q "mul ignores the overflow case" "$ST/parked/1/reason.md" && [ "$(jq -r ".rounds[-1].verdict" "$(last_run_dir)/run.json")" = rejected ]'
ready_again 1; sed -i.bak '/^MAX_COST/d' "$ST/config.conf"; run good
check "which gets them" '[ "$RC" -eq 0 ] && grep -q "mul ignores the overflow case" "$(last_run_dir)/handback.md"'
over_at 0.30; run verifier-dirty
check "a verifier that changed the worktree is not hidden by the budget" '[ "$(jq -r .reason_category "$(last_run_dir)/run.json")" = verifier_changed_branch ] && [ ! -e "$ST/parked/1" ]'

echo "== answers: a lock left by a run that was killed"
last_state() { jq -r ".repos[0].state" "$FACTORY_HUB_DIR/watch/last-tick.json"; }
answered() { setup; run ask; say_on 1 "Half up."; ready_again 1; L="$ST/bugs/1.lock"; }
left_lock() { true & DEAD=$!; wait "$DEAD"; mkdir "$L"; echo "$DEAD" > "$L/pid"; }   # by a process that is gone
export FACTORY_BATCH_POLL=0.3
answered; left_lock; N2="$(new_feature two)"; run ask
check "a run without a number takes it over and continues, before new work" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = "factory:awaiting-review" ] && [ "$(labels_of "$N2")" = "factory:ready-to-implement" ] && grep -q "Half up\." "$(last_run_dir)/guidance.md" && grep -q "process $DEAD, which is gone" <<<"$OUT" && [ ! -e "$L" ]'
answered; left_lock; echo x > "$WTD/feat-1/stray.txt"; run ask
check "the killed run left changes in the worktree: refused on the issue" 'refused_ok 1 worktree_changed && [ ! -e "$L" ]'
answered; left_lock; echo WATCH=true >> "$ST/config.conf"; "${B}factory-watch" tick; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "a watch check continues it too" '[ "$(labels_of 1)" = "factory:awaiting-review" ] && [ ! -e "$L" ]'
setup; make_bug; run bug-blocked 2; ready_again 2; L="$ST/bugs/2.lock"; left_lock; run bug-resume 2
check "so does an investigation" '[ "$RC" -eq 0 ] && [ "$(labels_of 2)" = "factory:fix-review" ] && [ ! -e "$L" ]'
answered; left_lock; echo $$ > "$L/pid"; run ask 1
check "the lock of a live process is respected" '[ "$RC" -eq 4 ] && [ "$(cat "$L/pid")" = $$ ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ]'
echo WATCH=true >> "$ST/config.conf"; "${B}factory-watch" tick
check "and starts no batch" '[ "$(last_state)" = idle ]'
rm "$L/pid"; "${B}factory-watch" tick; S1="$(last_state)"; : > "$L/pid"; "${B}factory-watch" tick
check "nor does a lock without a process id, as older versions left it" '[ "$S1" = idle ] && [ "$(last_state)" = idle ] && [ ! -e "$ST/batch/current" ]'
run ask 1; R4="$RC"; N2="$(new_feature two)"; run ask
check "such a lock is respected, and a run without a number takes the next issue" '[ "$R4" -eq 4 ] && [ "$RC" -eq 0 ] && [ "$(labels_of "$N2")" = "factory:awaiting-review" ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && [ -d "$L" ]'
factory-release 1 --yes >/dev/null 2>&1
check "release removes it" '[ ! -e "$L" ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ]'
left_lock; N3="$(make_bug; echo "$BUG_N")"; L="$ST/bugs/$N3.lock"; left_lock; run bug-good "$N3"
check "without saved work a left lock still needs a release" '[ "$RC" -eq 4 ] && [ -d "$L" ]'
answered; export FAKE_SCENARIO=ask
FAKE_SLEEP=60 perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV or die' -- "${B}factory-run" 1 > "$W/killed.log" 2>&1 & KILLED=$!
for _ in $(seq 1 120); do [ -e "$FAKE_CLAUDE_DIR/implementer-2.args" ] && break; sleep 0.5; done
kill -9 "$KILLED"; wait "$KILLED" 2>/dev/null; gh issue edit 1 --remove-label factory:in-progress --add-label factory:ready-to-implement; run ask 1
check "kill -9 while its agent still works: respected" '[ "$RC" -eq 4 ] && [ "$(cat "$L/pid")" = "$KILLED" ] && [ "$(cat "$FAKE_CLAUDE_DIR/implementer.count")" = 2 ]'
kill -TERM -- "-$KILLED" 2>/dev/null; for _ in $(seq 1 60); do kill -0 -- "-$KILLED" 2>/dev/null || break; sleep 0.5; done; run ask
check "its agent is gone too: continued" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = "factory:awaiting-review" ] && [ ! -e "$L" ]'
# As under caffeinate: the run is the child of the process that leads its group.
answered; export FAKE_SCENARIO=ask
FAKE_SLEEP=60 perl -MPOSIX -e 'POSIX::setsid(); if (my $p = fork) { waitpid $p, 0; exit 0 } exec @ARGV or die' -- "${B}factory-run" 1 > "$W/killed.log" 2>&1 & LEADER=$!
for _ in $(seq 1 120); do [ -e "$FAKE_CLAUDE_DIR/implementer-2.args" ] && break; sleep 0.5; done
KILLED="$(cat "$L/pid")"; kill -9 "$KILLED"; wait "$LEADER" 2>/dev/null; gh issue edit 1 --remove-label factory:in-progress --add-label factory:ready-to-implement; run ask 1
check "the same when the run does not lead its process group: respected while the agent works" '[ "$KILLED" != "$LEADER" ] && kill -0 -- "-$LEADER" 2>/dev/null && [ "$RC" -eq 4 ] && [ "$(cat "$L/pid")" = "$KILLED" ] && [ "$(cat "$FAKE_CLAUDE_DIR/implementer.count")" = 2 ]'
kill -TERM -- "-$LEADER" 2>/dev/null; for _ in $(seq 1 60); do kill -0 -- "-$LEADER" 2>/dev/null || break; sleep 0.5; done; run ask
check "and continued once it is gone" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = "factory:awaiting-review" ] && [ ! -e "$L" ]'
answered; left_lock; echo x > "$L/pgid"; run ask 1
check "a lock whose process group cannot be read is respected" '[ "$RC" -eq 4 ] && [ -d "$L" ]'
# Many runs find the lock of the same dead process at the same moment; who gets it stays alive for a while.
# None waits for ever: an interrupted suite never writes "go" and "end".
mkdir -p "$W/race"; L="$W/race/1.lock"; left_lock; RACE=""
for i in $(seq 1 12); do
  bash -c '. "$1/lib/common.sh"; : > "$2/ready-$3"; n=0; until [ -e "$2/go" ]; do n=$((n+1)); [ "$n" -le 1200 ] || exit 1; sleep 0.05; done; with_lock "$2/take" claim_issue_lock "$2/1.lock" 1 2>/dev/null && echo "$$" >> "$2/got"; : > "$2/done-$3"; n=0; until [ -e "$2/end" ] || [ "$n" -gt 600 ]; do n=$((n+1)); sleep 0.1; done' _ "$KIT_SRC" "$W/race" "$i" & RACE="$RACE $!"
done
all_at() { set -- "$W/race/$1"-*; [ "$#" -eq 12 ]; }
for _ in $(seq 1 60); do all_at ready && break; sleep 0.5; done; : > "$W/race/go"
for _ in $(seq 1 60); do all_at "done" && break; sleep 0.5; done; : > "$W/race/end"
# shellcheck disable=SC2086
wait $RACE
check "of many at the same time exactly one takes it over" '[ "$(wc -l < "$W/race/got" | tr -d " ")" = 1 ] && [ "$(cat "$W/race/got")" = "$(cat "$L/pid")" ]'
unset FACTORY_BATCH_POLL

finish
