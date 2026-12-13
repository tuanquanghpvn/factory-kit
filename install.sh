#!/usr/bin/env bash
# install.sh - set up the factory for the repository that contains this checkout.
#
#   cd /path/to/your-repo
#   git clone https://github.com/tuanquanghpvn/factory-template.git .factory
#   .factory/install.sh
#
# It asks three things (or take them from the options):
#   1. how the repository should ignore .factory/
#        --gitignore     add "/.factory/" to .gitignore (default; commit that one line)
#        --exclude       add it to .git/info/exclude (this machine only, nothing to commit)
#        --no-ignore     leave it (it shows as untracked; see the note it prints)
#   2. install the Claude Code skills (/factory-new, /factory-run, /factory-stats,
#      /factory-review, /factory-setup) into ~/.claude/skills  (--skills-dir DIR, --no-skills)
#   3. create the factory:* labels on GitHub                  (--labels, --no-labels)
#   --yes         take the default answer to every question
#   --skills-only update the installed skills and nothing else (after git -C .factory pull)
#   --uninstall   remove the skills this kit installed
#
# Machine-local data (config, read-only tools, logs, bug investigations,
# worktrees, local docs) goes to .factory/local/, which the kit's own
# .gitignore excludes. Re-running is safe: your config and data are kept.

set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
# shellcheck source=lib/common.sh
. "$HERE/lib/common.sh"

IGNORE=""; SKILLS=""; LABELS=""; YES=0; UNINSTALL=0; SKILLS_ONLY=0
SKILL_DIR="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills"
while [ $# -gt 0 ]; do
  case "$1" in
    --gitignore) IGNORE=gitignore; shift ;;
    --exclude)   IGNORE=exclude; shift ;;
    --no-ignore) IGNORE=none; shift ;;
    --skills-dir) [ $# -ge 2 ] || die "--skills-dir needs a path"; SKILL_DIR="$2"; SKILLS=yes; shift 2 ;;
    --no-skills) SKILLS=no; shift ;;
    --labels)    LABELS=yes; shift ;;
    --no-labels) LABELS=no; shift ;;
    --yes|-y)    YES=1; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    --skills-only) SKILLS_ONLY=1; SKILLS=yes; shift ;;
    -h|--help)   sed -n '2,23p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown argument: $1 (see --help)" ;;
  esac
done

MARK="<!-- installed by factory-template -->"

# Removes an installed skill folder, but only one this kit marked as its own.
remove_skill() {
  if [ -f "$SKILL_DIR/$1/SKILL.md" ] && grep -Fq "$MARK" "$SKILL_DIR/$1/SKILL.md"; then
    rm -rf "${SKILL_DIR:?}/$1"; log "removed skill $SKILL_DIR/$1"
  fi
}
# Copies <kit>/skills/<name>/ (SKILL.md and its supporting files) to the skills folder.
install_skills() {
  local n src dst stamp
  stamp="$(skills_stamp)"
  for n in $FACTORY_LEGACY_SKILLS; do remove_skill "$n"; done
  for n in $FACTORY_SKILLS; do
    src="$HERE/skills/$n"; dst="$SKILL_DIR/$n"
    if [ -f "$dst/SKILL.md" ] && ! grep -Fq "$MARK" "$dst/SKILL.md"; then
      log "skip skill $n: $dst exists and was not installed by this kit"; continue
    fi
    rm -rf "$dst"; mkdir -p "$dst"
    cp -R "$src/." "$dst/"
    printf '\n%s\n' "$MARK" >> "$dst/SKILL.md"
    echo "$stamp" > "$dst/.kit-stamp"
    log "skill /$n -> $dst"
  done
  mkdir -p "$FACTORY_STATE_DIR"; echo "$SKILL_DIR" > "$FACTORY_STATE_DIR/skills-dir"
}

if [ "$UNINSTALL" -eq 1 ]; then
  for n in $FACTORY_SKILLS $FACTORY_LEGACY_SKILLS; do remove_skill "$n"; done
  rm -f "$FACTORY_STATE_DIR/skills-dir"
  log "to remove the factory from this repository: rm -rf .factory, and drop /.factory/ from .gitignore or .git/info/exclude"
  log "the hub keeps this repository's history: ${FACTORY_HUB_DIR:-$HOME/.factory-hub}/repos/ (delete its folder if you want it gone)"
  exit 0
fi

if [ "$SKILLS_ONLY" -eq 1 ]; then install_skills; exit 0; fi

ROOT="$(main_root)" || exit 1
cd "$ROOT"
REL="${HERE#"$ROOT"/}"
echo "factory kit: $HERE"
echo "repository:  $ROOT"
[ "$REL" = ".factory" ] || log "warning: the kit is at $REL, not .factory. PROTECTED_GLOBS protects .factory/** by default; add $REL/** to it in $REL/local/config.conf."

# ask QUESTION DEFAULT -> answer (default when --yes or no terminal)
ask() {
  local a=""
  if [ "$YES" -eq 0 ] && [ -r /dev/tty ] && [ -t 0 ]; then
    printf '%s ' "$1" > /dev/tty
    read -r a < /dev/tty || a=""
  fi
  printf '%s\n' "${a:-$2}"
}

