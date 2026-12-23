#!/bin/sh
# gates.sh [fast|full] - deterministic verdict for the repository (or worktree) in the current
# folder. It ends with the FACTORY_GATES line. See src/commands/gates.ts.
self="$0"
while [ -L "$self" ]; do
  link="$(readlink "$self")"
  case "$link" in /*) self="$link" ;; *) self="$(dirname "$self")/$link" ;; esac
done
kit="$(cd "$(dirname "$self")/.." && pwd)"
exec node "$kit/src/boot.cjs" gates --here "$@"
