# shellcheck shell=bash
# Tokens from files, as Compose secrets give them: GH_TOKEN_FILE names the file with GH_TOKEN, and so on.
# Read by docker/entrypoint.sh, and by a shell that "docker compose exec" opens, which skips that.
for v in GH_TOKEN CLAUDE_CODE_OAUTH_TOKEN ANTHROPIC_API_KEY; do
  f="${v}_FILE"; f="${!f:-}"
  if [ -z "$f" ] || [ -n "${!v:-}" ]; then continue; fi
  if [ -r "$f" ]; then export "$v=$(cat "$f")"; else echo "[factory] ${v}_FILE: $f cannot be read" >&2; fi
done
unset v f
