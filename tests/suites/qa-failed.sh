#!/usr/bin/env bash
# weight: 25
# covers: src/qa/*.ts src/lib/reverts.ts src/code-review/subject.ts
# shellcheck disable=SC2016,SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/qa.sh
. "$(dirname "$0")/lib/qa.sh"

# bug_of_1722 [N] : the bug issue for it, or for N, its number in BUG_N.
bug_of_1722() {
  printf '%s\n' '# Adding gives 23' "Found by QA in #${1:-1722}" '## Expected behavior' '2 and 3 give 5.' '## Actual behavior' '23.' '## Steps to reproduce' 'Add 2 and 3 on DEV.' > "$ST/docs/bugs/qa.md"
  BUG_N="$("${B}factory-bug" --report "$ST/docs/bugs/qa.md" --title "Adding gives 23" --done-when "a test fails before and passes after" 2>/dev/null)"; BUG_N="${BUG_N##*/}"
}

echo "== a failure"
qw; merged 1721 me src/a.js; merged 1722 me src/b.js; merged 1723 ann src/b.js; prepare; plan '.prs[1].criteria += [{text: "It has --> no end", source: "derived", how: "manual", why: "x"}]'; echo "$BROKEN" > "$C/qa-result-2"; qa --run "$ID"
check "others were merged on the same files: it cannot just stay out" '[ "$(result 1722)" = failed ] && head -n 1 <<<"$OUT" | grep -q "Not ready" && grep -q "#1723 changed the same files later" <<<"$OUT"'
post '{"post":[1721,1722],"issues":{"1722":[1750]}}'
check "how to do it again, without calling anyone" '[ "$RC" -eq 0 ] && [ "$(qa_label 1722)" = factory:qa-failed ] && pr_says 1722 | grep -q "1. Open https://dev.example.com/" && pr_says 1722 | grep -q "Bug: #1750"'
check "the hidden line has what did not pass, and one end" '[ "$(pr_says 1722 | head -n 1 | grep -o -- "-->" | wc -l)" -eq 1 ] && pr_says 1722 | head -n 1 | grep -q "^<!-- factory-qa:v1 {"'
qa --try-revert 1722; check "a revert that is clean here, and who built on it" '[ "$RC" -eq 0 ] && [ "$(jq -c "[.clean, .later, .conflicts]" <<<"$OUT")" = "[false,[1723],[\"src/b.js\"]]" ]'
qa --try-revert 1721; check "one that is clean" '[ "$(jq -c "[.clean, .later]" <<<"$OUT")" = "[true,[]]" ] && jq -r .command <<<"$OUT" | grep -q "^git revert [0-9a-f]*$" && [ -z "$(git status --porcelain)" ]'

echo "== its fix"
bug_of_1722; merged 1725 me src/b.js "Fixes it." "fix/bug-$BUG_N"; BRANCH="$(sed -n 's/^BUG_BRANCH_PREFIX=//p' "$KIT_SRC/defaults.conf" | tr -d '"' | awk '{print $1}')"
jq --arg h "${BRANCH}$BUG_N" 'map(if .number == 1725 then .headRefName = $h else . end)' "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"
prepare; check "brings along what did not pass" '[ "$(took)" = 1725 ] && [ "$(jq -c ".pull_requests[0] | [.issue, .approved, (.carried[0] | .from, (.criteria | map(.result)))]" <<<"$OUT")" = "[$BUG_N,[\"2 and 3 give 5.\"],1722,[\"fail\",\"could_not_check\"]]" ]'
check "in its own words" '[ "$(jq -r ".pull_requests[0].carried[0].criteria[1].text" <<<"$OUT")" = "It has --> no end" ]'
plan; rm -f "$C"/qa*.count "$C"/qa-result*; echo '{"criteria":[{"number":1,"result":"pass","saw":"5"},{"number":2,"result":"pass","saw":"5"},{"number":3,"result":"fail","steps":["Add"],"expected":"5","actual":"23"},{"number":4,"result":"pass","saw":"x"}]}' > "$C/qa-result"; qa --run "$ID"
check "that fails again: so does the fix" '[ "$(result 1725)" = failed ] && grep -qx -- "- failed: #1725, #1722" <<<"$OUT"'
qa --discard "$ID"; prepare; plan; rm "$C/qa-result"; qa --run "$ID"
check "that passes: both are ready" '[ "$(result 1725)" = passed ] && [ "$(head -n 1 <<<"$OUT")" = "# QA on DEV: Ready for PROD" ]'
post '{"post":[1725]}'; check "and both get the result" '[ "$RC" -eq 0 ] && [ "$(qa_label 1725) $(qa_label 1722)" = "factory:qa-passed factory:qa-passed" ] && pr_says 1722 | grep -q "tested again with #1725"'
prepare; check "nothing is open any more" '[ "$RC" -eq 6 ] && [ "$(jq -c .open_from_earlier <<<"$OUT")" = "[]" ]'

