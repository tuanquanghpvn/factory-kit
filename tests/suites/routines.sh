#!/usr/bin/env bash
# weight: 90
# covers: src/routines/** src/commands/routines.ts prompts/routine.md settings/routine.json bin/factory-routines tests/suites/lib/routines.sh
# shellcheck disable=SC2016,SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/routines.sh
. "$(dirname "$0")/lib/routines.sh"

echo "== off by default"
world
rt list --json
check "every template is there, and none is on" '[ "$(jq ".routines | length" <<<"$OUT")" = 18 ] && jq -e ".routines | all(.on | not)" <<<"$OUT" >/dev/null'
check "what one needs is told" 'jq -e ".routines[] | select(.name == \"bundle-size\") | .state == \"needs something\" and .needs[0].word == \"collect\"" <<<"$OUT" >/dev/null'
rt; check "the list for people" '[ "$RC" -eq 0 ] && grep -q "^Routines: 0 on" <<<"$OUT" && grep -q "sums \[this repository\]  Look at the sums." <<<"$OUT"'
"${B}factory-status" > "$W/status" 2>&1
check "status says nothing of proposals" '! grep -q "Proposals of routines" "$W/status"'

echo "== on: only after a preview of this text"
rt on sums --yes
check "--yes alone is refused" '[ "$RC" -eq 1 ] && grep -q "not previewed yet" <<<"$OUT" && [ "$(asked)" = 0 ]'
rt run sums
check "nor does a text of the repository run that nobody looked at" '[ "$RC" -eq 1 ] && grep -q "have not seen this text" <<<"$OUT"'
rt on sums
check "without a terminal it is the preview, and stays off" '[ "$RC" -eq 0 ] && grep -q "Not turned on: this was the preview" <<<"$OUT" && grep -q "would be a new bug issue" <<<"$OUT" && grep -q "Returns 23." <<<"$OUT"'
check "the preview shows the command before it runs, and creates nothing" 'grep -q "cat \"\$EVIDENCE\"" <<<"$OUT" && [ "$(issues_of)" = 0 ] && ! jq -e .routines.sums.on "$ST/routines/state.json" >/dev/null'
check "what it cost counts for the day" '"${B}factory-loop" status --json | jq -e ".budget.spent_last_24h == 0.25" >/dev/null'
echo "# more" >> .factory/routines/sums.md; rt on sums --yes
check "another text needs another preview" '[ "$RC" -eq 1 ] && grep -q "not previewed yet" <<<"$OUT"'
routine sums; rt on sums --yes
check "then --yes turns it on" '[ "$RC" -eq 0 ] && grep -q "sums: on (proposes), next .*loop is off here" <<<"$OUT" && jq -e ".routines.sums | .on and .mode == \"propose\"" "$ST/routines/state.json" >/dev/null && [ "$(asked)" = 1 ]'
check "nothing of it is in the repository" '[ -z "$(git status --porcelain | grep -v "^?? .factory/")" ] && [ "$(find .factory -type f)" = .factory/routines/sums.md ]'

