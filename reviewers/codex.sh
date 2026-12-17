#!/usr/bin/env bash
# The reviewer "codex": Codex reads the change in its read-only sandbox. The runner calls this
# in the issue's worktree, with the FACTORY_REVIEW_* variables set. A script of the same name in
# the repository's data folder replaces it.
set -euo pipefail

command -v codex >/dev/null 2>&1 || { echo "codex is not installed"; exit 1; }
# Without the human's own Codex settings: their MCP servers can reach production.
set -- exec -s read-only --ephemeral --ignore-user-config --color never \
  --output-schema "$FACTORY_REVIEW_SCHEMA" -o "$FACTORY_REVIEW_OUT"
[ -z "${FACTORY_REVIEW_MODEL:-}" ] || set -- "$@" -m "$FACTORY_REVIEW_MODEL"
exec codex "$@" - < "$FACTORY_REVIEW_PROMPT"
