# shellcheck shell=bash disable=SC2034,SC2120,SC2154
# What the suites reviews, reviews-guard share.
review() { REVIEW_OUT="$("${B}factory-code-review" "$@" 2>&1)"; REVIEW_RC=$?; RV="$(ls -td "$ST"/reviews/2* 2>/dev/null | head -n 1)"; }
