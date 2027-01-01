#!/usr/bin/env bash
# weight: 40
# covers: bin/factory-qa src/commands/qa.ts src/qa/*.ts src/lib/reverts.ts src/lib/qa-guard.ts src/commands/guard.ts settings/qa.json prompts/qa-pr.md prompts/qa-flows.md prompts/partials/qa-rules.md tests/suites/lib/qa.sh
# shellcheck disable=SC2016,SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/qa.sh
. "$(dirname "$0")/lib/qa.sh"

echo "== which pull requests"
qw; merged 1721 me src/a.js; merged 1722 ann src/b.js; merged 1723 me src/a.js; merged 1710 me src/old.js; prepare
check "mine since the latest release, and how many of others" '[ "$RC" -eq 0 ] && [ "$(took)" = 1721,1723 ] && [ "$(jq -r "\"\(.others_untested) \(.since)\"" <<<"$OUT")" = "1 2026-12-20T00:00:00Z" ]'
check "what was asked for and what changed, for the plan" 'grep -q "^# #1721 Change src/a.js" "$Q/inputs/1721/pr.md" && grep -q "^+// #1721" "$Q/inputs/1721/change.diff" && ! grep -q 1723 "$Q/inputs/1721/change.diff"'
check "which ones changed the same files later" '[ "$(jq -c .later_on_same_files <<<"$OUT")" = "{\"1721\":[1723],\"1723\":[]}" ]'
prepare --all; check "everyone's; a prepared session where nothing was tested makes room" '[ "$(took)" = 1721,1722,1723 ]'
prepare 1710 '#1722'; check "by number: whoever wrote it, and however old" '[ "$(took)" = 1710,1722 ]'
qa --prepare 1799; check "one that is not there" '[ "$RC" -eq 1 ] && grep -q "#1799 is not a pull request" <<<"$ERR"'
add_pr 1801 me false open; qa --prepare 1801; check "one that is not merged" '[ "$RC" -eq 1 ] && grep -q "#1801 is not merged" <<<"$ERR"'
prepare --since 2026-12-22; check "from another day, which is kept" '[ "$(took)" = 1723 ] && prepare && [ "$(took)" = 1723 ]'
qa --prepare --since 2999-01-01; check "a day to come is refused" '[ "$RC" -eq 1 ]'
git revert --no-edit HEAD~1 >/dev/null; git push -q origin main; prepare --since 2026-12-20
check "a reverted one is left out, and named" '[ "$(git log -1 --format=%s)" = "Revert \"change src/a.js (#1723)\"" ] && [ "$(took)" = 1721 ] && [ "$(jq -c .reverted <<<"$OUT")" = "[1723]" ]'
qa --prepare --run x; check "one step in a command" '[ "$RC" -eq 1 ] && grep -q "one step" <<<"$ERR"'

echo "== a plan"
qw; merged 1721 me src/a.js; merged 1722 me src/b.js; prepare; qa --run "$ID"
check "none: nothing runs" '[ "$RC" -eq 1 ] && [ "$(calls qa)" = 0 ]'
plan 'del(.prs[1])'; qa --run "$ID"
check "one that leaves something out: said, and nothing runs" '[ "$RC" -eq 1 ] && grep -q "#1722 must be in the plan once" <<<"$ERR" && [ "$(calls qa)" = 0 ] && [ ! -e "$Q/results" ]'

echo "== testing"
plan '.prs[0].criteria += [{text: "On a phone.", source: "derived", how: "manual", why: "needs a phone"}] | .prs[1] = {number: 1722, skip: "only docs"}'
printf '%s\n' '{"tool_name":"Bash","tool_input":{"command":"curl -s https://dev.example.com/"}}' '{"tool_name":"Bash","tool_input":{"command":"curl -s https://evil.example.com/"}}' \
  '{"tool_name":"mcp__pw__open","tool_input":{"url":"https://dev.example.com/"}}' '{"tool_name":"mcp__pw__open","tool_input":{"url":"https://example.com/"}}' '{"tool_name":"mcp__mail__send","tool_input":{}}' '{"tool_name":"Edit","tool_input":{"file_path":"src/a.js"}}' > "$C/guard-calls"
