#!/usr/bin/env bash
# weight: 155
# covers: src/lib/reviewers.ts src/run/review.ts src/run/findings.ts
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

rv; echo 'MAX_COST_PER_RUN=0.60' >> "$ST/config.conf"; f important true null "" | result 1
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

echo "== reviewers: pull request and history"
pr_section() { pr_body | awk '/^## /{ s = 0 } /^## Reviewers$/ { s = 1 } /^<!-- factory-pr/ { s = 0 } s'; }
in_pr() { pr_body | grep -qxF -- "$1"; }   # LINE
notes() { pr_body | sed -n "/own account: weigh it/,/^<\/details>/p"; }
UNSEEN="No reviewer has seen the final commit."
NEVER="never saw the author's reasoning, accepted it"
ONLY="saw nothing of the author's reasoning but the answers to the reviewers' findings, accepted it"
head12() { rjq '.head_sha[:12]'; }

rv; { f important true null ""; f important true null ""; f critical false null ""; } | result 1
says_in findings-reply-1 $'F1: fixed — done\nF2: declined — the spec asks for this order'; go good
check "one fixed, one declined: a line for the reviewer, the decline with its reason" 'accepted && in_pr "- \`codex\`: 2 passes, 1 finding fixed, 1 declined. Last saw \`$(head12)\`." && in_pr "- F2 [important] \`src/a.js:2\` t. Reason: the spec asks for this order" && ! in_pr "$UNSEEN"'
check "an older problem is only under older problems" '[ "$(pr_body | grep -c "^- F3 ")" = 1 ] && pr_body | sed -n "/Older problems it noticed (1)/,\$p" | grep -q "^- F3 "'
check "after the summary, with nothing left to fill in" 'pr_body | sed "1,/factory-summary:end/d" | grep -qx "## Reviewers" && ! pr_body | grep -q "factory-reviewers"'
check "the notes of the first turn are kept, the answers are below them" 'notes | tr "\n" " " | grep -q "Changed src/math\.js.*Round 2.*F2: declined"'
check "the verifier saw the answers: the pull request and its prompt say so" 'pr_body | grep -qF "$ONLY" && ! pr_body | grep -qF "$NEVER" && grep -qF "what they did, except the answers to the reviewers'"'"' findings. Judge" "$C/verifier-2.prompt"'
HIST="$ST/history/runs.jsonl"
next_second; add_review me review "Please document mul."; next_second; request_changes; CALLS="$(calls codex)"
{ f important true '"F2"' ""; f important true null ""; } | result $((CALLS + 1)); go good
updated() { [ "$RC" -eq 0 ] && [ "$(rjq .outcome)" = pr_updated ]; }
REPLY="$FAKE_GH_DIR/prs/comments-100.md"
check "a review round: read too, and what is new is answered" 'updated && [ "$(calls codex)" = $((CALLS + 2)) ] && [ "$(answers)" = "F4 fixed done" ]'
check "the reviewer knows the comments and the findings of the run before" 'grep -q "addresses the human.s review" "$C/codex-$((CALLS + 1)).prompt" && ! grep -q "answer each as R" "$C/codex-$((CALLS + 1)).prompt" && grep -qx "Answer so far: declined — the spec asks for this order" "$C/codex-$((CALLS + 1)).findings"'
check "the answers to the comments outlive the turn that answers the reviewer" 'grep -q "\*\*R1\*\*.*document mul" "$REPLY" && grep -q "→ fixed" "$REPLY" && ! grep -q "no answer" "$REPLY"'
check "the reply on the pull request says what the reviewer found in this round only" 'grep -qx "## Reviewers" "$REPLY" && grep -q "^- F4 " "$REPLY" && ! grep -q "^- F2 " "$REPLY"'
check "the description is up to date, and its section stays" 'pr_body | grep -q "Updated after review" && in_pr "- F2 [important] \`src/a.js:2\` t. Reason: the spec asks for this order"'
cp "$HIST" "$W/two-runs"; next_second; add_review me review "And sub."; next_second; request_changes; go good
check "the next round knows both runs" 'updated && [ "$(grep -c "^### F[124] " "$C/codex-$(calls codex).findings")" = 3 ]'
: > "$C/review-nocommit"; next_second; add_review me review "Why mul?"; next_second; request_changes; CALLS="$(calls codex)"; go good
check "a review round that changed nothing has nothing to read" 'updated && [ "$(calls codex)" = "$CALLS" ]'
cp "$W/two-runs" "$HIST"
N="$(new_feature "Another")"; FAKE_CODEX=fail go good "$N"
check "a reviewer that failed: why, and no word on the final commit" 'accepted && in_pr "- \`codex\`: did not review: usage limit reached" && ! in_pr "$UNSEEN" && pr_body | grep -qF "$NEVER"'
jq -c 'if .reviewers then .reviewers[].seconds = 90 else . end' "$HIST" > "$W/h" && cp "$W/h" "$HIST"
check "stats: the numbers per reviewer; what a review round knew from before counts once" '[ "$("${B}factory-history" stats --json | jq -c .reviewers)" = "[{\"name\":\"codex\",\"passes\":5,\"failed\":1,\"minutes\":7.5,\"fixed\":2,\"declined\":1}]" ]'
check "stats: as text, after the verifier" '"${B}factory-history" stats | grep -A 3 "^Verifier:" | grep -qx "  codex: 5 pass(es), 1 failed, 7.5 min, 2 finding(s) fixed, 1 declined"'
check "list: a turn that answers reviewers is no round" '[ "$("${B}factory-history" list | awk "NR > 1 { print \$(NF - 1) }" | tr "\n" " ")" = "1 1 1 " ]'
"${B}factory-history" share "$W/share" >/dev/null 2>&1; "${B}factory-history" share "$W/text" --with-text >/dev/null 2>&1
shared() { jq -s -c '[.[].findings[]? | .title, .reason] + [.[].reviewers[]?.reason] | map(select(.)) | unique' "$W/$1/repos/me__demo/runs.jsonl"; }
check "share: no text of a finding, an answer or a failure, unless --with-text" '[ "$(shared share)" = "[]" ] && [ "$(shared text)" = "[\"done\",\"t\",\"the spec asks for this order\",\"usage limit reached\"]" ] && [ "$(jq -s "[.[].findings[]?] | length" "$W/share/repos/me__demo/runs.jsonl")" = 4 ]'