echo "== a look creates issues that wait"
rt run sums; N="$(jq -r 'map(.number) | max' "$FAKE_GH_DIR/issues.json")"
check "one issue, with its own label and the kind, not ready" '[ "$RC" -eq 0 ] && [ "$(issues_of)" = 1 ] && [ "$(labels_of "$N")" = "factory:proposed" ] && [ "$(kind_of "$N")" = "factory:bug" ]'
check "it says who proposed it and how to approve or reject" 'body_of "$N" | grep -q "Proposed by the .sums. routine.*factory:ready-to-implement. label on. Close it to reject"'
check "the session: read-only role, its limit, no server, the evidence, the goal" 'grep -q "FACTORY_ROLE=routine" "$C/routine-2.env" && grep -q -- "--permission-mode dontAsk.*--strict-mcp-config.*--max-budget-usd 0.75" "$C/routine-2.args" && grep -q "gives 23" "$C/routine-2.evidence" && grep -q "Look at the sums" "$C/routine-2.prompt"'
SET="$(ls -td "$ST"/routines/runs/*/ | head -n 1)settings.json"
check "its settings: no edit, no GitHub, no network, no plugin of the factory" 'jq -e "(.permissions.deny | index(\"Edit\") and index(\"Bash(gh:*)\") and index(\"WebFetch\")) and .permissions.allow == [\"TodoWrite\"] and .enabledPlugins[\"factory@factory-kit\"] == false" "$SET" >/dev/null'
check "its worktree is gone" '[ ! -e "$WTD/routine-sums" ] && [ "$(git worktree list | wc -l)" -eq 1 ]'
check "news with the number" 'grep -q "1 proposal from sums.*#$N add() joins strings" "$ST/news.jsonl"'
"${B}factory-status" > "$W/status" 2>&1
check "status shows it under proposals, not under ready" 'grep -A1 "^Proposals of routines waiting for your approval (1)" "$W/status" | grep -q "#$N .*put factory:ready-to-implement on" && ! grep -A3 "^Ready to run" "$W/status" | grep -q "#$N "'
rt run sums
check "the same finding again: known" '[ "$(fates)" = duplicate ] && [ "$(issues_of)" = 1 ] && grep -q "open: .add() joins strings. (key add-strings, from sums)" "$C/routine-3.prompt"'

echo "== the guard keeps a routine from writing"
guard() { jq -n --arg c "$1" '{tool_name: "Bash", tool_input: {command: $c}}' | FACTORY_RUN=1 FACTORY_ROLE=routine FACTORY_WORKTREE="$PWD" FACTORY_BASE_SHA=x bash "$KIT_SRC/hooks/guard.sh" 2>/dev/null; }
check "reading passes; commit, gh, and git options that write or read elsewhere do not" 'guard "git log -3 -- src" && ! guard "git commit -m x" && ! guard "gh issue list" && ! guard "git log --output=x" && ! guard "git diff --no-index /etc/hosts x"'
check "nor do those options cut short, quoted, or a pager that is a program" '! guard "git blame --cont=/etc/hosts README.md" && ! guard "git log --outp=x" && ! guard "git diff --no-i /etc/hosts x" && ! guard "git log --ext" && ! guard "git blame \"--contents=/etc/hosts\" x" && ! guard "git blame --con\\tents=/etc/hosts x" && ! guard "git grep --open=sh x" && ! guard "git grep -Osh x"'
check "options that look like them pass" 'guard "git log --oneline --no-merges --color=never --text --cached -- src" && guard "git show --no-patch HEAD"'
check "nor an edit" '! jq -n "{tool_name: \"Write\", tool_input: {file_path: \"x\"}}" | FACTORY_RUN=1 FACTORY_ROLE=routine bash "$KIT_SRC/hooks/guard.sh" 2>/dev/null'