# --- 1. how the repository ignores the kit ------------------------------------
if [ -z "$IGNORE" ]; then
  echo
  echo "How should this repository ignore $REL/ ?"
  echo "  1) add /$REL/ to .gitignore        (recommended; commit that one line)"
  echo "  2) add it to .git/info/exclude     (only on this machine, nothing to commit)"
  echo "  3) leave it                        (it shows as untracked)"
  case "$(ask 'Choose [1/2/3, default 1]:' 1)" in
    2) IGNORE=exclude ;;
    3) IGNORE=none ;;
    *) IGNORE=gitignore ;;
  esac
fi
LINE="/$REL/"
case "$IGNORE" in
  gitignore)
    if [ -f .gitignore ] && grep -qxF "$LINE" .gitignore; then
      log ".gitignore already ignores $LINE"
    else
      { [ ! -s .gitignore ] || [ -z "$(tail -c 1 .gitignore)" ] || echo; echo "# local factory (github.com/tuanquanghpvn/factory-template)"; echo "$LINE"; } >> .gitignore
      log "added $LINE to .gitignore. Commit it when convenient: git add .gitignore && git commit -m 'chore: ignore the local factory'"
    fi ;;
  exclude)
    EX="$(cd "$(git rev-parse --git-common-dir)" && pwd)/info/exclude"
    mkdir -p "$(dirname "$EX")"
    if grep -qxF "$LINE" "$EX" 2>/dev/null; then log "$EX already ignores $LINE"
    else echo "$LINE" >> "$EX"; log "added $LINE to $EX (this machine only)"; fi ;;
  none)
    log "$REL/ is not ignored. It is a git clone, so do not 'git add' it: to share the factory with a team, use 'git submodule add https://github.com/tuanquanghpvn/factory-template.git $REL' instead." ;;
esac

# --- machine-local data ---------------------------------------------------------
ensure_state_dirs
if [ ! -f "$FACTORY_STATE_DIR/config.conf" ]; then
  {
    echo "# Your factory config for this repository. Never committed (the kit ignores local/)."
    echo "# Uncomment and change only what differs from $REL/defaults.conf."
    echo
    sed -E 's/^([A-Z_]+=)/# \1/' "$HERE/defaults.conf" | sed '1,/^$/d'
  } > "$FACTORY_STATE_DIR/config.conf"
  log "created $REL/local/config.conf"
else
  log "kept $REL/local/config.conf"
fi
if [ ! -f "$FACTORY_STATE_DIR/decisions.md" ]; then
  cat > "$FACTORY_STATE_DIR/decisions.md" <<'DECISIONS'
# Factory decisions

Changes to this repository's factory setup (config, prompt overrides, permissions, what
work to send), each with the evidence behind it. Written by `/factory-review` after
you approve a proposal, or by you. Newest first.

<!-- ## YYYY-MM-DD short title
- Change: file and what changed
- Evidence: pattern, run ids, numbers
- Expected: which number should move, and how
- Check again: date or "after N runs" -->
DECISIONS
  log "created $REL/local/decisions.md"
fi
chmod +x "$HERE"/bin/* "$HERE/gates.sh" "$HERE/prove-test.sh" "$HERE/hooks/guard.sh" "$HERE/install.sh" 2>/dev/null || true

# --- 2. Claude Code skills -------------------------------------------------------
if [ -z "$SKILLS" ]; then
  case "$(ask "Install the factory skills (/factory-new, /factory-run, /factory-stats, /factory-review, /factory-setup) into $SKILL_DIR? [Y/n]" y)" in
    n|N|no) SKILLS=no ;; *) SKILLS=yes ;;
  esac
fi
if [ "$SKILLS" = yes ]; then
  # Personal skills (~/.claude/skills) rather than the repository's .claude/skills,
  # so nothing is added to the repository. They call .factory/bin/... of whatever
  # repository you are in, so one copy serves every repository.
  install_skills
fi

# --- 3. GitHub labels ------------------------------------------------------------
if [ -z "$LABELS" ]; then
  case "$(ask 'Create the factory:* labels on GitHub now? [Y/n]' y)" in
    n|N|no) LABELS=no ;; *) LABELS=yes ;;
  esac
fi
if [ "$LABELS" = yes ]; then
  "$HERE/bin/factory-labels" --apply || log "could not create labels; run $REL/bin/factory-labels --apply later"
fi

cat <<EOF

Done. Next:
  1. $REL/gates.sh full                     must print status=GREEN on your base branch
  2. \$EDITOR $REL/local/config.conf        e.g. TEST_FILES_CMD, PROTECTED_GLOBS
  3. optional, once, on the machine that runs the factory: /factory-setup   read-only MCP/CLI access
  4. in Claude Code:
       /factory-new     after brainstorming + writing-plans (feature), or with a bug report
       /factory-run     on the machine that builds: run issues in the background, progress, stop
       /factory-stats   anywhere: dashboard, what needs you, history
  5. now and then: /factory-review (this repo) and /factory-review kit (every repo)
History of each run is copied to the hub ${FACTORY_HUB_DIR:-~/.factory-hub} after every run (AUTO_EXPORT).
Update the kit later with: git -C $REL pull && $REL/install.sh --skills-only
EOF