echo 'echo picture > "$FACTORY_SCREENSHOTS/a.png"; jq -n -c --arg p "$QA_PASSWORD" "{type: \"assistant\", message: {content: [{type: \"text\", text: \$p}]}}"; echo "signed in as $QA_PASSWORD" >&2' > "$C/qa-do"
echo "{\"criteria\":[{\"number\":1,\"result\":\"pass\",\"saw\":\"Signed in with $SECRET and saw 5.\"}],\"costly\":[]}" > "$C/qa-result"
GH_TOKEN=gh-secret qa --run "$ID"
check "one session for each that is tested, and one for the main flows" '[ "$RC" -eq 0 ] && [ "$(calls qa) $(calls qaflows)" = "1 1" ] && [ "$(result 1721) $(result 1722)" = "manual skipped" ]'
check "it is told the criteria that it can test, and not what the author wrote" 'grep -q "^1\. It works\.$" "$C/qa-1.prompt" && ! grep -q "On a phone\|Changes it\." "$C/qa-1.prompt" && ! grep -q "{{" "$C/qa-1.prompt" "$C/qaflows-1.prompt" && grep -qx change.diff "$C/qa-1.context"'
check "the flows come from the skill, and name what is new" 'grep -q "^2\. Add two numbers$" "$C/qaflows-1.prompt" && grep -q "#1721 Change src/a.js (src/a.js)" "$C/qaflows-1.prompt"'
check "only DEV, only granted tools, no edits" '[ "$(tr "\n" " " < "$C/qa-1.guard")" = "Bash 0 Bash 2 mcp__pw__open 0 mcp__pw__open 2 mcp__mail__send 2 Edit 2 " ]'
check "the test account, and not the sign-in to GitHub" 'grep -qx "QA_PASSWORD=$SECRET" "$C/qa-1.env" && ! grep -q "GH_TOKEN" "$C/qa-1.env"'
check "Claude Code keeps no transcript of its own, and asks nobody" 'grep -q -- "--permission-mode dontAsk" "$C/qa-1.args" && grep -q -- "--no-session-persistence" "$C/qa-1.args"'
check "the password is nowhere in what is kept" '! grep -rqF "$SECRET" "$Q" && ! { gzip -dc "$Q"/results/1721/*.gz | grep -qF "$SECRET"; } && gzip -dc "$Q"/results/1721/*.gz | grep -q "\[QA_PASSWORD\]" && grep -q "Signed in with \[QA_PASSWORD\] and saw 5" "$Q/results/1721/result.json"'
check "pictures stay in the session, the worktree is gone" '[ -s "$Q/results/1721/screenshots/a.png" ] && [ ! -e "$WTD/qa" ] && [ "$(git worktree list | wc -l)" -eq 1 ]'
check "the report begins with the conclusion" '[ "$(head -n 1 <<<"$OUT")" = "# QA on DEV: Ready for PROD after your own tests" ] && grep -q "For a person: needs a phone" <<<"$OUT" && [ -s "$Q/report.md" ]'
qa --run "$ID"; check "again: the report, and nothing runs" '[ "$RC" -eq 0 ] && [ "$(calls qa)" = 1 ]'
prepare; check "results that were not posted are not lost to a new session" '[ "$RC" -eq 6 ] && grep -q "were not posted" <<<"$ERR"'

echo "== on GitHub"
ID="$(cat "$ST/qa/last")"; Q="$ST/qa/$ID"
post '{"post":[1799]}'; check "only what was tested" '[ "$RC" -eq 1 ] && grep -q "not in this session" <<<"$ERR"'
post '{"post":[1721,1722]}'
check "a comment that says an AI wrote it, and a label" '[ "$RC" -eq 0 ] && pr_says 1721 | grep -q "^🤖 \*\*AI note\*\* · QA on DEV · manual" && [ "$(qa_label 1721) $(qa_label 1722)" = "factory:qa-manual factory:qa-skipped" ] && pr_says 1722 | grep -q "only docs"'
qa --post "$ID"; check "again: no second comment" '[ "$RC" -eq 0 ] && [ "$(pr_says 1721 | grep -c "AI note")" = 1 ]'
prepare; check "nothing is left to test; what waits for a person is named" '[ "$RC" -eq 6 ] && [ "$(jq -r ".open_from_earlier[] | \"\(.number) \(.outcome)\"" <<<"$OUT")" = "1721 manual" ]'
ID="$(cat "$ST/qa/last")"; Q="$ST/qa/$ID"; qa --confirm 1722; check "only what waits for a person can be confirmed" '[ "$RC" -eq 1 ]'
qa --confirm 1721; check "a person tested the rest: passed, also in the report" '[ "$RC" -eq 0 ] && [ "$(qa_label 1721)" = factory:qa-passed ] && [ "$(head -n 1 "$Q/report.md")" = "# QA on DEV: Ready for PROD" ]'

finish