echo "== approving"
run good; check "an unapproved proposal is not run" '[ "$(labels_of "$N")" = "factory:proposed" ]'
run good "$N"; check "not even when named" '[ "$RC" -ne 0 ] && [ "$(labels_of "$N")" = "factory:proposed" ]'
FAKE_GH_ACTOR=stranger gh issue edit "$N" --add-label factory:ready-to-implement; run good "$N"
check "the ready label of someone else does not approve it" '[ "$RC" -eq 6 ] && [ "$(jq -r .reason_category "$(last_run_dir)/run.json")" = not_approved ] && [ "$(labels_of "$N")" = "factory:proposed,factory:needs-info" ]'
check "it says how to approve it" 'grep -q "A routine of the factory proposed this issue.*Putting that label on it approves it" "$FAKE_GH_DIR/comments/$N.md"'
ready me "$N"; next_second; gh issue edit "$N" --remove-label factory:ready-to-implement; FAKE_GH_ACTOR=stranger gh issue edit "$N" --add-label factory:ready-to-implement; run good "$N"
check "nor does it after you took yours off" '[ "$RC" -eq 6 ] && [ "$(why)" = not_approved ]'
ready me "$N"; run good "$N"
check "yours does: it runs as any bug, up to the root cause" '[ "$RC" -eq 0 ] && [ "$(labels_of "$N")" = "factory:proposed,factory:fix-review" ]'
"${B}factory-status" > "$W/status" 2>&1
check "and is no proposal any more" '! grep -q "Proposals of routines" "$W/status"'
rm .factory/routines/sums.md; routine less feature; found "$(feature_of drop-x "Drop x")"; rt preview less; rt run less; F="$(jq -r 'map(.number) | max' "$FAKE_GH_DIR/issues.json")"
check "a feature proposal leads to /factory:new" '[ "$(labels_of "$F")" = "factory:proposed" ] && [ -z "$(kind_of "$F")" ] && body_of "$F" | grep -q "/factory:new N"'
gh issue edit "$F" --add-label factory:ready-to-implement; run good "$F"
check "the ready label does not start it, and says what does" '[ "$RC" -eq 6 ] && [ "$(labels_of "$F")" = "factory:proposed,factory:needs-info" ] && grep -q "/factory:new $F" "$FAKE_GH_DIR/comments/$F.md"'

echo "== rejected, and the limits"
world; rt preview sums; rt run sums; N="$(jq -r 'map(.number) | max' "$FAKE_GH_DIR/issues.json")"
gh issue close "$N"; rt run sums
check "closed without being built: never again" '[ "$(fates)" = rejected ] && [ "$(issues_of)" = 1 ]'
gh issue edit "$N" --remove-label factory:proposed; rt run sums
check "without its label it is forgotten" '[ "$(fates)" = created ]'
found "$(bug_of b B)" "$(bug_of c C)"; rt run sums
check "max_open_issues: the rest goes to the digest" '[ "$(fates)" = "created,digest" ] && grep -q "1 more in the digest" "$ST/news.jsonl"'
A="$(asked)"; rt run sums
check "none left: Claude is not called" '[ "$(outcome)" = full ] && [ "$(asked)" = "$A" ]'
rt digest; check "the digest has its text" 'grep -q "^## C$" <<<"$OUT" && grep -q "Returns 23." <<<"$OUT"'
NEW="$(date -u +%Y-%m-%dT%H:%M:%SZ)"; world; echo 'ROUTINES_MAX_WEEKLY=1' >> "$ST/config.conf"; export FAKE_GH_CREATED="$NEW"
routine more; rt preview sums; rt preview more; rt run sums; found "$(bug_of d D)"; rt run more
check "ROUTINES_MAX_WEEKLY holds for all routines together" '[ "$(fates)" = digest ] && [ "$(issues_of)" = 1 ]'
FACTORY_ROUTINES_NOW=$(( $(date +%s) + 8 * 86400 )); export FACTORY_ROUTINES_NOW; rt run more; unset FACTORY_ROUTINES_NOW FAKE_GH_CREATED
check "a week later there is room, and the digest no longer has it" '[ "$(fates)" = created ] && [ "$(jq length "$ST/routines/digest.json")" = 0 ]'

echo "== the message on Telegram"
world; found "$(bug_of a A)" "$(bug_of b B)" "$(bug_of c C)"; rt preview sums
mkdir -p "$W/bin"; printf '#!/usr/bin/env bash\ncat >> "$FAKE_GH_DIR/telegram.log"\necho "{\\"ok\\":true}"\n' > "$W/bin/curl"; chmod +x "$W/bin/curl"
printf 'token\n42\n' > "$FACTORY_HUB_DIR/telegram.conf"; OLD_PATH="$PATH"; export PATH="$W/bin:$PATH"; rt run sums; export PATH="$OLD_PATH"
N="$(jq -r 'map(.number) | max' "$FAKE_GH_DIR/issues.json")"; GH=https://github.com/me/demo/issues
# The body is in curl's config, where \" and \\ are escaped.
sed -n 's/^data-binary = "\(.*\)"$/\1/p' "$FAKE_GH_DIR/telegram.log" | sed 's/\\\(["\\]\)/\1/g' | jq -r .text > "$W/text"
printf '%s\n' "ℹ️ 2 proposals from sums" "#$((N - 1)) A" "🔗 $GH/$((N - 1))" "" "#$N B" "🔗 $GH/$N" "" "1 more in the digest: X" "" "📦 me/demo" > "$W/want"
check "each issue with its own link, then what was kept back" 'sed "s/^\(1 more in the digest: \).*/\1X/" "$W/text" | diff "$W/want" -'

