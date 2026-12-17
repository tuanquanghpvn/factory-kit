#!/usr/bin/env bash
# weight: 80
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

# in_background : a run of issue 1, as RUN; FAKE_* as given. ended : waits for it -> RC, RJ.
in_background() { FAKE_SCENARIO=good "${B}factory-run" 1 > "$W/background.log" 2>&1 & RUN=$!; }
ended() { wait "$RUN"; RC=$?; RJ="$(last_run_dir)/run.json"; }
# there FILE : waits until a fake has written it, at most 60 s.
there() { for _ in $(seq 300); do [ -s "$C/$1" ] && return 0; sleep 0.2; done; return 1; }
store() { jq -r 'map("\(.id) \(.open) \(.answer.status) \(.answer.text)") | join("; ")' "$ST/parked/1/findings.json"; }
categories() { rjq '.rounds | map(.categories | join(" ")) | join(",")'; }

echo "== reviewers: the run is stopped while they work"
HEAD_THEN=""
# stopped PIDFILE : handed back, the process in PIDFILE is gone, and nothing of it is in the worktree.
stopped() {
  RJ="$(last_run_dir)/run.json"
  [ "$(labels_of 1)" = "factory:needs-info" ] && [ "$(rjq .reason_category)" = stopped_by_user ] \
    && [ -s "$C/$1" ] && ! kill -0 "$(cat "$C/$1")" 2>/dev/null \
    && [ -z "$(ls "$(last_run_dir)"/reviewers/*/*.pid 2>/dev/null)" ] \
    && [ -z "$(git -C "$WTD/feat-1" status --porcelain)" ] && [ "$(git -C "$WTD/feat-1" rev-parse HEAD)" = "$HEAD_THEN" ] \
    && [ ! -e "$ST/bugs/1.lock" ]
}
at_work() { there "$1" && HEAD_THEN="$(git -C "$WTD/feat-1" rev-parse HEAD)"; }

rv; export FACTORY_BATCH_POLL=0.3 FAKE_SCENARIO=good
FAKE_CODEX=dirty-hang "${B}factory-batch" start 1 >/dev/null 2>&1; at_work codex.child
"${B}factory-batch" stop --now >/dev/null 2>&1; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "stop --now: handed back, Codex and what it left in the worktree are gone" 'stopped codex.child'
unset FACTORY_BATCH_POLL

rm "$C/codex.child"; ready_again 1; FAKE_CODEX=dirty-hang in_background; at_work codex.child
LOCKED=0; [ ! -d "$ST/bugs/1.lock" ] || LOCKED=1
kill -TERM "$RUN"; ended
check "only the runner gets the signal: the same, and the lock is free" '[ "$RC" -eq 143 ] && [ "$LOCKED" = 1 ] && stopped codex.child'
ready_again 1; go good
check "continued: reviewed from pass 1, and the saved state is gone" 'accepted && [ "$(rjq ".reviewers | map(.pass) | join(\" \")")" = 1 ] && [ ! -e "$ST/parked/1" ]'

with_claude claude; FAKE_SLEEP=60 FAKE_SLEEP_ROLE=reviewer in_background; at_work reviewer-1.pid; kill -TERM "$RUN"; ended
check "while Claude reviews: the same" '[ "$RC" -eq 143 ] && stopped reviewer-1.pid'

with_claude "codex claude"; FAKE_CODEX=slow FAKE_SLEEP=30 FAKE_SLEEP_ROLE=reviewer in_background
there codex-1.args; there reviewer-1.pid; BOTH="$(cd "$(last_run_dir)/reviewers/1" && echo *.status*)"
agents_go; ended
check "codex and claude work at the same time" 'accepted && [ "$BOTH" = "claude.status.pid codex.status.pid" ] && [ "$(reviewed)" = "codex reviewed null; claude reviewed null" ]'

echo "== reviewers: findings survive a hand-back"
ASKS=$'FACTORY_QUESTION: begin\nRound half up or half down?\nFACTORY_QUESTION: end\nFACTORY_IMPLEMENT: status=blocked reason=rounding mode undecided'
rv; f important true null "" | result 1; says_in findings-reply-1 "$ASKS"; go good
check "the agent asks instead of answering F1: handed back with F1 open" '[ "$RC" -eq 6 ] && [ "$(rjq .reason_category)" = agent_blocked ] && [ "$(store)" = "F1 true null null" ]'
say_on 1 "Half up."; ready_again 1; says_in reply-extra-4 "F1: fixed — done"; go good
check "the first turn of the next run is told of it" 'grep -q "^You are continuing work" "$C/implementer-3.prompt" && grep -q "findings\.md" "$C/implementer-3.prompt"'
check "and has to answer it" 'accepted && [ "$(categories)" = "findings_unanswered," ] && grep -q "Missing: F1\." "$C/implementer-4.prompt" && [ "$(answers)" = "F1 fixed done" ] && [ ! -e "$ST/parked/1" ]'

rv; f important true null "" | result 1; says_in findings-reply-1 "$ASKS"; touch "$C/findings-nocommit-1"; go good
say_on 1 "Half up."; ready_again 1; says_in reply-extra-3 "F1: fixed — done"; says_in reply-extra-4 "F1: declined — not a defect"; go good
check "fixed without a commit since the last pass is no answer there either" 'accepted && [ "$(categories)" = "findings_unanswered," ] && [ "$(answers)" = "F1 declined not a defect" ]'
check "the same commit is reviewed again in the new run" '[ "$(rjq ".reviewers | map(.pass) | join(\" \")")" = 1 ] && [ "$(calls codex)" = 2 ]'

rv; echo 'MAX_COST_PER_RUN=0.30' >> "$ST/config.conf"; f important true null "" | result 1
says_in findings-reply-1 "F1: declined — why"; touch "$C/findings-nocommit-1"; go good
check "an answer in the reply that goes over the budget is saved" '[ "$RC" -eq 6 ] && [ "$(rjq .reason_category)" = budget_exceeded ] && [ "$(store)" = "F1 false declined why" ]'
sed -i.bak '/^MAX_COST/d' "$ST/config.conf"; ready_again 1
{ f important true '"F1"' ""; f important true null ""; } | result 2; go good
check "the first pass of the next run knows F1 and its reason" 'grep -q "findings\.md" "$C/codex-2.prompt" && grep -q "^### F1 " "$C/codex-2.findings" && grep -qx "Answer so far: declined — why" "$C/codex-2.findings"'
check "F1 without new evidence is not asked again, what is new is F2" 'accepted && [ "$(categories)" = "," ] && [ "$(answers)" = "F1 declined why; F2 fixed done" ]'

with_claude "codex claude"; f important true null "" | result 1; go review-limit
check "Claude is at its usage limit: what Codex found is saved" '[ "$RC" -eq 7 ] && [ "$(store)" = "F1 true null null" ]'
says_in reply-extra-2 "F1: fixed — done"; touch "$C/extra-commit-2"; go good
check "after the reset the first turn answers it" 'accepted && grep -q "findings\.md" "$C/implementer-2.prompt" && [ "$(categories)" = "" ] && [ "$(answers)" = "F1 fixed done" ]'

finish
