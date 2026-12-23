# shellcheck shell=bash
# shellcheck disable=SC2034,SC2154  # variables are shared with the scripts that source this file
# Which ready issues can run now: dependencies between tasks, and stacked pull requests.
# Sourced by lib/common.sh, never executed. Bash 3.2 compatible.

# A feature issue built from a task contract names the tasks it depends on
# (handoff `depends_on`, task ids). Each one is found by its issue (`task_id`) and
# that issue's pull request (branch FEATURE_BRANCH_PREFIX<n>):
#   merged into the trunk            satisfied
#   open (a draft PR waiting for you) the issue builds on top of it: a stacked PR
#                                     (STACKING=true; with false, it waits for the merge)
#   anything else                    it waits: not built yet, handed back, closed
# At most one dependency may still be open; with more, the issue waits.

is_factory_branch() { case "$1" in "$FEATURE_BRANCH_PREFIX"*|"$BUG_BRANCH_PREFIX"*) return 0 ;; esac; return 1; }

# dependency_state DEPENDS_ON : sets DEP_STATE (none, merged, stack or wait), and for a
# stack DEP_BRANCH, DEP_PR (url) and DEP_ISSUE; for wait, DEP_REASON.
dependency_state() {
  DEP_STATE=none; DEP_BRANCH=""; DEP_PR=""; DEP_ISSUE=""; DEP_REASON=""
  [ -n "$(printf '%s' "$1" | tr -d ' ,')" ] || return 0
  local issues t n br pr st base open_n=0 waits=""
  issues="$(gh issue list --state all --label "$LABEL_KIND_FEATURE" --limit 500 --json number,body 2>/dev/null || echo '[]')"
  for t in $(printf '%s' "$1" | tr ',' ' '); do
    n="$(jq -r --arg t "$t" '[.[] | select((.body // "") | split("\n") | map(sub("\r$"; "")) | index("task_id: " + $t))]
                             | sort_by(.number) | last | .number // empty' <<<"$issues")"
    if [ -z "$n" ]; then waits="$waits; \`$t\` has no factory issue yet"; continue; fi
    br="$FEATURE_BRANCH_PREFIX$n"
    pr="$(gh pr list --head "$br" --state all --json number,url,state,baseRefName,mergedAt 2>/dev/null \
          | jq -c 'sort_by(.number) | last // empty' 2>/dev/null || true)"
    if [ -z "$pr" ]; then waits="$waits; #$n (\`$t\`) has no pull request yet"; continue; fi
    st="$(jq -r .state <<<"$pr")"; base="$(jq -r '.baseRefName // ""' <<<"$pr")"
    case "$st" in
      MERGED)
        if is_factory_branch "$base"; then waits="$waits; #$n (\`$t\`) was merged into \`$base\`, not the trunk"; fi ;;
      OPEN)
        open_n=$((open_n + 1)); DEP_BRANCH="$br"; DEP_PR="$(jq -r .url <<<"$pr")"; DEP_ISSUE="$n" ;;
      *) waits="$waits; #$n (\`$t\`): its pull request was closed without merging" ;;
    esac
  done
  if [ -n "$waits" ]; then DEP_STATE="wait"; DEP_REASON="${waits#; }"
  elif [ "$open_n" -eq 0 ]; then DEP_STATE=merged
  elif [ "$open_n" -eq 1 ] && [ "${STACKING:-true}" = true ]; then DEP_STATE=stack
  elif [ "$open_n" -eq 1 ]; then DEP_STATE="wait"; DEP_REASON="#$DEP_ISSUE is not merged yet (STACKING=false)"
  else DEP_STATE="wait"; DEP_REASON="$open_n of its dependencies are still open pull requests; a PR stacks on one at most"; fi
  return 0
}

# runnable_ready_issues : the issues labeled ready that can run here now. First those whose
# saved work continues (resumable_ready), then the others whose dependencies allow it, each
# oldest first. Left out, since a run would only exit 4, at every check: saved work that is
# locked, and an issue with its branch on origin and nothing saved here, which another
# machine has claimed.
runnable_ready_issues() {
  local n deps ready heads
  ready="$(gh_issue_numbers_with_label "$LABEL_READY" 2>/dev/null || true)"
  [ -n "$ready" ] || return 0
  with_saved_work <<<"$ready" | not_locked
  heads="$(git ls-remote --heads origin 2>/dev/null)" || heads=""   # not readable: nothing is left out
  while IFS= read -r n; do
    if resume_env "$n" >/dev/null; then continue; fi
    if [ ! -f "$FACTORY_STATE_DIR/bugs/$n/state.env" ]; then   # else the branch is this machine's
      case "$heads"$'\n' in
        *"refs/heads/$FEATURE_BRANCH_PREFIX$n"$'\n'*|*"refs/heads/$BUG_BRANCH_PREFIX$n"$'\n'*) continue ;;
      esac
    fi
    deps="$(gh issue view "$n" --json body 2>/dev/null | jq -r '.body // ""' \
            | extract_block "$HANDOFF_BEGIN" "$HANDOFF_END" | handoff_field depends_on)"
    if [ -n "$deps" ]; then
      dependency_state "$deps"
      [ "$DEP_STATE" != wait ] || continue
    fi
    printf '%s\n' "$n"
  done <<<"$ready"
}

# pr_marker_field BODY_FILE KEY : a value of the factory-pr:v1 marker of a PR body.
pr_marker_field() {
  grep -o '<!-- factory-pr:v1 [^>]*-->' "$1" | tail -n 1 | tr ' ' '\n' | sed -n "s/^$2=//p" | head -n 1
}
