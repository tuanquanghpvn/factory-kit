# shellcheck shell=bash disable=SC2034,SC2120,SC2154
# What the suites loop-order, loop-open share.
steps() { grep -oE '== [0-9]+[a-z]?\.[0-9]* ' <<<"$OUT" | tr -d '= ' | tr '\n' ' '; }   # in the order of the log
sent() { rjq '.sent_back | "\(.checks) \(.verifier) \(.reviewers)"'; }
by() { rjq '.rounds | map(.sent_back_by // "-") | join(" ")'; }
pushed_was_read() { [ "$(rjq '.head_sha == .reviewers[-1].sha')" = true ] && [ "$(git rev-parse "origin/$(rjq .branch)")" = "$(rjq .head_sha)" ]; }
one() { f important true null "" | "$@"; }   # COMMAND... : with one finding that has to be answered
