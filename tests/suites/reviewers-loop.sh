#!/usr/bin/env bash
# weight: 220
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

echo "== reviewers: the loop"
ADDRESS='An independent reviewer read your change on GitHub issue #1 "Add mul".'
NOTE='\*\*An independent reviewer read this change\.\*\*'

setup; C="$FAKE_CLAUDE_DIR"; go good
check "without REVIEWERS: no call, no step, nothing in run.json or the prompts" 'accepted && [ "$(calls codex)" = 0 ] && ! grep -q "8b\." <<<"$OUT" && [ "$(rjq "[has(\"reviewers\"), has(\"findings\")] | join(\" \")")" = "false false" ] && ! grep -q "findings\.md" "$C"/*.prompt'

rv; go good
check "nothing found: one pass, then the verifier" 'accepted && [ "$(calls codex) $(calls implementer)" = "1 1" ] && [ "$(rjq ".reviewers | map(.status) | join(\" \")")" = reviewed ] && grep -q "== 8b\.1 reviewers (pass 1/3): codex" <<<"$OUT"'
check "Codex reads at high effort" 'grep -q -- "-c model_reasoning_effort=high" "$C/codex-1.args"'
check "the verifier is told of no findings" '! grep -q "$NOTE" "$C/verifier-1.prompt"'

rv; f important true null "" | result 1; go good
check "one finding, fixed: reviewed again, then accepted" 'accepted && [ "$(calls codex) $(calls implementer)" = "2 2" ] && [ "$(answers)" = "F1 fixed done" ]'
check "the author gets the finding in its own session" '[ "$(head -n 1 "$C/implementer-2.prompt")" = "$ADDRESS" ] && grep -q -- "--resume sess-fake" "$C/implementer-2.args" && ! grep -q "{{" "$C/implementer-2.prompt"'
check "the second pass knows the answers and the commit of the first" 'grep -q "findings\.md" "$C/codex-2.prompt" && grep -qF "was started at commit \`$(rjq ".reviewers[0].sha")\`" "$C/codex-2.prompt" && ! grep -q "$NOTE" "$C"/codex-*.prompt'
check "an answer costs no round: accepted in round 1" '[ "$(rjq "[.rounds_to_accept, (.rounds | map(.turn) | join(\",\"))] | join(\" \")")" = "1 build,findings" ] && grep -q "round 2 of 4" "$FAKE_GH_DIR/prs/body.md" && ! grep -q "of 3" "$FAKE_GH_DIR/prs/body.md"'

rv; f important true null "" | result 1; f critical true null "" | result 2; go good
check "a fix that brings a new finding: a third pass" 'accepted && [ "$(calls codex) $(calls implementer)" = "3 3" ] && [ "$(answers)" = "F1 fixed done; F2 fixed done" ] && [ "$(rjq .rounds_to_accept)" = 1 ]'

rv; f important true null "" | result 1; says_in findings-reply-1 "F1: declined — the spec asks for it"; touch "$C/findings-nocommit-1"; go good
check "all declined: no second pass, the checks stand" 'accepted && [ "$(calls codex) $(calls implementer)" = "1 2" ] && [ ! -e "$(last_run_dir)/gates-2.log" ] && [ "$(rjq ".rounds[1] | [.checks, (.gates | test(\"GREEN\"))] | join(\" \")")" = "pass true" ]'
check "the verifier is told, and sees the reason" 'grep -q "$NOTE" "$C/verifier-1.prompt" && grep -qx "Answer so far: declined — the spec asks for it" "$C/verifier-1.findings"'

rv; f important true null "" | result 1; touch "$C/findings-nocommit-1"; says_in reply-extra-3 "F1: declined — not a defect"; go good
check "fixed without a commit is no answer: fed back" 'accepted && [ "$(rjq ".rounds[1].categories | join(\" \")")" = findings_unanswered ] && grep -q "Missing: F1\." "$C/implementer-3.prompt" && grep -q "\"fixed\" needs a commit" "$C/implementer-3.prompt"'
check "the next reply can answer it, and that costs a round" '[ "$(answers)" = "F1 declined not a defect" ] && [ "$(rjq .rounds_to_accept)" = 2 ]'

rv; f important true null "" | result 1; touch "$C/findings-nocommit-1" "$C/extra-commit-4"; says_in reply-extra-3 "F1: fixed — done"; says_in reply-extra-4 "F1: fixed — with a commit"; go good
check "fixed twice without a commit: still no answer, until there is one" 'accepted && [ "$(rjq ".rounds | map(.categories | join(\" \")) | join(\",\")")" = ",findings_unanswered,findings_unanswered," ] && [ "$(answers)" = "F1 fixed with a commit" ] && [ "$(calls codex) $(calls implementer)" = "2 4" ]'

