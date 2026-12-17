# shellcheck shell=bash
# Independent reviewers: which ones a repository uses and where each comes from. Sourced at
# the end of common.sh, never executed. Bash 3.2 compatible, like common.sh.

# reviewer_names : the names in REVIEWERS, one per line, as written (a * stays a *).
reviewer_names() { awk '{ for (i = 1; i <= NF; i++) print $i }' <<<"$REVIEWERS"; }

# reviewer_source NAME : where this reviewer comes from: "built in", or the path of its
# script. 1 when there is none.
reviewer_source() {
  local f
  [ "$1" != claude ] || { echo "built in"; return 0; }
  f="$(kit_file "reviewers/$1.sh")"
  [ -f "$f" ] || return 1
  printf '%s\n' "$f"
}

# at_least_one VALUE : a whole number of 1 or more, without leading zeros (bash would read
# those as octal).
at_least_one() { case "$1" in ''|0*|*[!0-9]*) return 1 ;; esac; }

# check_reviewers : prints the first problem with the reviewer settings and returns 1.
# Without reviewers the other settings do not matter.
check_reviewers() {
  local LC_ALL=C names name seen=""   # LC_ALL: elsewhere a-z can include capitals
  names="$(reviewer_names)"
  [ -n "$names" ] || return 0
  while IFS= read -r name; do
    case "$name" in *[!a-z0-9-]*)
      echo "REVIEWERS: '$name' is not a name (small letters, digits and - only)"; return 1 ;;
    esac
    if word_in_list "$name" "$seen"; then echo "REVIEWERS names $name twice"; return 1; fi
    seen="$seen $name"
    reviewer_source "$name" >/dev/null \
      || { echo "REVIEWERS: there is no reviewer '$name' (no reviewers/$name.sh in $FACTORY_STATE_DIR or in the kit)"; return 1; }
  done <<<"$names"
  at_least_one "$REVIEWER_ROUNDS" || { echo "REVIEWER_ROUNDS must be a whole number of at least 1, not '$REVIEWER_ROUNDS'"; return 1; }
  at_least_one "$REVIEWER_TIMEOUT" || { echo "REVIEWER_TIMEOUT must be a whole number of at least 1 (seconds), not '$REVIEWER_TIMEOUT'"; return 1; }
}

# reviewers_json : [{name, source}] for every name in REVIEWERS; source is null without one.
reviewers_json() {
  local name
  reviewer_names | while IFS= read -r name; do
    jq -n --arg n "$name" --arg s "$(reviewer_source "$name" || true)" '{name: $n, source: (if $s == "" then null else $s end)}'
  done | jq -s -c .
}
