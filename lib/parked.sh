# shellcheck shell=bash
# shellcheck disable=SC2034  # variables here are used by the scripts that source this file
# What a hand-back leaves behind so the same work can continue: the agent's question and
# the saved state. Sourced at the end of common.sh, never executed.
#
#   <data>/parked/N/state.env            a feature, or a bug's fix
#   <data>/bugs/N/investigation.env      a bug's investigation
# with question.md and summary.md next to either. Bash 3.2 compatible, like common.sh.

# Around the question in the hand-back comment.
QUESTION_REGION_BEGIN='<!-- factory-question:begin -->'
QUESTION_REGION_END='<!-- factory-question:end -->'

# save_env FILE KEY=VALUE... : writes KEY=VALUE lines to be read back with `.`; the file
# is never there half written.
save_env() {
  local out="$1" kv; shift
  mkdir -p "$(dirname "$out")" || return 1
  for kv in "$@"; do printf '%s=%q\n' "${kv%%=*}" "${kv#*=}"; done > "$out.tmp" && mv -f "$out.tmp" "$out"
}

# resume_env N : the saved state of issue N, or 1 when there is none.
resume_env() {
  local st f; st="$(factory_state_dir)"
  for f in "$st/parked/$1/state.env" "$st/bugs/$1/investigation.env"; do
    if [ -f "$f" ]; then printf '%s\n' "$f"; return 0; fi
  done
  return 1
}

# drop_parked N : forgets the saved state of a feature or a fix.
drop_parked() { rm -rf "$(factory_state_dir)/parked/${1:?}"; }

# worktree_print DIR : one hash of everything uncommitted in DIR: the diff against HEAD, and
# path and content of each untracked file that is not ignored. A clean tree gives the hash
# of empty input. The options keep it apart from the user's git config and object count.
worktree_print() {
  local f
  {
    git -C "$1" diff --binary --full-index --no-color --no-ext-diff --no-textconv HEAD
    while IFS= read -r -d '' f; do
      if [ -L "$1/$f" ]; then printf '%s -> %s\n' "$f" "$(readlink "$1/$f")"
      elif [ -f "$1/$f" ]; then printf '%s %s\n' "$f" "$(sha256_stdin < "$1/$f")"
      else printf '%s\n' "$f"; fi
    done < <(git -C "$1" ls-files -z --others --exclude-standard)
  } | sha256_stdin
}

# question_block < reply : the last complete question block, without its markers.
question_block() {
  perl -0777 -ne 'my @b = /^FACTORY_QUESTION: begin[ \t]*\r?\n(.*?)^FACTORY_QUESTION: end[ \t]*\r?$/msg; print $b[-1] if @b' || true
}

# without_question < reply : the reply with every question block taken out.
without_question() {
  perl -0777 -pe 's/^FACTORY_QUESTION: begin[ \t]*\r?\n.*?^FACTORY_QUESTION: end[ \t]*\r?(\n|\z)//msg' || true
}