rv; f important true null "" | result 1; says_in findings-reply-1 "F1: declined — the spec asks for it"; touch "$C/findings-nocommit-1" "$C/findings-dirty-1"; go good
check "all declined, but an edit is not committed: the checks run and say so" 'accepted && [ "$(rjq ".rounds | map(.categories | join(\" \")) | join(\",\")")" = ",dirty_tree," ] && grep -q "Uncommitted changes remain" "$C/implementer-3.prompt"'

rv; { f important true null ""; f important true null ""; } | result 1; says_in findings-reply-1 "F1: fixed — done"; says_in reply-extra-3 "F2: fixed — in the same commit"; go good
check "a finding without a line: fed back with its number" 'accepted && [ "$(rjq ".rounds[1].categories | join(\" \")")" = findings_unanswered ] && grep -q "Missing: F2\." "$C/implementer-3.prompt" && grep -q "Answer so far: none" "$C/implementer-3.prompt" && [ "$(answers)" = "F1 fixed done; F2 fixed in the same commit" ]'

rv; { f minor true null ""; f critical false null ""; } | result 1; go good
check "only a minor and an older one: straight to the verifier, both recorded" 'accepted && [ "$(calls codex) $(calls implementer)" = "1 1" ] && [ "$(rjq ".findings | map(\"\(.id) \(.severity) \(.introduced) \(.answer)\") | join(\"; \")")" = "F1 minor true null; F2 critical false null" ] && ! grep -q "$NOTE" "$C/verifier-1.prompt"'

rv; in_task critical true null "" | result 1; go good
check "the task itself is wrong: the agent is not asked, the pull request is" 'accepted && [ "$(calls codex) $(calls implementer)" = "1 1" ] && pr_body | grep -qF "**For you to decide:**" && [ "$(rjq ".findings[0].in_task")" = true ]'

rv; { f important true null ""; f important true null ""; } | result 1; says_in findings-reply-1 $'F1: declined — the spec asks for it\nF2: fixed — done'
{ f important true '"F1"' ""; f minor true null ""; } | result 2; go good
check "declined, repeated without evidence: not asked again" 'accepted && [ "$(calls codex) $(calls implementer)" = "2 2" ] && [ "$(answers)" = "F1 declined the spec asks for it; F2 fixed done; F3 null null" ]'
check "the verifier sees what the last pass found" 'grep -q "^- F3 \[minor\]" "$C/verifier-1.findings"'
rv; { f important true null ""; f important true null ""; } | result 1; says_in findings-reply-1 $'F1: declined — the spec asks for it\nF2: fixed — done'
f important true '"F1"' "a failing case" | result 2; go good
check "declined, repeated with evidence: asked once more" 'accepted && [ "$(calls codex) $(calls implementer)" = "3 3" ] && [ "$(head -n 1 "$C/implementer-3.prompt")" = "$ADDRESS" ] && [ "$(answers)" = "F1 fixed done; F2 fixed done" ]'

rv; { f important true null ""; f minor true null ""; } | result 1; f critical true '"F2"' "" | jq -c '.[0].body = "It loses data."' | result 2; go good
check "a minor one that turns out critical: the agent is asked for it" 'accepted && [ "$(calls codex) $(calls implementer)" = "3 3" ] && [ "$(head -n 1 "$C/implementer-3.prompt")" = "$ADDRESS" ] && grep -q "to be answered: F2$" <<<"$OUT" && [ "$(answers)" = "F1 fixed done; F2 fixed done" ] && [ "$(rjq ".findings[1].severity")" = critical ] && grep -qx "> It loses data\." "$C/codex-3.findings"'
check "a reviewer is told when to repeat such a one" 'grep -q "unless it is worse than the file says" "$C/codex-2.prompt"'

