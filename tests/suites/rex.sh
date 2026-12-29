#!/usr/bin/env bash
# weight: 15
# covers: src/commands/rex.ts
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

# fake_rex EXIT : notes how it was called and from which block (Rex opens the tab in the session of REX_BLOCK), and shows in $W/tab what the tab would.
fake_rex() {
  mkdir -p "$W/bin"; export PATH="$W/bin:$PATH"
  printf '#!/bin/sh\necho "$*" >> "%s/rex.args"\necho "$REX_BLOCK" > "%s/rex.block"\n[ %s = 0 ] || exit %s\nwhile [ "$1" != -- ]; do shift; done; shift\nexec "$@" > "%s/tab" 2>&1\n' "$W" "$W" "$1" "$1" "$W" > "$W/bin/rex"
  chmod +x "$W/bin/rex"
}
batch() { FAKE_SCENARIO=good "${B}factory-batch" start 1 >/dev/null 2>&1; "${B}factory-batch" wait >/dev/null 2>&1; }

echo "== REX_TABS: a tab shows the run"
setup; fake_rex 0; echo REX_TABS=true >> "$ST/config.conf"
export FAKE_SLEEP=60 FAKE_SLEEP_ROLE=verifier; batch & BATCH=$!
until_so 'grep -q "implementer-1 | > Bash npm test" "$W/tab" 2>/dev/null'
check "what the agent says and calls, while the run works" 'grep -q "implementer-1 | working as implementer" "$W/tab" && grep -q "implementer-1 | > Bash npm test" "$W/tab"'
agents_go; wait "$BATCH"; unset FAKE_SLEEP FAKE_SLEEP_ROLE
check "one tab, named after the issue, that does not take the focus" '[ "$(wc -l < "$W/rex.args" | tr -d " ")" = 1 ] && grep -q -- "--focus=false --label #1 " "$W/rex.args"'
check "the log of the run" 'grep -q "^\[factory\] run: " "$W/tab"'
check "it ends with the run" 'until_so "! pgrep -f \"boot.cjs rex $ST\" >/dev/null"'

echo "== REX_TABS: the tab opens in the session that runs the loop, not where the worker was started"
setup; fake_rex 0; echo REX_TABS=true >> "$ST/config.conf"
"${B}factory-loop" start >/dev/null 2>&1; "${B}factory-loop" pause >/dev/null 2>&1   # it runs, and starts nothing itself
REX_BLOCK=block:loop "${B}factory-loop" run >/dev/null 2>&1 & LR=$!
until_so '[ -e "$ST/loop-runner/pid" ]'
REX_BLOCK=block:worker batch
check "the loop runs in another session: there" '[ "$(cat "$W/rex.block")" = block:loop ]'
kill "$LR"; wait "$LR" 2>/dev/null
setup; fake_rex 0; echo REX_TABS=true >> "$ST/config.conf"
REX_BLOCK=block:worker batch
check "no loop runs: where the worker was started" '[ "$(cat "$W/rex.block")" = block:worker ]'

echo "== REX_TABS: a Rex that fails changes nothing; off by default"
setup; fake_rex 4; echo REX_TABS=true >> "$ST/config.conf"; batch
check "the issue gets its pull request" '[ -s "$W/rex.args" ] && [ "$(labels_of 1)" = "factory:awaiting-review" ]'
setup; fake_rex 0; batch
check "off: Rex is not called" '[ ! -e "$W/rex.args" ] && [ "$(labels_of 1)" = "factory:awaiting-review" ]'

finish
