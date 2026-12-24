#!/usr/bin/env bash
# What the container does when it starts: "loop" (the default) runs the factory, anything else is a
# command to run instead, such as bash.
set -euo pipefail
say() { echo "[factory] $*" >&2; }

# Process ids of another container mean nothing here, so two of them must not work in one hub, whatever they
# run: each would take the other's locks for those of the dead. The kernel frees this one when the
# container ends, however it ends.
mkdir -p "$CLAUDE_CONFIG_DIR" "$FACTORY_HUB_DIR"
exec 9> "$FACTORY_HUB_DIR/container.lock"
flock -n 9 || { say "another container works with these volumes already (use docker compose exec for a second shell)"; exit 1; }

# shellcheck source=tokens.sh
. "$(dirname "$0")/tokens.sh"

# The plugins belong to the image, so that a new image brings the new factory. All else in Claude's
# config (its sign-in, sessions, your settings) stays in the volume.
if [ -L "$CLAUDE_CONFIG_DIR/plugins" ] || [ ! -e "$CLAUDE_CONFIG_DIR/plugins" ]; then
  ln -sfn "$IMAGE_CLAUDE_DIR/plugins" "$CLAUDE_CONFIG_DIR/plugins"
else say "$CLAUDE_CONFIG_DIR/plugins is a folder of its own: the plugins of this image are not used"; fi
# Turned on there too. A settings file that cannot be read is the human's to repair: it stays as it is.
node -e '
  const fs = require("node:fs");
  const [from, to] = process.argv.slice(1).map((d) => d + "/settings.json");
  const own = fs.existsSync(to) ? JSON.parse(fs.readFileSync(to, "utf8")) : {};
  if (own === null || typeof own !== "object" || Array.isArray(own)) throw new Error("not an object");
  const enabledPlugins = { ...JSON.parse(fs.readFileSync(from, "utf8")).enabledPlugins, ...own.enabledPlugins };
  if (JSON.stringify(enabledPlugins) !== JSON.stringify(own.enabledPlugins)) {
    fs.writeFileSync(to + ".tmp", JSON.stringify({ ...own, enabledPlugins }, null, 2) + "\n");
    fs.renameSync(to + ".tmp", to);
  }' "$IMAGE_CLAUDE_DIR" "$CLAUDE_CONFIG_DIR" 2>/dev/null \
  || say "$CLAUDE_CONFIG_DIR/settings.json is empty or broken: left as it is, so its settings and the plugins may be off. Repair or delete it"

[ "${1:-loop}" = loop ] || exec "$@"

gh auth status >/dev/null 2>&1 || say "gh is not signed in: give it GH_TOKEN (docs/linux-docker.md). Until then nothing can start"
[ -n "${CLAUDE_CODE_OAUTH_TOKEN:-}${ANTHROPIC_API_KEY:-}" ] || [ -e "$CLAUDE_CONFIG_DIR/.credentials.json" ] \
  || say "Claude Code is not signed in: give it CLAUDE_CODE_OAUTH_TOKEN (claude setup-token makes one)"
exec factory loop run --all --hand-back