rv; echo 'REVIEWER_ROUNDS=1' >> "$ST/config.conf"; f important true null "" | result 1; go good
check "the passes are used up: one more reads only the last fixes" 'accepted && [ "$(calls codex) $(calls implementer) $(calls verifier)" = "2 2 1" ] && grep -q "== 8b\.2 reviewers (the last fixes): codex" <<<"$OUT" && grep -qF "Read only \`git diff $(rjq ".reviewers[0].sha")..HEAD\`" "$C/codex-2.prompt" && ! grep -q "You still judge the whole change" "$C/codex-2.prompt"'
rv; echo 'REVIEWER_ROUNDS=1' >> "$ST/config.conf"; touch "$C/extra-commit-2"; FAKE_CODEX=fail FAKE_CODEX_CALL=1 go reject-once
check "no pass has read the change yet: the one more reads all of it" 'accepted && [ "$(calls codex)" = 2 ] && ! grep -q "only for the last fixes" "$C/codex-2.prompt" && grep -q "none has read the change" <<<"$OUT"'
rv; echo 'REVIEWER_ROUNDS=1' >> "$ST/config.conf"; for i in 1 2 3; do f important true null "" | result "$i"; done; go good
check "what that one finds is answered, and then it ends" 'accepted && [ "$(calls codex) $(calls implementer) $(calls verifier)" = "2 3 1" ] && [ "$(answers)" = "F1 fixed done; F2 fixed done" ] && pr_body | grep -qx "The last fixes were not seen by a reviewer\."'
rv; echo 'MAX_ROUNDS=1' >> "$ST/config.conf"; f important true null "" | result 1; go good
check "MAX_ROUNDS=1: an answer does not use it up" 'accepted && [ "$(calls codex) $(calls implementer)" = "2 2" ] && grep -q "round 2 of 2" "$FAKE_GH_DIR/prs/body.md"'
rv; echo 'MAX_ROUNDS=1' >> "$ST/config.conf"; f important true null "" | result 1; says_in findings-reply-1 "I looked at it."; go good
check "MAX_ROUNDS=1, never answered: handed back, so it always ends" '[ "$RC" -eq 6 ] && [ "$(rjq .reason_category)" = rounds_exhausted ] && [ "$(calls implementer)" = 2 ] && grep -q "Not accepted after 2 round" <<<"$(rjq .reason)"'

rv; f important true null "" | result 1; says_in findings-reply-1 "F1: declined — the spec asks for it"; touch "$C/findings-nocommit-1"; says_in reply-extra-3 "F1: fixed — now done"; touch "$C/extra-commit-3"; go reject-once
check "rejected by the verifier, then fixed: the latest answer counts" 'accepted && [ "$(answers)" = "F1 fixed now done" ] && grep -qx "Answer so far: fixed — now done" "$C/verifier-2.findings" && grep -q "A new line for a finding" "$C/implementer-3.prompt"'
check "its rounds" '[ "$(rjq "[.rounds_to_accept, (.rounds | map(.turn) | join(\",\"))] | join(\" \")")" = "2 build,findings,build" ]'

rv; f important true null "" | result 1; says_in findings-reply-1 $'F1: declined — the spec asks for it\nFACTORY_IMPLEMENT: status=blocked reason=needs a decision'; touch "$C/findings-nocommit-1"; go good
check "a reply that stops for the human: its answers are kept" '[ "$RC" -eq 6 ] && [ "$(rjq .reason_category)" = agent_blocked ] && [ "$(answers)" = "F1 declined the spec asks for it" ] && [ "$(rjq ".rounds[-1].turn")" = findings ]'

# The run that only finishes an open pull request counts the rounds the same way.
rv; f important true null "" | result 1; unfinished_run; ready_again 1; go good
check "a run that only finishes: no reviewer, the same number of rounds" 'accepted && grep -q "its pull request is open already" <<<"$OUT" && [ "$(calls codex)" = 2 ] && [ "$(rjq .rounds_to_accept)" = 1 ]'

echo "== reviewers: a reviewer that fails"
# next_run MODE : a new issue in the same world, with a Codex that behaves like this.
next_run() { local n; n="$(new_feature "Another $1")"; FAKE_CODEX="$1" go good "$n"; }
rv; FAKE_CODEX=fail go good
check "it fails: recorded with its reason, the run goes on" 'accepted && [ "$(reviewed)" = "codex failed usage limit reached" ]'
next_run invalid
check "its result is not valid: the same" 'accepted && [ "$(reviewed)" = "codex failed its result was not valid" ]'
echo 'REVIEWER_TIMEOUT=2' >> "$ST/config.conf"; next_run hang
check "it hangs: ended at the timeout, with what it started" 'accepted && [ "$(reviewed)" = "codex failed timed out after 2 s" ] && [ -s "$C/codex.child" ] && ! kill -0 "$(cat "$C/codex.child")" 2>/dev/null'

