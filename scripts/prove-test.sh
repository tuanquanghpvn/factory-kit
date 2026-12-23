#!/bin/sh
# prove-test.sh BASE TEST_CMD TEST_FILE... - a test that passes without the fix proves nothing.
# See src/commands/prove-test.ts.
self="$0"
while [ -L "$self" ]; do
  link="$(readlink "$self")"
  case "$link" in /*) self="$link" ;; *) self="$(dirname "$self")/$link" ;; esac
done
kit="$(cd "$(dirname "$self")/.." && pwd)"
exec node "$kit/src/boot.cjs" prove-test "$@"
