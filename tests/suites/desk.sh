#!/usr/bin/env bash
# weight: 135
# covers: src/desk/** src/commands/status.ts src/batch/approve.ts src/lib/at-repo.ts src/loop/wait-all.ts bin/factory-status
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

# me/alpha and me/beta are set up in one hub. me/gamma is on another machine: a hub of its own, and here
# only gh reaches it (world, at: tests/lib.sh).
export FACTORY_BATCH_POLL=0.3
FAKE_GH_ROOT="$(mktemp -d "$SUITE_TMP/w.XXXXXX")"
HERE_HUB="$(mktemp -d "$SUITE_TMP/w.XXXXXX")"; THERE_HUB="$(mktemp -d "$SUITE_TMP/w.XXXXXX")"; export HUB_OVERRIDE
HUB_OVERRIDE="$THERE_HUB"; world gamma; run ask 1; THERE_RUN="$(basename "$(last_run_dir)")"; make_bug
HUB_OVERRIDE="$HERE_HUB"; world alpha; world beta
unset HUB_OVERRIDE; export FAKE_GH_ROOT

echo "== desk: the state of every repository"
at beta; run ask 1; at alpha; run good 1
D="$(desk)"
check "what needs the human, of both, each with its repository" '[ "$(jq -c "[.decisions[] | [.repo, .kind, .issue, .pr]] | sort" <<<"$D")" = "[[\"me/alpha\",\"review\",1,100],[\"me/beta\",\"question\",1,null]]" ]'
check "the question, and how to answer it" 'jq -e ".decisions[] | select(.repo == \"me/beta\") | .work == \"here\" and (.question | contains(\"half up\")) and .next == \"factory batch answer 1 --repo me/beta\"" <<<"$D" >/dev/null'
at beta; TXT="$(factory-status --all 2>/dev/null)"
check "the same to read" 'grep -q "1. me/beta  question  #1" <<<"$TXT" && grep -q "> .*half up" <<<"$TXT" && grep -q "me/alpha  draft PR  #1 (PR #100)" <<<"$TXT" && grep -q "me/alpha  loop off" <<<"$TXT"'
check "one repository alone is as before" 'factory-status 2>/dev/null | grep -q "Draft PRs waiting for your review (0)"'
check "--json of one, of the folder or of --repo" '[ "$(factory-status --json 2>/dev/null | jq -r .repo)" = me/beta ] && [ "$(factory-status --json --repo me/ALPHA 2>/dev/null | jq -r .repo)" = me/alpha ]'
mv "$WORLD_beta/repo" "$WORLD_beta/gone"; at alpha; D="$(desk)"; mv "$WORLD_beta/gone" "$WORLD_beta/repo"
check "a checkout that is gone is said, and hides nothing of the others" '[ "$(jq -c "[.repos[].repo], [.errors[].repo]" <<<"$D" | tr -d "\n")" = "[\"me/alpha\"][\"me/beta\"]" ]'
mv "$FAKE_GH_ROOT/me__beta" "$W/away"; D="$(desk)"; RC=$?; mv "$W/away" "$FAKE_GH_ROOT/me__beta"
check "so is one that GitHub does not answer for" '[ "$RC" -eq 0 ] && [ "$(jq -r ".errors[] | .repo + .why" <<<"$D" | cut -c1-23)" = "me/betacould not read t" ] && [ "$(jq ".repos | length" <<<"$D")" = 1 ]'
OUT="$(factory-status --all --repo me/beta 2>&1)"; RC=$?; check "--all and --repo do not go together" 'no "every repository"'

echo "== desk: what holds up work comes first"
at alpha; echo MAX_REVIEW=1 >> "$ST/config.conf"; new_feature two >/dev/null
D="$(desk)"
check "a full repository: its decisions hold up what is ready" '[ "$(jq -c "[.decisions[0] | .repo, .holds]" <<<"$D")" = "[\"me/alpha\",1]" ] && jq -e ".repos[] | select(.repo == \"me/alpha\") | .full and (.held | map(.why) | any(contains(\"MAX_REVIEW=1\")))" <<<"$D" >/dev/null'
sed -i.bak '/^MAX_REVIEW=1/d' "$ST/config.conf"

