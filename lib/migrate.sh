# shellcheck shell=bash
# Moving an install from before the plugin (<repo>/.factory: a clone of the kit with
# its data in local/) to the plugin layout: data in the hub, worktrees under
# WORKTREE_ROOT, nothing in the repository. Sourced by factory-init; needs
# lib/common.sh loaded, the repository resolved, and the current directory at its root.
#
# Copies before it removes, deletes nothing: the old folder is moved to
# $HUB_DIR/old-installs/<owner__repo>/, out of the repository and kept for a rollback.

# migrate_old_install DRY(0|1)
migrate_old_install() {
  local dry="$1" old="$FACTORY_REPO/.factory" loc dest keep oldid item n_runs_old n_runs_new
  loc="$old/local"
  if [ ! -d "$loc" ] || [ ! -e "$old/bin/factory-run" ]; then
    log "no install from before the plugin in $FACTORY_REPO/.factory: nothing to migrate"
    return 0
  fi

  # --- refuse while the old install is busy, or when the hub already has live data
  if ps -ax -o command= 2>/dev/null | grep -F "$old/bin/factory-" | grep -v grep >/dev/null; then
    die "the old install is running (a batch or a run from $old/bin): let it finish or stop it, then migrate"
  fi
  if [ -d "$loc/active" ] && [ -n "$(ls -A "$loc/active" 2>/dev/null)" ]; then
    die "issues are marked as running in $loc/active ($(ls "$loc/active" | tr '\n' ' ')): finish or release them first"
  fi
  if ls "$loc"/bugs/*.lock >/dev/null 2>&1; then
    die "a bug investigation holds a lock in $loc/bugs: finish or release it first"
  fi
  if [ -s "$FACTORY_STATE_DIR/history/runs.jsonl" ] || [ -f "$FACTORY_STATE_DIR/config.conf" ]; then
    die "$FACTORY_STATE_DIR already holds data for $FACTORY_REPO_KEY: the old install cannot be merged into it. Move that folder aside first if it is not needed"
  fi

  keep="$HUB_DIR/old-installs/$FACTORY_REPO_KEY"
  [ ! -e "$keep" ] || keep="$keep-$(date -u +%Y%m%dT%H%M%SZ)"
  oldid="$(cat "$loc/hub-id" 2>/dev/null || true)"
  n_runs_old=0; [ -s "$loc/history/runs.jsonl" ] && n_runs_old="$(wc -l < "$loc/history/runs.jsonl" | tr -d ' ')"

  echo "Migrating $FACTORY_REPO_KEY ($FACTORY_REPO) from .factory to the plugin layout:"
  echo "  data       $loc -> $FACTORY_STATE_DIR"
  for item in config.conf decisions.md tools.json runs history bugs batch docs prompts settings templates; do
    [ -e "$loc/$item" ] && echo "             $item"
  done
  echo "             ($n_runs_old run(s) in history)"
  for item in "$loc"/worktrees/*/; do
    [ -d "$item" ] || continue
    echo "  worktree   ${item%/} -> $FACTORY_WORKTREES/$(basename "$item")"
  done
  for item in "$oldid" "$FACTORY_REPO_KEY"; do
    [ -n "$item" ] && [ -f "$HUB_DIR/repos/$item/meta.json" ] && [ ! -d "$HUB_DIR/repos/$item/history" ] \
      && echo "  old export $HUB_DIR/repos/$item -> $HUB_DIR/repos/$item.v0-export"
  done
  echo "  old kit    $old -> $keep (out of the repository, kept for a rollback)"
  echo "  skills     copies the old installer put in ~/.claude/skills (marked ones only) are removed"
  if [ "$dry" = 1 ]; then echo "(dry run: nothing changed)"; return 0; fi

  # --- 1. the old hub export moves aside first: the live data takes its place
  for item in "$oldid" "$FACTORY_REPO_KEY"; do
    [ -n "$item" ] || continue
    if [ -f "$HUB_DIR/repos/$item/meta.json" ] && [ ! -d "$HUB_DIR/repos/$item/history" ]; then
      dest="$HUB_DIR/repos/$item.v0-export"; [ ! -e "$dest" ] || dest="$dest-$(date -u +%Y%m%dT%H%M%SZ)"
      mv "$HUB_DIR/repos/$item" "$dest"
    fi
  done

  # --- 2. copy the data (the old folder stays whole until step 5)
  mkdir -p "$FACTORY_STATE_DIR"
  for item in config.conf decisions.md tools.json runs history bugs batch docs prompts settings templates; do
    [ -e "$loc/$item" ] || continue
    cp -Rp "$loc/$item" "$FACTORY_STATE_DIR/" || die "could not copy $loc/$item; nothing was removed"
  done
  rm -f "$FACTORY_STATE_DIR/batch/worker.lock/pid" 2>/dev/null || true
  rmdir "$FACTORY_STATE_DIR/batch/worker.lock" 2>/dev/null || true
  ensure_state_dirs   # the remaining folders, and this checkout's registration

  # --- 3. kept worktrees (failed runs left for inspection) move with git
  local w name target real
  for w in "$loc"/worktrees/*/; do
    [ -d "$w" ] || continue
    w="${w%/}"; name="$(basename "$w")"; target="$FACTORY_WORKTREES/$name"
    real="$(cd "$w" && pwd -P)"
    if grep -qxF "$real" < <(git worktree list --porcelain | sed -n 's/^worktree //p'); then
      if git worktree move "$real" "$target" 2>/dev/null; then
        echo "moved worktree $name -> $target"
        for item in "$FACTORY_STATE_DIR"/runs/*/run.json; do
          [ -f "$item" ] || continue
          jq -e --arg o "$real" --arg o2 "$w" '.worktree == $o or .worktree == $o2' "$item" >/dev/null 2>&1 || continue
          jq --arg n "$target" '.worktree = $n' "$item" > "$item.tmp" && mv "$item.tmp" "$item"
        done
      else
        echo "could not move worktree $w (git worktree move refused): it stays with the old kit in $keep"
      fi
    else
      echo "not a worktree git knows: $w stays with the old kit in $keep"
    fi
  done

  # --- 4. the ignore line the old installer wrote, only when it is exactly that line
  local ex
  ex="$(git rev-parse --path-format=absolute --git-common-dir)/info/exclude"
  if [ -f "$ex" ] && grep -qxF "/.factory/" "$ex"; then
    grep -vxF "/.factory/" "$ex" > "$ex.tmp" && mv "$ex.tmp" "$ex"
    echo "removed /.factory/ from $ex"
  fi
  if [ -f .gitignore ] && grep -qxF "/.factory/" .gitignore; then
    echo "note: .gitignore still has /.factory/; the folder is gone, so you can remove that line and commit"
  fi

  # --- 5. the old kit leaves the repository
  mkdir -p "$(dirname "$keep")"
  mv "$old" "$keep" || die "could not move $old to $keep; your data is already copied to $FACTORY_STATE_DIR"
  echo "moved the old kit to $keep"

  # --- 6. skill copies the old installer made
  local sd n
  sd="$(cat "$keep/local/skills-dir" 2>/dev/null || true)"; [ -n "$sd" ] || sd="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills"
  for n in $FACTORY_OLD_SKILLS; do
    [ -f "$sd/$n/SKILL.md" ] && grep -Fq "$FACTORY_SKILL_MARK" "$sd/$n/SKILL.md" || continue
    rm -rf "${sd:?}/$n"; echo "removed the old skill /$n from $sd"
  done

  # --- 7. check
  n_runs_new=0; [ -s "$FACTORY_STATE_DIR/history/runs.jsonl" ] && n_runs_new="$(wc -l < "$FACTORY_STATE_DIR/history/runs.jsonl" | tr -d ' ')"
  [ "$n_runs_new" = "$n_runs_old" ] || die "history has $n_runs_new run(s), the old install had $n_runs_old: check $FACTORY_STATE_DIR against $keep/local"
  [ -f "$FACTORY_STATE_DIR/config.conf" ] || die "no config.conf after the migration: check $keep/local"
  echo "migrated: $n_runs_new run(s) of history, config and overrides are in $FACTORY_STATE_DIR"
  echo "when everything works, delete by hand: $keep"
  return 0
}
