# shellcheck shell=bash disable=SC2034,SC2154
# What the suites still-open and still-open-runs share: what the description of a pull request lists as still open.
one() { f important true null "" | "$@"; }   # COMMAND... : with one finding that has to be answered
no_rounds() { echo 'VERIFIER_ROUNDS=0' >> "$ST/config.conf"; }   # the verifier sends nothing back
first_part() { pr_body | awk 'on { print; exit } /^<!-- factory-summary:begin/ { on = 1 }'; }
opens_with_it() { [ "$(first_part)" = "## Still open" ]; }
nothing_open() { ! pr_body | grep -q "Still open"; }
verified() { jq -e 'map(select(.number == 100))[0].labels // [] | map(.name) | index("factory:verified") != null' "$FAKE_GH_DIR/prs.json" >/dev/null; }
is_open() { section "Still open" | grep -qxF -- "- $1"; }   # LINE
updated() { [ "$RC" -eq 0 ] && [ "$(rjq .outcome)" = pr_updated ]; }
review_round() { next_second; add_review me review "${1:-Please document mul.}"; next_second; request_changes; go good; }
