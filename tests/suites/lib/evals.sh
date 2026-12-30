# shellcheck shell=bash disable=SC2034,SC2120,SC2154
# What the suites evals, evals-verdicts share.
# The evals of the verifier and the tester, without Claude: a stand-in answers.
T="$(mktemp -d "$SUITE_TMP/w.XXXXXX")"
ev() { OUT="$(bash "$HERE/evals/run.sh" "$@" 2>&1)"; RC=$?; }