echo "== security findings"
world; found "$(bug_of inject "Query takes any text" true)"; export FAKE_GH_VISIBILITY=PUBLIC; rt preview sums
found "$(bug_of inject "Query takes any text")"; rt run sums
check "what a preview called a security finding stays one" '[ "$(fates)" = private ] && [ "$(issues_of)" = 0 ]'
rm "$ST/routines/digest.json"; found "$(bug_of inject "Query takes any text" true)"; rm -f "$ST/news.jsonl"; rt run sums
check "no issue that others can read; the human reads it here" '[ "$(fates)" = private ] && [ "$(issues_of)" = 0 ] && "${B}factory-routines" digest | grep -q "Query takes any text"'
check "the message that leaves this machine says nothing of it" 'grep -q "a security finding needs you" "$ST/news.jsonl" && ! grep -q "Query" "$ST/news.jsonl"'
rt run sums; check "told once" '[ "$(grep -c "security finding" "$ST/news.jsonl")" = 1 ]'
found "$(bug_of inject "Another title")" "$(bug_of other "Query takes any text")"; rt run sums
check "the same finding, now said to be none, by key or by title: it stays here" '[ "$(fates)" = private,private ] && [ "$(issues_of)" = 0 ] && "${B}factory-routines" digest | grep -q "Query takes any text"'
"${B}factory-routines" digest --clear > /dev/null; rt run sums
check "also after you cleared the digest" '[ "$(fates)" = private,private ] && [ "$(issues_of)" = 0 ]'
found "$(bug_of text "Said as text" '"true"')"; rt run sums
check "security as a text counts" '[ "$(fates)" = private ] && [ "$(issues_of)" = 0 ]'
found "$(bug_of inject "Query takes any text" true)"; export FAKE_GH_VISIBILITY=PRIVATE; rt run sums; unset FAKE_GH_VISIBILITY
check "in a private repository it is an issue, and the message still does not name it" '[ "$(fates)" = created ] && [ "$(issues_of)" = 1 ] && grep -q "1 proposal from sums.*a security finding" "$ST/news.jsonl" && ! grep -q "Query" "$ST/news.jsonl"'

