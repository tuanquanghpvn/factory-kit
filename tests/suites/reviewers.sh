#!/usr/bin/env bash
# weight: 200
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

echo "== reviewers: settings"
setup
check "off by default" '[ "$("${B}factory-status" --paths | jq -c .reviewers)" = "[]" ]'
mkdir -p .factory; echo 'REVIEWERS="codex"' > .factory/config.conf; OUT="$("${B}factory-status" --paths 2>&1 >"$W/p.json")"
check "the repository's own settings cannot turn one on" '[ "$(jq -c .reviewers "$W/p.json")" = "[]" ] && grep -q "REVIEWERS is not a shared setting" <<<"$OUT"'
rm -r .factory
echo 'REVIEWERS="claude nope"' >> "$ST/config.conf"; run good
check "an unknown name: refused before the claim, the issue stays ready" '[ "$RC" -eq 5 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && [ "$(jq -r "[.outcome,.reason_category]|join(\" \")" "$(last_run_dir)/run.json")" = "preflight_failed reviewer_config" ] && grep -q "reviewers/nope.sh" <<<"$OUT" && [ ! -e "$FAKE_CLAUDE_DIR/implementer.count" ]'
check "--paths shows a name without a script" '[ "$("${B}factory-status" --paths | jq -c .reviewers)" = "[{\"name\":\"claude\",\"source\":\"built in\"},{\"name\":\"nope\",\"source\":null}]" ]'
mkdir -p "$ST/reviewers"; echo 'exit 0' > "$ST/reviewers/nope.sh"
check "a script in the data folder is found" '[ "$("${B}factory-status" --paths | jq -c "[.reviewers[].source]")" = "[\"built in\",\"$ST/reviewers/nope.sh\"]" ]'
echo 'REVIEWER_ROUNDS=abc' >> "$ST/config.conf"; run good
check "a setting that is not a number: the same, and run.json keeps it as written" '[ "$RC" -eq 5 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && [ "$(jq -c "[.reason_category, .config.REVIEWERS, .config.REVIEWER_ROUNDS]" "$(last_run_dir)/run.json")" = "[\"reviewer_config\",\"claude nope\",\"abc\"]" ]'

# A run that only finishes, and a review round, have no reviewers: the same setting does not stop them.
setup; mkdir "$W/bin"
cat > "$W/bin/gh" <<SH
#!/usr/bin/env bash
case "\$*" in "issue edit "*"--add-label factory:awaiting-review"*) exit 1 ;; esac
exec "$HERE/fake/gh" "\$@"
SH
chmod +x "$W/bin/gh"; P="$PATH"; PATH="$W/bin:$PATH"; run good; PATH="$P"
echo 'REVIEWERS="nope"' >> "$ST/config.conf"; ready_again 1; run good
check "a run that only finishes an open pull request goes on" '[ "$RC" -eq 0 ] && grep -q "its pull request is open already" <<<"$OUT" && [ "$(labels_of 1)" = "factory:awaiting-review" ]'
next_second; add_review me comment "Explain the rounding."; next_second; request_changes; run good
check "a review round goes on" '[ "$RC" -eq 0 ] && [ "$(jq -r .outcome "$(last_run_dir)/run.json")" = pr_updated ]'

# settings_problem ASSIGNMENTS -> RC, OUT : what check_reviewers says about them.
settings_problem() { OUT="$(bash -c "set -euo pipefail; . \"$KIT_SRC/lib/common.sh\"; load_config; $1; check_reviewers" 2>&1)"; RC=$?; }
says() { [ "$RC" -eq 1 ] && [ "$(wc -l <<<"$OUT" | tr -d ' ')" = 1 ] && grep -qF -- "$1" <<<"$OUT"; }
settings_problem 'REVIEWERS="claude claude"'
check "a name given twice is a problem" 'says "claude twice"'
settings_problem 'REVIEWERS="../x"'
check "a name that is a path is a problem" 'says "../x"'
settings_problem 'REVIEWERS="*"'
check "a name is never taken for a file pattern" 'says "'"'*'"'"'
settings_problem 'REVIEWERS=claude REVIEWER_ROUNDS=0'
check "no rounds is a problem" 'says "REVIEWER_ROUNDS"'
settings_problem 'REVIEWERS=claude REVIEWER_ROUNDS=3 REVIEWER_TIMEOUT=abc'
check "a timeout that is not a number is a problem" 'says "REVIEWER_TIMEOUT"'
settings_problem 'REVIEWERS=claude REVIEWER_ROUNDS=3'
check "claude with the default numbers is fine" '[ "$RC" -eq 0 ] && [ -z "$OUT" ]'
settings_problem 'REVIEWERS="" REVIEWER_ROUNDS=0'
check "without reviewers the rounds do not matter" '[ "$RC" -eq 0 ] && [ -z "$OUT" ]'
settings_problem 'REVIEWERS="" REVIEWER_TIMEOUT=abc'
check "nor does the timeout" '[ "$RC" -eq 0 ] && [ -z "$OUT" ]'

finish