echo "== both in one session"
qw; merged 1722 me src/b.js; prepare; plan '.prs[0].criteria += [{text: "Signs in with '"$SECRET"'.", source: "derived", how: "manual", why: "x"}]'; echo "$BROKEN" > "$C/qa-result"; qa --run "$ID"; post '{"post":[1722]}'
check "no password in the hidden line either" '[ "$RC" -eq 0 ] && pr_says 1722 | head -n 1 | grep -q "Signs in with \[QA_PASSWORD\]" && ! pr_says 1722 | grep -qF "$SECRET" && ! grep -qF "$SECRET" "$Q/results/1722/result.json"'
bug_of_1722; merged 1725 me src/b.js "Fixes it." "${BRANCH}$BUG_N"
echo "pr view 1722" > "$FAKE_GH_DIR/refuse"; qa --prepare; check "GitHub does not say what has to be shown: no session without it" '[ "$RC" -eq 1 ] && grep -q "did not show #1722" <<<"$ERR"'; rm "$FAKE_GH_DIR/refuse"
prepare 1722 1725; plan; rm -f "$C"/qa*.count "$C/qa-result"; echo "$BROKEN" > "$C/qa-result-1"; qa --run "$ID"; post '{"post":[1722,1725]}'
check "its own test counts, not what the fix showed" '[ "$RC" -eq 0 ] && [ "$(result 1722) $(result 1725)" = "failed passed" ] && [ "$(qa_label 1722) $(qa_label 1725)" = "factory:qa-failed factory:qa-passed" ]'

echo "== merge commits"
qw; merged 1721 me src/a.js; sha1="$(git rev-parse HEAD)"
merge_revert() { git checkout -q -b "$1"; git revert --no-edit ${4:-} "$2" >/dev/null; git checkout -q main; git merge -q --no-ff -m "Merge $1" "$1"; git push -q origin main; }
merge_revert one "$sha1"; sha2="$(git rev-parse HEAD)"; prepare; check "a revert that came with one" '[ "$RC" -eq 6 ] && [ "$(jq -c .reverted <<<"$OUT")" = "[1721]" ]'
merge_revert two "$sha2" x "-m1"; prepare; check "and one that was taken back" '[ "$RC" -eq 0 ] && [ "$(took)" = 1721 ]'

echo "== whose words count"
qw; merged 1722 me src/b.js; prepare; plan; echo "$BROKEN" > "$C/qa-result"; qa --run "$ID"; post '{"post":[1722]}'
jq 'map(.comments |= map(.author.login = "stranger"))' "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"
bug_of_1722; merged 1725 me src/b.js "Fixes it." "${BRANCH}$BUG_N"
prepare; check "a comment of somebody else brings nothing along" '[ "$(took)" = 1725 ] && [ "$(jq -c ".pull_requests[0].carried" <<<"$OUT")" = "[]" ]'

bug_of_1722 9999; merged 1726 me src/c.js "Fixes it." "${BRANCH}$BUG_N"; prepare 1726
check "a number that is not there stops nothing, and is said" '[ "$RC" -eq 0 ] && [ "$(took)" = 1726 ] && grep -q "#9999, which one of the pull requests fixes, does not exist" <<<"$ERR"'

echo "== an account with the words of a result"
qw; (umask 077; printf 'QA_USER=test\nQA_PASSWORD=pass\nQA_PIN=2027\n' > "$ST/qa.env"); merged 1721 me src/a.js; merged 1722 me src/b.js; prepare; plan
echo "$GONE" > "$C/qa-result-1"; qa --run "$ID"
check "changes no result" '[ "$(result 1721)" = not_tested ] && head -n 1 <<<"$OUT" | grep -q "Not ready" && grep -q -- "- not tested: .*#1721" <<<"$OUT"'

finish
