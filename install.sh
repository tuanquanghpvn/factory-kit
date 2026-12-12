#!/usr/bin/env bash
# install.sh - set up the local factory.
#
# Global (recommended for personal use): nothing is added to any repository.
#   ./install.sh                         link the commands into ~/.local/bin and
#                                        the skills into ~/.claude/skills
#   ./install.sh --bin-dir ~/bin         choose another bin directory
#   ./install.sh --uninstall             remove those links
#   then, in each repo:  factory-init
#
# Per repository: copy the kit into <repo>/.factory (for a team, or to pin a version).
#   ./install.sh --repo /path/to/repo               files you can commit
#   ./install.sh --repo /path/to/repo --untracked   same files, ignored via .git/info/exclude
#
#   --dry-run   show what would happen
#
# Never overwrites an existing file or a link it did not create.

set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
KIT="$HERE/kit"; SKILLS="$HERE/skills"

MODE=global; TARGET=""; UNTRACKED=0; DRY=0
BIN_DIR="$HOME/.local/bin"; SKILL_DIR="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills"
while [ $# -gt 0 ]; do
  case "$1" in
    --repo)         [ $# -ge 2 ] || { echo "--repo needs a path" >&2; exit 2; }; MODE=repo; TARGET="$2"; shift 2 ;;
    --untracked)    UNTRACKED=1; shift ;;
    --bin-dir)      BIN_DIR="$2"; shift 2 ;;
    --skills-dir)   SKILL_DIR="$2"; shift 2 ;;
    --uninstall)    MODE=uninstall; shift ;;
    --dry-run)      DRY=1; shift ;;
    -h|--help)      sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown argument: $1 (see --help)" >&2; exit 2 ;;
  esac
done

do_() { if [ "$DRY" -eq 1 ]; then echo "    (dry run) $*"; else "$@"; fi; }

link() { # target link-path
  if [ -L "$2" ] && [ "$(readlink "$2")" = "$1" ]; then printf '  ok      %s\n' "$2"; return; fi
  if [ -e "$2" ] || [ -L "$2" ]; then printf '  skip    %s (exists, not ours)\n' "$2"; return; fi
  printf '  link    %s -> %s\n' "$2" "$1"
  do_ mkdir -p "$(dirname "$2")"
  do_ ln -s "$1" "$2"
}

case "$MODE" in
global)
  echo "Global install: the kit stays in $HERE (git pull here updates every repo)."
  for f in "$KIT"/bin/*; do link "$f" "$BIN_DIR/$(basename "$f")"; done
  for d in "$SKILLS"/*/; do d="${d%/}"; link "$d" "$SKILL_DIR/$(basename "$d")"; done
  [ "$DRY" -eq 1 ] || chmod +x "$KIT"/bin/* "$KIT/gates.sh" "$KIT/prove-test.sh" "$KIT/hooks/guard.sh"
  case ":$PATH:" in
    *":$BIN_DIR:"*) ;;
    *) echo; echo "  $BIN_DIR is not on your PATH. Add this to ~/.zshrc:"
       echo "    export PATH=\"$BIN_DIR:\$PATH\"" ;;
  esac
  cat <<EOF

Next, in each repository you want to use it in:
  cd /path/to/repo
  factory-init --labels      # personal config in .git/factory, labels on GitHub
  $KIT/gates.sh full         # must print status=GREEN
  then, once, in Claude Code: /factory-setup   # optional read-only MCP/CLI access
EOF
  ;;

uninstall)
  for f in "$KIT"/bin/* "$SKILLS"/*; do
    for d in "$BIN_DIR" "$SKILL_DIR"; do
      l="$d/$(basename "$f")"
      if [ -L "$l" ] && [ "$(readlink "$l")" = "$f" ]; then printf '  remove  %s\n' "$l"; do_ rm "$l"; fi
    done
  done
  echo "Per-repo state in .git/factory/ is left alone; delete it by hand if you want."
  ;;

repo)
  TARGET="$(cd "$TARGET" && pwd -P)"
  git -C "$TARGET" rev-parse --git-dir >/dev/null 2>&1 || { echo "error: $TARGET is not a git repository" >&2; exit 1; }
  echo "Repository install -> $TARGET/.factory"
  copy() { # src dst
    if [ -e "$2" ]; then printf '  skip    %s (exists)\n' "${2#"$TARGET"/}"; return; fi
    printf '  create  %s\n' "${2#"$TARGET"/}"
    do_ mkdir -p "$(dirname "$2")"; do_ cp "$1" "$2"
  }
  while IFS= read -r rel; do copy "$KIT/$rel" "$TARGET/.factory/$rel"; done < <(cd "$KIT" && find . -type f | sed 's|^\./||' | sort)
  for d in "$SKILLS"/*/; do d="${d%/}"; copy "$d/SKILL.md" "$TARGET/.claude/skills/$(basename "$d")/SKILL.md"; done
  [ "$DRY" -eq 1 ] || chmod +x "$TARGET"/.factory/bin/* "$TARGET/.factory/gates.sh" \
    "$TARGET/.factory/prove-test.sh" "$TARGET/.factory/hooks/guard.sh"
  if [ "$UNTRACKED" -eq 1 ]; then
    ex="$(cd "$TARGET" && cd "$(git rev-parse --git-common-dir)" && pwd)/info/exclude"
    for pat in /.factory/ /.claude/skills/factory-feature/ /.claude/skills/factory-bug/ /.claude/skills/factory-status/ /.claude/skills/factory-setup/; do
      grep -qxF "$pat" "$ex" 2>/dev/null || { printf '  exclude %s\n' "$pat"; [ "$DRY" -eq 1 ] || { mkdir -p "$(dirname "$ex")"; echo "$pat" >> "$ex"; }; }
    done
  fi
  cat <<EOF

Next, in $TARGET:
  .factory/bin/factory-init --labels
  .factory/gates.sh full                 # must print status=GREEN
EOF
  if [ "$UNTRACKED" -eq 1 ]; then
    echo "  (the files are ignored locally; git status stays clean)"
  else
    echo "  git add .factory .claude/skills && git commit -m 'chore: local factory'"
  fi
  ;;
esac