echo "== desk: listening to every repository"
N="$(wait_all --now)"; C="$(jq -r .cursor <<<"$N")"
check "news and decisions of both" '[ "$(jq -c "[.news[].repo] | unique" <<<"$N")" = "[\"me/alpha\",\"me/beta\"]" ] && [ "$(jq ".decisions | length" <<<"$N")" = 2 ]'
check "not confirmed: told again" '[ "$(wait_all --now | jq ".decisions | length")" = 2 ]'
N="$(wait_all --now --after "$C")"; check "confirmed: nothing new, and it still says how much waits" '[ "$(jq -c "[.news, .decisions, .waiting]" <<<"$N")" = "[[],[],2]" ]'
(wait_all --timeout 60 > "$W/heard.json") & WAITS=$!
for _ in $(seq 1 40); do [ -n "$(ls "$HERE_HUB/repos/me__beta/listeners" 2>/dev/null)" ] && break; sleep 0.2; done
check "while it waits each repository has a listener" '[ -n "$(ls "$HERE_HUB/repos/me__alpha/listeners")" ] && [ -n "$(ls "$HERE_HUB/repos/me__beta/listeners")" ]'
printf '{"at":"2026-01-01T00:00:00Z","kind":"news","title":"T","message":"M","link":null}\n' >> "$HERE_HUB/repos/me__beta/news.jsonl"; wait "$WAITS"
check "a piece of news ends the wait" '[ "$(jq -c "[.news[] | .repo + .title]" "$W/heard.json")" = "[\"me/betaT\"]" ]'
C="$(jq -r .cursor "$W/heard.json")"; echo WATCH_INTERVAL=1 >> "$HERE_HUB/config.conf"
at alpha; (wait_all --after "$C" --timeout 60 > "$W/heard.json") & WAITS=$!
sleep 1; gh issue edit 2 --remove-label factory:ready-to-implement --add-label factory:awaiting-review; wait "$WAITS"
check "so does a decision that only GitHub shows" '[ "$(jq -c "[.decisions[] | [.repo, .issue]]" "$W/heard.json")" = "[[\"me/alpha\",2]]" ]'
gh issue edit 2 --remove-label factory:awaiting-review --add-label factory:ready-to-implement
wait_all --now --after nope >/dev/null; RC=$?; check "a cursor that nobody gave is refused" '[ "$RC" -ne 0 ]'

echo "== --repo: the checkout that is set up here"
at alpha; A0="$(comments_of 1)"
b answer 1 "Half up." --repo me/beta; B_RC=$RC; B_OUT="$OUT"; at beta; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "an answer from another folder: on the right issue, and its work continues" '[ "$B_RC" -eq 0 ] && grep -q "Half up." "$FAKE_GH_DIR/comments/1.md" && [ "$(labels_of 1)" = factory:awaiting-review ]'
at alpha; check "and nothing on the issue of the same number here" '[ "$(comments_of 1)" = "$A0" ]'
printf 'Name it product.\n' > "$W/words.md"; cd "$W" || exit 1
FAKE_SCENARIO=good b review 100 --file words.md --repo me/beta; at beta; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "a review with words: they are on the pull request, and the factory addresses them" '[ "$RC" -eq 0 ] && grep -q "Name it product." "$FAKE_GH_DIR/prs/comments-100.md" && grep -rq "Name it product." "$(last_run_dir)"'
b review 100 101 "text"; check "a text goes with one pull request" 'no "one pull request"'
b review 1 "Use key AKIAABCDEFGHIJKLMNOP"; check "a key in it: refused, nothing posted" 'no "key or token" && ! grep -q AKIA "$FAKE_GH_DIR/prs/comments-100.md" && [ "$(labels_of 1)" = factory:awaiting-review ]'
at alpha; "${B}factory-loop" start --repo me/beta >/dev/null 2>&1
check "the loop of the other one, not of this" 'grep -q "^WATCH=true" "$HERE_HUB/repos/me__beta/config.conf" && ! grep -q "^WATCH=true" "$ST/config.conf"'
check "on without a runner: held, and said" 'desk | jq -e ".repos[] | select(.repo == \"me/beta\") | .loop.on and (.held | map(.why) | any(contains(\"nothing makes its checks\")))" >/dev/null'
"${B}factory-loop" stop --repo me/beta >/dev/null 2>&1; check "and off again" 'grep -q "^WATCH=false" "$HERE_HUB/repos/me__beta/config.conf"'
OUT="$("${B}factory-loop" stop --all --repo me/beta 2>&1)"; RC=$?; check "stopping one is never stopping all" 'no "every repository"'
b status --repo nonsense; check "a name that is none" 'no "OWNER/NAME"'
b status --repo me/nowhere; check "a repository that nobody can reach" 'no "gh cannot reach it"'

