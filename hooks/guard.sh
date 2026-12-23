#!/bin/sh
# PreToolUse guard for unattended factory runs (src/commands/guard.ts): exit 2 blocks the tool call
# and shows the reason to the agent. Active only when the runner sets FACTORY_RUN=1, so your
# interactive sessions are unaffected. Any failure of the guard itself blocks too.
[ "${FACTORY_RUN:-}" = 1 ] || exit 0
self="$0"
while [ -L "$self" ]; do
  link="$(readlink "$self")"
  case "$link" in /*) self="$link" ;; *) self="$(dirname "$self")/$link" ;; esac
done
node "$(dirname "$self")/../src/boot.cjs" guard && exit 0
exit 2
