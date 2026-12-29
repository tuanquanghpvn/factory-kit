#!/usr/bin/env bash
# weight: 30
# covers: src/run/** src/commands/run.ts
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# The main ways through the factory, once each. tests/run.sh --changed always runs it.
prs() { jq length "$FAKE_GH_DIR/prs.json" 2>/dev/null || echo 0; }

echo "== smoke: a feature, and the changes that a person asks for"
setup; go good
check "a feature: its draft pull request waits for you" 'accepted && [ "$(labels_of 1)" = factory:awaiting-review ] && remote_has factory/feat-1 && pr_body | grep -q "^## Changes"'
next_second; add_review me review "Please document mul."; next_second; request_changes; go good
check "you ask for changes: the same pull request gets them" '[ "$RC" -eq 0 ] && [ "$(rjq .outcome)" = pr_updated ] && [ "$(labels_of 1)" = factory:awaiting-review ] && [ "$(prs)" = 1 ]'

echo "== smoke: a bug"
setup; make_bug; go bug-good "$BUG_N"
check "its cause waits for your approval, and nothing is pushed" '[ "$RC" -eq 0 ] && [ "$(labels_of "$BUG_N")" = factory:fix-review ] && [ "$(prs)" = 0 ]'
approve "$BUG_N"; go bug-good "$BUG_N"
check "approved: fixed, with its draft pull request" 'accepted && [ "$(labels_of "$BUG_N")" = factory:awaiting-review ] && remote_has "factory/fix-$BUG_N"'

echo "== smoke: a question"
setup; go ask
check "the agent asks: the issue comes back to you, without a pull request" '[ "$RC" -eq 6 ] && [ "$(labels_of 1)" = factory:needs-info ] && [ "$(prs)" = 0 ]'
next_second; say_on 1 "Half up."; ready_again 1; go ask
check "answered: it goes on to the pull request" 'accepted && [ "$(labels_of 1)" = factory:awaiting-review ]'

finish