rv; f important true null "" | result 1; f critical true null "" | verify_result 2; touch "$C/extra-commit-3"; says_in reply-extra-1 "A ruling."; says_in reply-extra-3 "The overflow case."
mkdir -p "$ST/prompts"; { echo "House rules apply."; cat "$KIT_SRC/prompts/pr-body-feature.md"; } > "$ST/prompts/pr-body-feature.md"; FAKE_CODEX=fail FAKE_CODEX_CALL=2 go good
check "the last pass failed: the section says so, in a data folder's own template too" 'accepted && in_pr "House rules apply." && in_pr "- \`codex\`: 2 passes, 1 finding fixed, failed 1 time: usage limit reached. Last saw \`$(rjq ".reviewers[0].sha[:12]")\`." && in_pr "$UNSEEN"'
check "rejected after that: the notes of every turn are there" 'notes | tr "\n" " " | grep -q "A ruling\..*Round 2.*F1: fixed.*Round 3.*The overflow case\."'

rv; f important true null "" | result 1; says_in reply-extra-1 "$(for i in $(seq 197); do printf '%0100d\n' "$i"; done)"
says_in findings-reply-1 "F1: fixed — $(printf '%0400d' 7)"; go good
check "notes over their limit: the last reply is there, and it says that older text was cut" 'accepted && notes > "$W/notes" && grep -q "^F1: fixed — 0*7$" "$W/notes" && grep -q "^_(The beginning of these notes was cut" "$W/notes" && grep -q "^0*197$" "$W/notes"'

rv; f critical true null "" | jq -c '.[0] as $f | [range(50) | $f | .body = "x" * 4000] | .[0].body = "a </details><!-- factory-summary:end --> b"' | result 1; go good
check "50 long findings: a whole description below GitHub's limit" 'accepted && [ "$(pr_body | wc -m)" -lt 65536 ] && [ "$(pr_body | grep -o "factory-summary:end -->" | wc -l | tr -d " ")" = 2 ] && [ "$(pr_body | grep -c "<!-- factory-summary:end -->")" = 1 ] && [ "$(pr_body | grep -o "<details>" | wc -l)" = "$(pr_body | grep -o "</details>" | wc -l)" ] && pr_body | grep -q "<!-- factory-pr:v1 impl_base=" && in_pr "- ... and 20 more in the run'"'"'s logs"'

setup; C="$FAKE_CLAUDE_DIR"; says_in reply-extra-1 "A ruling."; go reject-once
check "without REVIEWERS: no section, the notes of the last turn, and the verifier saw only the answers to the one before it" 'accepted && ! pr_body | grep -q "Reviewers" && ! notes | grep -q "A ruling" && pr_body | grep -qF "saw nothing of the author'"'"'s reasoning but the answers to the verifier'"'"'s earlier findings, accepted it" && grep -qx "You are deliberately not given the author'"'"'s account of what they did. Judge the code," "$C/verifier-1.prompt"'

rv; f important true null "" | result 1; touch "$C/findings-nocommit-1"; says_in findings-reply-1 "F1: declined — why"$'\n'"$ASKS"; go good
say_on 1 "Half up."; ready_again 1; go blocked
check "a continued run that stops before its first pass has the findings" '[ "$(rjq .reason_category)" = agent_blocked ] && [ "$(rjq ".reviewers | length")" = 0 ] && [ "$(answers)" = "F1 declined why" ]'
sed -i.bak 's/^REVIEWERS=.*/REVIEWERS=""/' "$ST/config.conf"; next_second; say_on 1 "Half up, as I said."; ready_again 1; go good
check "reviewers turned off meanwhile: the pull request still shows them" 'accepted && [ "$(calls codex)" = 1 ] && in_pr "- \`codex\`: no pass in this run. From the run before: 1 finding declined." && in_pr "- F1 [important] \`src/a.js:2\` t. Reason: why"'
check "stats: a finding that three runs carried on counts once" '[ "$("${B}factory-history" stats --json | jq -c ".reviewers[0] | [.passes, .fixed, .declined]")" = "[1,0,1]" ]'

finish