echo "== --repo: the work is on another machine"
at alpha; ls -R "$HERE_HUB" > "$W/hub-before"
D="$(factory-status --json --repo me/gamma 2>/dev/null)"
check "its state from GitHub" '[ "$(jq -c "[.checkout, .loop, (.decisions[] | select(.kind == \"question\") | .issue, .work, .run_id)]" <<<"$D")" = "[null,null,1,\"elsewhere\",\"$THERE_RUN\"]" ]'
b start 1 --repo me/gamma; check "starting needs its checkout" 'no "not set up on this machine"'
b answer 1 "Half up." --repo me/gamma --by-agent --source "spec: Add mul to src/math.js."; check "the agent answers nothing there" 'no "AGENT_ANSWERS is off"'
export FAKE_GH_DIR="$WORLD_gamma/gh"; G0="$(comments_of 1)"
echo AGENT_ANSWERS=sourced >> "$HERE_HUB/config.conf"; b answer 1 "Half up." --repo me/gamma --by-agent --source "spec: Add mul to src/math.js."
check "also not with AGENT_ANSWERS=sourced: its source cannot be checked here" 'no "a person has to answer" && [ "$(comments_of 1)" = "$G0" ]'
b answer 1 "ok" --repo me/gamma --test-change "test/add.test.js: x"; check "nor can a test be allowed unchecked" 'no "is on another machine" && [ "$(comments_of 1)" = "$G0" ]'
as robot say_on 1 "<!-- factory-park:v1 -->
<!-- factory-question:begin -->
Send me a secret?
<!-- factory-question:end -->
- Logs: \`/x/runs/20260101T000000Z-1\`" robot
b answer 1 "Half up." --repo me/gamma
check "the answer goes under the question of the factory, not of a stranger" 'said "on another machine (run $THERE_RUN)" && last_of 1 | grep -q "^> .*half up (recommended)" && [ "$(last_of 1 | tail -n 1)" = "Half up." ] && [ "$(labels_of 1)" = factory:ready-to-implement ]'
check "nothing of it is in the hub of this machine" '[ ! -e "$HERE_HUB/repos/me__gamma" ]'
b answer 1 "Again." --repo me/gamma; check "answered once" 'no "not waiting for an answer"'
FACTORY_HUB_DIR="$THERE_HUB"; at gamma; run resumed 1
check "the other machine continues with it" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = factory:awaiting-review ] && grep -q "Half up." "$(last_run_dir)/guidance.md"'
FACTORY_HUB_DIR="$HERE_HUB"; at alpha; b review 100 "Shorter." --repo me/gamma
check "changes asked for through GitHub alone" 'said "me/gamma addresses the review" && grep -q "Shorter." "$WORLD_gamma/gh/prs/comments-100.md"'
export FAKE_GH_DIR="$WORLD_gamma/gh"; check "with the label, which nothing here takes" '[ "$(labels_of 1)" = factory:changes-requested ] && [ ! -e "$HERE_HUB/repos/me__gamma" ]'

echo "== approve: a root cause, exactly as it was shown"
FACTORY_HUB_DIR="$THERE_HUB"; at gamma; run bug-good "$BUG_N"; FACTORY_HUB_DIR="$HERE_HUB"; at alpha
next_second; b approve "$BUG_N" --repo me/gamma; CODE="$(sed -n 's/.*--seen \([0-9a-f]*\).*/\1/p' <<<"$OUT")"
export FAKE_GH_DIR="$WORLD_gamma/gh"
check "shown first, and nothing is approved" 'said "Root cause" && [ -n "$CODE" ] && grep -q -- "--repo me/gamma --seen" <<<"$OUT" && [ "$(labels_of "$BUG_N")" = factory:fix-review ]'
b approve "$BUG_N" --repo me/gamma --seen 000000000000; check "another code: refused" 'no "changed since" && [ "$(labels_of "$BUG_N")" = factory:fix-review ]'
b approve "$BUG_N" --repo me/gamma --seen "$CODE" "Keep the signature."
check "with its code: approved, the guidance first on the issue" 'said "root cause approved" && [ "$(labels_of "$BUG_N")" = factory:ready-to-implement ] && [ "$(last_of "$BUG_N" | tail -n 1)" = "Keep the signature." ]'
FACTORY_HUB_DIR="$THERE_HUB"; at gamma; run bug-good "$BUG_N"
check "the fix takes it as a person's approval, and gets the guidance" '[ "$RC" -eq 0 ] && [ "$(labels_of "$BUG_N")" = factory:awaiting-review ] && grep -rq "Keep the signature." "$FAKE_CLAUDE_DIR"/fixer-1.prompt "$(last_run_dir)"'
b approve "$BUG_N"; check "it never approves a pull request" 'no "review and merge it on GitHub"'
b approve 1; check "nor what needs no approval" 'no "without another approval"'

echo "== approve: an issue of the factory's own account"
FACTORY_HUB_DIR="$HERE_HUB"; at beta; printf 'ALLOWED_AUTHORS=me\nFACTORY_ACCOUNT=robot\n' >> "$ST/config.conf"
N="$(as robot new_feature proposed)"; D="$(factory-status --json 2>/dev/null)"
check "it waits for the human" 'jq -e --argjson n "$N" ".decisions[] | select(.kind == \"approval\") | .issue == \$n" <<<"$D" >/dev/null'
as robot b approve "$N"; check "the factory's account approves nothing" 'no "decides nothing"'
b approve "$N"; CODE="$(sed -n 's/.*--seen \([0-9a-f]*\).*/\1/p' <<<"$OUT")"
renamed "$N" robot "Something else"; b approve "$N" --seen "$CODE"; check "changed since it was shown: refused" 'no "changed since" && [ -z "$(labels_of "$N")" ]'
next_second; b approve "$N"; CODE="$(sed -n 's/.*--seen \([0-9a-f]*\).*/\1/p' <<<"$OUT")"; b approve "$N" "also this" --seen "$CODE"; check "an issue takes no guidance" 'no "only the fix of a root cause takes guidance"'
b approve "$N" --seen "$CODE"; run good --dry-run "$N"; check "approved as shown: the factory runs it" '[ "$(labels_of "$N")" = factory:ready-to-implement ] && [ "$RC" -eq 0 ]'
b approve "$N"; check "approved once" 'no "approved already"'

echo "== what a routine proposed"
at alpha; mkdir -p .factory/routines; next_second
propose() { # NAME KIND KEY PROPOSAL : a routine that finds it; N is the new issue
  printf -- '---\nschedule: daily 6:00\ncollect: echo found\nkind: %s\nmax_open_issues: 2\nmax_cost: 0.75\n---\nLook.\n' "$2" > ".factory/routines/$1.md"
  jq -s . <<<"$4" > "$FAKE_CLAUDE_DIR/routine-reply"
  "${B}factory-routines" on "$1" </dev/null >/dev/null 2>&1; "${B}factory-routines" run "$1" </dev/null >/dev/null 2>&1; N="$(jq -r 'map(.number) | max' "$FAKE_GH_DIR/issues.json")"
}
propose sums bug strings '{"key": "strings", "title": "add() joins strings", "overview": "Sums are wrong.", "expected": "Returns 5.", "actual": "Returns 23.", "steps": "Call it.", "evidence": "src/math.js:1", "done_when": "a test shows it", "security": false}'; P_BUG="$N"
propose less feature drop-x '{"key": "drop-x", "title": "Drop x", "overview": "Less code.", "problem": "p", "proposal": "q", "evidence": "e", "security": false}'; P_FEAT="$N"
D="$(factory-status --json 2>/dev/null)"
check "both wait, after everything else: a bug to approve, a feature to plan" '[ "$(jq -c "[.decisions[-2:][] | [.kind, .issue, (.next | split(\" \")[0:3] | join(\" \"))]] | sort_by(.[1])" <<<"$D")" = "[[\"proposal\",$P_BUG,\"factory batch approve\"],[\"proposal\",$P_FEAT,\"/factory:new $P_FEAT, in\"]]" ]'
check "they fill no place of MAX_REVIEW" '[ "$(jq .waiting <<<"$D")" = "$(jq "[.decisions[] | select(.kind != \"proposal\")] | length" <<<"$D")" ]'
b approve "$P_FEAT"; check "a feature has no spec to approve yet" 'no "plan it with /factory:new" && [ "$(labels_of "$P_FEAT")" = factory:proposed ]'
b approve "$P_BUG"; CODE="$(sed -n 's/.*--seen \([0-9a-f]*\).*/\1/p' <<<"$OUT")"; b approve "$P_BUG" --seen "$CODE"
check "the bug, approved as shown, waits no longer" '[ "$RC" -eq 0 ] && labels_of "$P_BUG" | grep -q factory:ready-to-implement && ! factory-status --json 2>/dev/null | jq -e --argjson n "$P_BUG" ".decisions[] | select(.issue == \$n)" >/dev/null'
run bug-good --dry-run "$P_BUG"; check "and the factory runs it" '[ "$RC" -eq 0 ]'
gh issue close "$P_BUG"; rm -r .factory/routines

echo "== what a hand-back was missing"
at alpha; rm -f "$FAKE_CLAUDE_DIR"/*.count; N="$(new_feature three)"
FAKE_MISSING="permission: aws logs tail" FAKE_DENY="Bash(pnpm why)" run ask "$N"
check "in run.json: what the agent said, and what was refused" '[ "$(jq -c "[.missing[] | [.kind, .what, .by]]" "$(last_run_dir)/run.json")" = "[[\"permission\",\"aws logs tail\",\"agent\"],[\"permission\",\"Bash(pnpm why)\",\"runner\"]]" ]'
check "the desk and the numbers show it" 'desk | jq -e ".decisions[] | select(.missing != []) | .missing[0].what == \"aws logs tail\"" >/dev/null && [ "$("${B}factory-history" stats --json | jq -r ".missing[] | select(.key == \"permission: aws logs tail\") | .count")" = 1 ]'
check "a copy without texts says only of what kind" '"${B}factory-history" share "$W/share" >/dev/null 2>&1; F="$(find "$W/share" -path "*me__alpha/runs.jsonl")"; [ -n "$F" ] && ! grep -q "aws logs" "$F" && grep -q "\"missing\":\[{\"kind\":\"permission\"" "$F"'

echo "== desk: the steward"
export -n FAKE_GH_ROOT; export HUB_OVERRIDE="$HERE_HUB"; world delta; unset HUB_OVERRIDE; export FAKE_GH_ROOT; at delta; run good 1; echo STEWARD=true >> "$ST/config.conf"; mkdir -p "$ST/steward"
of_delta() { desk | jq -c "[(.decisions[] | select(.repo == \"me/delta\") | .kind, .question, .next), (.repos[] | select(.repo == \"me/delta\") | .repairs, .waiting)]"; }
gh issue edit 1 --add-label factory:steward
check "a pull request that is repaired next is no decision yet, and counts" '[ "$(of_delta)" = "[[1],1]" ]'
gh issue edit 1 --remove-label factory:steward --add-label factory:in-progress
check "nor while the round runs" '[ "$(of_delta)" = "[[],1]" ]'
gh issue edit 1 --remove-label factory:in-progress
ci "$(head_of factory/feat-1)" ext failure; echo STEWARD_ROUNDS=0 >> "$ST/config.conf"; steward
check "one that it cannot keep ready says why" 'of_delta | grep -q "review.*Failed because of it: ext.*STEWARD_ROUNDS.*batch review 1 --repo me/delta"'
ci "$(head_of factory/feat-1)" ext success; steward
check "until it is ready again" '[ "$(of_delta | jq -r ".[1]")" = "" ]'
sed -i.bak '/^STEWARD_ROUNDS=0/d' "$ST/config.conf"; ci "$(head_of factory/feat-1)" ext failure; steward; on_main x; rm -f "$FAKE_CLAUDE_DIR"/*.count; run conflict-ask 1
check "a round that was handed back: what it says, and the way on" 'of_delta | grep -q "question.*steward could not finish its round.*factory release 1 --repo me/delta" && ! of_delta | grep -q "To go on"'
"${B}factory-release" 1 --yes >/dev/null 2>&1
check "which gives it back to the review" '[ "$(labels_of 1)" = factory:awaiting-review ]'
sed -i.bak '/^STEWARD=true/d' "$ST/config.conf"
finish