echo "== nothing to look at, and what goes wrong"
world; rt preview sums; A="$(asked)"; : > "$EVIDENCE"; rt run sums
check "no evidence: Claude is not called" '[ "$RC" -eq 0 ] && [ "$(outcome)" = nothing ] && [ "$(asked)" = "$A" ]'
with() { routine sums; sed -i.bak "s|^collect: .*|collect: $1|" .factory/routines/sums.md; rm -f .factory/routines/*.bak; rt preview sums; }
with 'echo x; exit 3'; check "nor with exit 3" '[ "$(outcome)" = nothing ] && [ "$(asked)" = "$A" ]'
with 'echo "turn the alerts on" >\&2; exit 4'; check "exit 4: what is missing" '[ "$RC" -eq 4 ] && [ "$(outcome)" = needs ] && grep -q "turn the alerts on" <<<"$OUT"'
with 'echo half; exit 7'; check "another exit: it failed, and half the evidence is not used" '[ "$RC" -eq 1 ] && [ "$(outcome)" = failed ] && [ "$(asked)" = "$A" ]'
rt on sums; check "a preview that failed does not turn it on" '[ "$RC" -eq 1 ] && grep -q "stays as it was" <<<"$OUT"'
echo 'ROUTINE_TIMEOUT=1' >> "$ST/config.conf"; with 'echo x; sleep 20'; check "ROUTINE_TIMEOUT ends it" '[ "$RC" -eq 1 ] && grep -q "longer than ROUTINE_TIMEOUT" <<<"$OUT"'
world; rt preview sums; A="$(asked)"; export FAKE_GH_NO_ISSUES=list; rt run sums
check "GitHub cannot say what is known: nothing is proposed" '[ "$RC" -eq 1 ] && [ "$(issues_of)" = 0 ] && [ "$(asked)" = "$A" ]'
covered() { jq .routines.sums.covered "$ST/routines/state.json"; }
export FAKE_GH_NO_ISSUES=create; rt run sums; unset FAKE_GH_NO_ISSUES
check "GitHub refuses the issue: it failed, is told and kept, and the next look covers the same time" '[ "$RC" -eq 1 ] && [ "$(outcome)" = failed ] && [ "$(fates)" = failed ] && grep -q "routine sums failed" "$ST/news.jsonl" && "${B}factory-routines" digest | grep -q "Returns 23" && [ "$(covered)" = 0 ]'
rt run sums; check "and it comes again" '[ "$RC" -eq 0 ] && [ "$(fates)" = created ] && [ "$(jq length "$ST/routines/digest.json")" = 0 ] && [ "$(covered)" -gt 0 ]'

world; rt preview sums; found "$(big_bug 4000)" "$(bug_of a A)"; rt run sums
check "one too large for GitHub: kept with the reason, and the look goes on" '[ "$RC" -eq 0 ] && [ "$(outcome)" = done ] && [ "$(fates)" = digest,created ] && [ "$(issues_of)" = 1 ] && "${B}factory-routines" digest | grep -q "GitHub allows 65536"'
gh issue close "$(jq -r 'map(.number) | max' "$FAKE_GH_DIR/issues.json")"; found "$(bug_of b B)" "$(bug_of c C)"; mkdir -p "$ST/templates"; echo "{{HANDOFF}}" > "$ST/templates/issue-bug.md"; rt run sums
check "a template that is not valid: the same, for each, and you are told" '[ "$RC" -eq 0 ] && [ "$(outcome)" = done ] && [ "$(fates)" = digest,digest ] && grep -q "sums kept 2 proposals in the digest" "$ST/news.jsonl" && "${B}factory-routines" digest | grep -q "must contain the line {{BUG_REPORT}}"'
rm "$ST/templates/issue-bug.md"; echo "<!-- factory-bug:begin -->" > "$ST/templates/bug-report.md"; rt preview sums
check "also that of the report, and a preview says so" '[ "$RC" -eq 0 ] && [ "$(outcome)" = done ] && [ "$(fates)" = digest,digest ] && grep -q "B  (kept in the digest: .*contains a factory marker" <<<"$OUT"'
rm "$ST/templates/bug-report.md"; rt run sums; check "repaired: they become issues" '[ "$RC" -eq 0 ] && [ "$(fates)" = created,created ]'

echo "== what changes on GitHub while it looks"
world; rt preview sums; export FAKE_DURING='echo x > "$FAKE_GH_DIR/b"; gh issue create --title "add() joins strings" --body-file "$FAKE_GH_DIR/b"'; rt run sums; unset FAKE_DURING
check "someone wrote it down meanwhile: known" '[ "$(fates)" = duplicate ] && [ "$(issues_of)" = 0 ]'
found "$(bug_of a A)" "$(bug_of b B)"; export FAKE_GH_ALSO=B; rt run sums; unset FAKE_GH_ALSO
check "also between two of its issues" '[ "$(fates)" = created,duplicate ] && [ "$(issues_of)" = 1 ]'
found "$(bug_of c C)"; export FAKE_DURING='touch "$FAKE_GH_DIR/down"'; rt run sums; unset FAKE_DURING; rm "$FAKE_GH_DIR/down"
check "GitHub is away by then: kept in the digest, nothing created" '[ "$RC" -eq 1 ] && [ "$(outcome)" = failed ] && [ "$(issues_of)" = 1 ] && "${B}factory-routines" digest | grep -q "^## C$"'
routine slow; sed -i.bak 's/^collect: .*/collect: echo x; sleep 3/' .factory/routines/slow.md; rm -f .factory/routines/*.bak; found; rt preview slow; rt run slow
check "the next look covers what happened during this one" 'jq -e ".routines.slow | .covered > 0 and .covered <= .last.at - 3" "$ST/routines/state.json" >/dev/null'

echo "== built, or only looked into"
world; rt preview sums; rt run sums; N="$(jq -r 'map(.number) | max' "$FAKE_GH_DIR/issues.json")"; gh issue edit "$N" --add-label factory:fix-review; gh issue close "$N"; rt run sums
check "closed at its root cause: rejected" '[ "$(fates)" = rejected ] && [ "$(issues_of)" = 1 ]'
jq -n --arg h "factory/fix-$N" '[{number: 900, title: "x", headRefName: $h, state: "CLOSED"}]' > "$FAKE_GH_DIR/prs.json"; rt run sums
check "nor does a pull request that was closed count" '[ "$(fates)" = rejected ]'
jq '.[0].state = "MERGED"' "$FAKE_GH_DIR/prs.json" > "$W/prs" && mv "$W/prs" "$FAKE_GH_DIR/prs.json"; rt run sums
check "merged: it can come back" '[ "$(fates)" = created ] && [ "$(issues_of)" = 2 ]'
world; rt preview sums
export FAKE_SCENARIO=no-json; rt run sums; check "a reply without a list" '[ "$RC" -eq 1 ] && grep -q "no valid list" <<<"$OUT"'
export FAKE_SCENARIO=api-error; rt run sums; check "a call that failed" '[ "$RC" -eq 1 ] && grep -q "Authentication error" <<<"$OUT" && last_look | jq -r .note | grep -q "Authentication error"'
check "the news says so and where to read it, not what the session said" 'tail -n 1 "$ST/news.jsonl" | grep -q "the Claude Code call failed (exit 1); what it said: .*/run.json" && ! grep -q "Authentication error" "$ST/news.jsonl"'
export FAKE_SCENARIO=good; rm "$EVIDENCE"; rt run sums
check "the same for what collect printed" '[ "$RC" -eq 1 ] && grep -q "collect ended with 1: .*No such file" <<<"$OUT" && tail -n 1 "$ST/news.jsonl" | grep -q "collect ended with 1; what it said: .*/run.json" && ! grep -q "No such file" "$ST/news.jsonl"'

echo "== mode auto"
world; routine less feature; rt on less --auto
check "a routine for maintenance may use it" '[ "$RC" -eq 0 ] && grep -q "Turn it on with: .*on less --auto --yes" <<<"$OUT"'
for r in vulnerable-dependencies production-errors; do rt on "$r" --auto; check "refused for $r" '[ "$RC" -eq 1 ] && grep -q "auto is refused" <<<"$OUT"'; done
mv .factory/routines/less.md .factory/routines/vulnerable-dependencies.md; sed -i.bak 's/kind: feature/kind: bug/' .factory/routines/vulnerable-dependencies.md; rt on vulnerable-dependencies --auto
check "also for the repository's own text of that name" '[ "$RC" -eq 1 ] && grep -q "auto is refused" <<<"$OUT"'
echo 'ALLOWED_AUTHORS="boss me"' >> "$ST/config.conf"
rt on sums --auto; rt on sums --auto --yes; found "$(bug_of a A)" "$(bug_of b B true)"; rt run sums; N="$(jq -r 'map(select(.title == "A"))[0].number' "$FAKE_GH_DIR/issues.json")"
check "what it finds is ready at once, a security finding is not" '[ "$(labels_of "$N")" = "factory:proposed,factory:ready-to-implement" ] && [ "$(labels_of $((N + 1)))" = "factory:proposed" ]'
run good "$N"; check "and runs, up to the root cause that you approve" '[ "$RC" -eq 0 ] && [ "$(labels_of "$N")" = "factory:proposed,factory:fix-review" ]'
rt off sums; check "off" '[ "$RC" -eq 0 ] && jq -e ".routines.sums.on | not" "$ST/routines/state.json" >/dev/null'

echo "== the factory's own account"
robot; C="$FAKE_CLAUDE_DIR"; export EVIDENCE="$W/evidence" FAKE_SCENARIO=good; echo x > "$EVIDENCE"; routine sums; found "$(bug_of zero zero)"; rt preview sums; rt run sums; N="$(jq -r 'map(.number) | max' "$FAKE_GH_DIR/issues.json")"
ready robot "$N"; run good "$N"; check "its label approves no proposal" '[ "$RC" -eq 6 ] && [ "$(why)" = not_approved ]'
ready me "$N"; run good "$N"; check "yours does" '[ "$RC" -eq 0 ] && [ "$(labels_of "$N")" = "factory:proposed,factory:fix-review" ]'
auto() { found "$(bug_of "$1" "$1")"; rt run sums; N="$(jq -r 'map(.number) | max' "$FAKE_GH_DIR/issues.json")"; }
rt on sums --auto; rt on sums --auto --yes; auto one
run good "$N"; check "mode auto: what you chose once holds, without a label of yours" '[ "$RC" -eq 0 ] && [ "$(labels_of "$N")" = "factory:proposed,factory:fix-review" ]'
gh issue close "$N"; auto two; rewritten "$N" robot; run good "$N"
check "...for the text the routine wrote, not for another" '[ "$RC" -eq 6 ] && [ "$(why)" = not_approved ]'
gh issue close "$N"; auto three; next_second; as me gh issue edit "$N" --remove-label factory:ready-to-implement; ready robot "$N"; run good "$N"
check "...and not after you took the label off" '[ "$RC" -eq 6 ] && [ "$(why)" = not_approved ]'
export FAKE_GH_ACTOR=me

echo "== production tools"
world; routine sums bug 'tools: true\n'; factory-tools add-mcp mcp__logs__search >/dev/null 2>&1; factory-tools add-cli "aws logs tail" >/dev/null 2>&1
FAKE_GH_VISIBILITY=PUBLIC rt preview sums; check "refused in a public repository" '[ "$RC" -eq 4 ] && grep -q ALLOW_TOOLS_ON_PUBLIC_REPO <<<"$OUT" && [ "$(asked)" = 0 ]'
rt preview sums; SET="$(ls -td "$ST"/routines/runs/*/ | head -n 1)settings.json"
check "with tools: true the session gets the granted ones" '[ "$RC" -eq 0 ] && allows "$SET" "mcp__logs__search" "Bash(aws logs tail:*)" && grep -q "aws logs tail" "$C/routine-1.prompt"'
routine sums; rt preview sums; SET="$(ls -td "$ST"/routines/runs/*/ | head -n 1)settings.json"
check "without it none" '! allows "$SET" "mcp__logs__search"'

echo "== new"
rt new bundle-size; check "a copy of the template, for this repository to change" '[ "$RC" -eq 0 ] && cmp -s .factory/routines/bundle-size.md "$KIT_SRC/routines/bundle-size.md" && grep -q "write its collect command" <<<"$OUT"'
rt on bundle-size; check "it needs its command first" '[ "$RC" -eq 4 ] && grep -q "It needs collect:" <<<"$OUT"'
rt new bundle-size; check "never overwritten" '[ "$RC" -eq 1 ] && grep -q "exists already" <<<"$OUT"'
rt new mine; rt preview mine; check "a blank one can be read" 'grep -q "^mine, from .factory/routines/mine.md" <<<"$OUT"'
rt new ../x; check "a name stays in the folder" '[ "$RC" -eq 1 ] && [ ! -e .factory/x.md ]'

finish
