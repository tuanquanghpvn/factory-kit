# shellcheck shell=bash
# shellcheck disable=SC2034,SC2154  # variables are shared with the scripts that source this file
# GitHub: every read goes through gh and our own jq.
# Sourced by lib/common.sh, never executed. Bash 3.2 compatible.

gh_me() { gh api user | jq -r '.login'; }

gh_issue_numbers_with_label() { # $1 label -> numbers, oldest first
  gh issue list --state open --label "$1" --limit 100 --json number,createdAt \
    | jq -r 'sort_by(.createdAt) | .[].number'
}

gh_count_label() { gh_issue_numbers_with_label "$1" | grep -c . || true; }

gh_issue_has_label() { # $1 issue-json-file $2 label
  jq -e --arg l "$2" '[.labels[].name] | index($l) != null' "$1" >/dev/null
}

gh_set_label() { # $1 issue, $2 remove (may be empty), $3 add
  if [ -n "$2" ]; then gh issue edit "$1" --remove-label "$2" --add-label "$3" >/dev/null
  else gh issue edit "$1" --add-label "$3" >/dev/null; fi
}

# Who last edited the issue body (null when never edited). gh issue view does
# not expose this, so it comes from GraphQL.
gh_issue_editor() { # $1 issue -> login or empty
  local nwo owner name
  nwo="$(gh repo view --json nameWithOwner | jq -r '.nameWithOwner')"
  owner="${nwo%%/*}"; name="${nwo#*/}"
  gh api graphql \
    -f query='query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){issue(number:$n){editor{login}}}}' \
    -f o="$owner" -f r="$name" -F n="$1" \
    | jq -r '.data.repository.issue.editor.login // empty'
}

# Who last edited an issue comment (its GraphQL id); empty when GitHub names nobody. 1 when
# it cannot be read.
gh_comment_editor() { # $1 comment id -> login or empty
  gh api graphql -f query='query($id:ID!){node(id:$id){... on IssueComment{editor{login}}}}' -f id="$1" \
    | jq -r '.data.node | if type == "object" then .editor.login // "" else error("no such comment") end'
}

# The latest time LABEL was added to ISSUE, and by whom: "login<TAB>time".
gh_last_labeled() { # $1 issue, $2 label
  local nwo
  nwo="$(gh repo view --json nameWithOwner | jq -r '.nameWithOwner')"
  gh api "repos/$nwo/issues/$1/events" --paginate \
    | jq -s -r --arg l "$2" 'add // [] | map(select(.event == "labeled" and .label.name == $l))
        | last // empty | "\(.actor.login)\t\(.created_at)"'
}

gh_repo_visibility() { gh repo view --json visibility | jq -r '.visibility // "UNKNOWN"'; }

# resolve_issue_number N : N may be an issue or the factory's pull request for it
# (issues and PRs share GitHub's numbering). Prints the issue number; fails for a PR
# the factory did not open.
resolve_issue_number() {
  local head m
  head="$(gh pr view "$1" --json headRefName 2>/dev/null | jq -r '.headRefName // empty' 2>/dev/null || true)"
  [ -n "$head" ] || { printf '%s\n' "$1"; return 0; }
  case "$head" in
    "$FEATURE_BRANCH_PREFIX"*) m="${head#"$FEATURE_BRANCH_PREFIX"}" ;;
    "$BUG_BRANCH_PREFIX"*) m="${head#"$BUG_BRANCH_PREFIX"}" ;;
    *) return 1 ;;
  esac
  case "$m" in ''|*[!0-9]*) return 1 ;; esac
  printf '%s\n' "$m"
}