rv; for i in 1 2; do f important true null "" | result "$i"; done
untouched() { accepted && [ "$(rjq ".reviewers | length")" = 1 ] && [ "$(reviewed)" = "codex failed it changed the worktree" ] && [ "$(rjq ".head_sha == .reviewers[0].sha")" = true ] && [ "$(rjq ".findings | length")" = 0 ]; }
next_run dirty; check "it leaves a file: removed, its findings not used" untouched
next_run commit; check "it commits: undone, its findings not used" untouched
mkdir "$ST/reviewers"; cat > "$ST/reviewers/codex.sh" <<'SH'
touch "$(git rev-parse --absolute-git-dir)/index.lock"; echo stray > src/math.js
echo '{"findings": []}' > "$FACTORY_REVIEW_OUT"
SH
next_run none
check "a script in the data folder replaces the kit's; the git lock it leaves stops nothing" 'untouched && [ "$(calls codex)" = 2 ]'

rv; mkdir "$ST/reviewers"; sed -i.bak 's/^REVIEWERS=.*/REVIEWERS="codex own"/' "$ST/config.conf"
f important true null "" | jq -c '{findings: .}' > "$C/own-result"
cat > "$ST/reviewers/own.sh" <<'SH'
if [ -e "$FAKE_CLAUDE_DIR/own-result" ]; then mv "$FAKE_CLAUDE_DIR/own-result" "$FACTORY_REVIEW_OUT"
else echo '{"findings": []}' > "$FACTORY_REVIEW_OUT"; fi
SH
FAKE_CODEX=fail go good
check "one of two fails: the findings of the other count" 'accepted && [ "$(rjq ".findings | map(\"\(.id) \(.reviewer) \(.answer)\") | join(\"; \")")" = "F1 own fixed" ] && [ "$(rjq ".reviewers | map(\"\(.pass) \(.name) \(.status)\") | join(\"; \")")" = "1 codex failed; 1 own reviewed; 2 codex failed; 2 own reviewed" ]'

rv; mkdir "$ST/reviewers"; echo 'kill -KILL "$PPID"' > "$ST/reviewers/codex.sh"; go good
check "its time limit is killed: failed, and no pid is left that a later stop could signal" 'accepted && [ "$(reviewed)" = "codex failed exit 1" ] && [ -d "$(last_run_dir)/reviewers/1" ] && [ -z "$(ls "$(last_run_dir)"/reviewers/*/*.pid 2>/dev/null)" ]'

rv; echo 'GATE_CMD_LINT="touch junk.txt"' >> "$ST/config.conf"
N="$("${B}factory-feature" --spec docs/superpowers/specs/2026-12-12-mul-design.md --plan docs/superpowers/plans/2026-12-12-mul.md --title "No test" --done-when ok --no-test 2>/dev/null)"
go good "${N##*/}"
check "a file the gates left behind is not blamed on the reviewer" 'accepted && [ "$(reviewed)" = "codex reviewed null" ]'

echo "== reviewers: other templates, and bugs"
rv; mkdir -p "$ST/prompts"; grep -v FINDINGS_NOTE "$KIT_SRC/prompts/revise.md" > "$ST/prompts/revise.md"
f important true null "" | result 1; says_in findings-reply-1 "I fixed it."; says_in reply-extra-3 "F1: fixed — done"; go good
check "an older revise.md of the data folder: the feedback says how to answer" 'accepted && grep -q "findings\.md" "$C/implementer-3.prompt" && ! grep -q "A new line for a finding" "$C/implementer-3.prompt" && [ "$(answers)" = "F1 fixed done" ]'

rv; make_bug; go bug-good 2; check "an investigation has no reviewer" '[ "$(rjq .outcome) $(calls codex)" = "root_cause_posted 0" ]'
approve 2; f important true null "" | result 1; go bug-good 2
check "a fix has: the fixer answers" 'accepted && [ "$(calls codex) $(calls fixer)" = "2 2" ] && [ "$(answers)" = "F1 fixed done" ] && grep -q "bug report" "$C/codex-1.prompt"'
check "its pull request has the section, and its verifier's prompt names the answers" 'pr_body | grep -qx "## Reviewers" && ! pr_body | grep -q "factory-reviewers" && grep -qF "account of what they did, except the answers to the reviewers'"'"' findings. Judge" "$C/verifier-1.prompt"'
check "the regression test stays locked in that turn" 'grep -q "FACTORY_LOCKED_FILES=test/add-strings\.test\.js" "$C/fixer-2.env" && grep -q "test/add-strings\.test\.js" "$C/fixer-2.prompt"'

finish
