#!/usr/bin/env bash
# The reviewer "codex": Codex reads the change in its read-only sandbox. The runner calls this
# in the issue's worktree, with the FACTORY_REVIEW_* variables set. A script of the same name in
# the repository's data folder replaces it there. /factory:code-review always calls this one, also
# in a folder that is no repository (FACTORY_REVIEW_NO_REPO=1). FACTORY_CODEX_BIN: another codex.
set -euo pipefail

bin="${FACTORY_CODEX_BIN:-codex}"
command -v "$bin" >/dev/null 2>&1 || { echo "$bin is not installed"; exit 1; }
# Without the human's own Codex settings: their MCP servers can reach production.
set -- exec -s read-only --ephemeral --ignore-user-config --color never \
  --output-schema "$FACTORY_REVIEW_SCHEMA" -o "$FACTORY_REVIEW_OUT"
[ -z "${FACTORY_REVIEW_MODEL:-}" ] || set -- "$@" -m "$FACTORY_REVIEW_MODEL"
# Said here, since the human's settings are not read: without it the model's own default counts,
# which is lower and overlooks more.
[ -z "${FACTORY_REVIEW_EFFORT:-}" ] || set -- "$@" -c "model_reasoning_effort=$FACTORY_REVIEW_EFFORT"
[ "${FACTORY_REVIEW_NO_REPO:-}" != 1 ] || set -- "$@" --skip-git-repo-check
exec "$bin" "$@" - < "$FACTORY_REVIEW_PROMPT"
