#!/usr/bin/env bash
# weight: 220
# covers: src/lib/reviewers.ts src/run/review.ts src/run/findings.ts prompts/review-change.md prompts/address-findings.md prompts/partials/review-*.md
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

echo "== reviewers: the loop"
ADDRESS='An independent reviewer read your change on GitHub issue #1 "Add mul".'
NOTE='\*\*An independent reviewer read this change\.\*\*'

setup; C="$FAKE_CLAUDE_DIR"; go good
check "without REVIEWERS: no call, no step, nothing in run.json or the prompts" 'accepted && [ "$(calls codex)" = 0 ] && ! grep -q "8b\." <<<"$OUT" && [ "$(rjq "[has(\"reviewers\"), has(\"findings\")] | join(\" \")")" = "false false" ] && ! grep -q "findings\.md" "$C"/*.prompt'

rv; go good
check "nothing found: one pass" 'accepted && [ "$(calls codex) $(calls implementer)" = "1 1" ] && [ "$(rjq ".reviewers | map(.status) | join(\" \")")" = reviewed ] && grep -q "== 8b\.1 reviewers (pass 1): codex" <<<"$OUT"'
check "Codex reads at high effort" 'grep -q -- "-c model_reasoning_effort=high" "$C/codex-1.args"'
check "the verifier is told of no findings" '! grep -q "$NOTE" "$C/verifier-1.prompt"'

rv; f important true null "" | result 1; go good
check "one finding, fixed: reviewed again, then accepted" 'accepted && [ "$(calls codex) $(calls implementer)" = "2 2" ] && [ "$(answers)" = "F1 fixed done" ]'
check "the author gets the finding in its own session" '[ "$(head -n 1 "$C/implementer-2.prompt")" = "$ADDRESS" ] && grep -q -- "--resume sess-fake" "$C/implementer-2.args" && ! grep -q "{{" "$C/implementer-2.prompt"'
check "the second pass knows the answers and the commit of the first" 'grep -q "findings\.md" "$C/codex-2.prompt" && grep -qF "was started at commit \`$(rjq ".reviewers[0].sha")\`" "$C/codex-2.prompt" && ! grep -q "$NOTE" "$C"/codex-*.prompt'
check "an answer costs no round: accepted in round 1" '[ "$(rjq "[.rounds_to_accept, (.rounds | map(.turn) | join(\",\"))] | join(\" \")")" = "1 build,findings" ] && grep -q "fresh session, round 2)" "$FAKE_GH_DIR/prs/body.md" && ! grep -q "round 2 of" "$FAKE_GH_DIR/prs/body.md"'

rv; f important true null "" | result 1; f critical true null "" | result 2; go good
check "a fix that brings a new finding: a third pass" 'accepted && [ "$(calls codex) $(calls implementer)" = "3 3" ] && [ "$(answers)" = "F1 fixed done; F2 fixed done" ] && [ "$(rjq .rounds_to_accept)" = 1 ]'

rv; f important true null "" | result 1; says_in findings-reply-1 "F1: declined — the spec asks for it"; touch "$C/findings-nocommit-1"; go good
check "all declined: no second pass, the checks stand" 'accepted && [ "$(calls codex) $(calls implementer)" = "1 2" ] && [ ! -e "$(last_run_dir)/gates-2.log" ] && [ "$(rjq ".rounds[1] | [.checks, (.gates | test(\"GREEN\"))] | join(\" \")")" = "pass true" ]'
check "the verifier is told, and sees the reason" '! grep -q "$NOTE" "$C/verifier-1.prompt" && grep -q "$NOTE" "$C/verifier-2.prompt" && grep -qx "Answer so far: declined — the spec asks for it" "$C/verifier-2.findings"'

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
check "the task itself is wrong: the agent is not asked, the human is" '[ "$RC" -eq 6 ] && [ "$(rjq .reason_category)" = spec_question ] && [ "$(calls codex) $(calls implementer)" = "1 1" ] && [ "$(rjq ".findings[0] | \"\(.in_task) \(.human)\"")" = "true asked" ]'

rv; { f important true null ""; f important true null ""; } | result 1; says_in findings-reply-1 $'F1: declined — the spec asks for it\nF2: fixed — done'
{ f important true '"F1"' ""; f minor true null ""; } | result 2; go good
check "declined, repeated without evidence: not asked again" 'accepted && [ "$(calls codex) $(calls implementer)" = "2 2" ] && [ "$(answers)" = "F1 declined the spec asks for it; F2 fixed done; F3 null null" ]'
check "the pull request has what the last pass found" 'pr_body | grep -q "^- F3 \[minor\]"'
rv; { f important true null ""; f important true null ""; } | result 1; says_in findings-reply-1 $'F1: declined — the spec asks for it\nF2: fixed — done'
f important true '"F1"' "a failing case" | result 2; go good
check "declined, repeated with evidence: asked once more" 'accepted && [ "$(calls codex) $(calls implementer)" = "3 3" ] && [ "$(head -n 1 "$C/implementer-3.prompt")" = "$ADDRESS" ] && [ "$(answers)" = "F1 fixed done; F2 fixed done" ]'

rv; { f important true null ""; f minor true null ""; } | result 1; f critical true '"F2"' "" | jq -c '.[0].body = "It loses data."' | result 2; go good
check "a minor one that turns out critical: the agent is asked for it" 'accepted && [ "$(calls codex) $(calls implementer)" = "3 3" ] && [ "$(head -n 1 "$C/implementer-3.prompt")" = "$ADDRESS" ] && grep -q "to be answered: F2$" <<<"$OUT" && [ "$(answers)" = "F1 fixed done; F2 fixed done" ] && [ "$(rjq ".findings[1].severity")" = critical ] && grep -qx "> It loses data\." "$C/codex-3.findings"'
check "a reviewer is told when to repeat such a one" 'grep -q "unless it is worse than the file says" "$C/codex-2.prompt"'

finish
