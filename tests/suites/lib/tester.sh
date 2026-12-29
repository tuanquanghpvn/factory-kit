# shellcheck shell=bash disable=SC2034,SC2120,SC2154
# What the suites tester, tester-stops, tester-wrong, tester-settings share.
tried() { rjq '[.tester[]? | .result] | join(",")'; }
FAIL1='{"criteria":[{"number":1,"result":"fail","steps":["Open /","Read the answer"],"expected":"mul 6","actual":"mul 5 <b>@someone</b>"}]}'
NOT='{"criteria":[{"number":1,"result":"could_not_check","reason":"There is no browser."}]}'
handed() { jq -r '.[0].comments[-1].body' "$FAKE_GH_DIR/issues.json"; }   # what the human reads
says() { printf '%s\n' "$2" > "$C/$1"; }
