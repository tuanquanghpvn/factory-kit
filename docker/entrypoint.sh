#!/usr/bin/env bash
# What the container does when it starts: "loop" (the default) runs the factory, anything else is a
# command to run instead, such as bash.
set -euo pipefail
say() { echo "[factory] $*" >&2; }

# The plugins belong to the image, so that a new image brings the new factory. All else in Claude's
# config (its sign-in, sessions, your settings) stays in the volume.
mkdir -p "$CLAUDE_CONFIG_DIR" "$FACTORY_HUB_DIR"
if [ -L "$CLAUDE_CONFIG_DIR/plugins" ] || [ ! -e "$CLAUDE_CONFIG_DIR/plugins" ]; then
  ln -sfn "$IMAGE_CLAUDE_DIR/plugins" "$CLAUDE_CONFIG_DIR/plugins"
else say "$CLAUDE_CONFIG_DIR/plugins is a folder of its own: the plugins of this image are not used"; fi
node -e '
  const fs = require("node:fs");
  const [from, to] = process.argv.slice(1).map((d) => d + "/settings.json");
  const read = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { if (e.code === "ENOENT") return {}; throw e; } };
  const [image, own] = [read(from), read(to)];
  const enabledPlugins = { ...image.enabledPlugins, ...own.enabledPlugins };
  if (JSON.stringify(enabledPlugins) !== JSON.stringify(own.enabledPlugins)) {
    fs.writeFileSync(to + ".tmp", JSON.stringify({ ...own, enabledPlugins }, null, 2) + "\n");
    fs.renameSync(to + ".tmp", to);
  }' "$IMAGE_CLAUDE_DIR" "$CLAUDE_CONFIG_DIR"

[ "${1:-loop}" = loop ] || exec "$@"

# Process ids of another container mean nothing here, so two of them must not work in one hub. The
# kernel frees this lock when the container ends, however it ends.
exec 9> "$FACTORY_HUB_DIR/container.lock"
flock -n 9 || { say "another container works with these volumes already (use docker compose exec for a second shell)"; exit 1; }
gh auth status >/dev/null 2>&1 || say "gh is not signed in: set GH_TOKEN in docker/factory.env. Until then nothing can start"
[ -n "${CLAUDE_CODE_OAUTH_TOKEN:-}${ANTHROPIC_API_KEY:-}" ] || [ -e "$CLAUDE_CONFIG_DIR/.credentials.json" ] \
  || say "Claude Code is not signed in: set CLAUDE_CODE_OAUTH_TOKEN in docker/factory.env (claude setup-token makes one)"
exec factory loop run --all --hand-back
