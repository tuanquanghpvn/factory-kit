#!/usr/bin/env bash
# PreToolUse guard for unattended factory runs. Exit 2 blocks the tool call and
# shows the reason to the agent. Roles: implementer (feature), investigator and
# fixer (bug), verifier (read-only), reader (code review of a PR whose code must not
# run: reads files, runs nothing).
#
# Active only when the runner sets FACTORY_RUN=1, so your interactive sessions
# are unaffected. This is defense in depth: the runner re-checks the finished
# diff deterministically, and GitHub branch protection is the merge boundary.

set -uo pipefail
[ "${FACTORY_RUN:-}" = 1 ] || exit 0

KIT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=../lib/common.sh
. "$KIT/lib/common.sh"
load_config

ROLE="${FACTORY_ROLE:-implementer}"
WT="${FACTORY_WORKTREE:?}"
WT_REAL="$(cd "$WT" && pwd -P)"
BASE="${FACTORY_BASE_SHA:?}"

block() { printf 'BLOCKED by factory guard (%s): %s\n' "$ROLE" "$1" >&2; exit 2; }

input="$(cat)"
tool="$(jq -r '.tool_name // empty' <<<"$input")"

# A reader reviews code it must not run: no shell at all, no edits.
[ "$ROLE" = reader ] && block "this review only reads files; nothing from this pull request may run or change"

case "$tool" in
  Bash)
    cmd="$(jq -r '.tool_input.command // empty' <<<"$input")"
    sep='(^|[;&|(`[:space:]])'
    grep -Eq "${sep}git[[:space:]]+push"  <<<"$cmd" && block "git push is done by the runner, not the agent"
    grep -Eq "${sep}gh[[:space:]]"        <<<"$cmd" && block "GitHub access is done by the runner, not the agent"
    grep -Eq "${sep}git[[:space:]]+(merge|rebase|worktree|switch|checkout[[:space:]]+-[bB])" <<<"$cmd" \
      && block "stay on the claimed branch; no merge, rebase, worktree or branch switching"
    grep -Eq "${sep}git[[:space:]]+branch[[:space:]]+-[dDmMf]" <<<"$cmd" && block "branch deletion or renaming"
    grep -Eq -- "--no-verify" <<<"$cmd" && block "--no-verify skips the repository's own hooks"
    if grep -Eq "${sep}rm[[:space:]]" <<<"$cmd" && grep -Fq '..' <<<"$cmd"; then
      block "rm with '..' in the command"
    fi
    if [ "$ROLE" = verifier ] || [ "$ROLE" = reviewer ]; then
      grep -Eq "${sep}git[[:space:]]+(add|commit|reset|checkout|restore|stash|clean|rm|mv|apply|am|cherry-pick|revert|tag)" <<<"$cmd" \
        && block "the verifier reads and runs; it never changes the branch"
    fi
    ;;
  Edit|Write|MultiEdit|NotebookEdit)
    { [ "$ROLE" = verifier ] || [ "$ROLE" = reviewer ]; } && block "the verifier does not edit files"
    path="$(jq -r '.tool_input.file_path // .tool_input.notebook_path // empty' <<<"$input")"
    [ -n "$path" ] || exit 0
    case "$path" in /*) ;; *) path="$WT/$path" ;; esac
    case "$path" in *'/../'*|*'/..') block "path with '..': $path" ;; esac
    case "$path" in
      "$WT"/*)      rel="${path#"$WT"/}" ;;
      "$WT_REAL"/*) rel="${path#"$WT_REAL"/}" ;;
      *) block "outside the worktree: $path" ;;
    esac
    CTX="${FACTORY_CONTEXT_DIR:-.factory-context}"
    if [ "$ROLE" = investigator ]; then
      # Investigation writes only: new test files, its report, scratch files,
      # and the superpowers workspace. Product code waits for the fix stage.
      case "$rel" in
        "$CTX/rootcause.md"|"$CTX"/scratch/*|.superpowers/sdd/*) exit 0 ;;
      esac
      if ! is_test_file "$rel"; then
        block "investigation stage: only new test files, $CTX/rootcause.md and $CTX/scratch/ may be written; the fix comes later"
      fi
    fi
    case "$rel" in "$CTX"/*) block "$rel is approved input (spec, plan, bug report, root cause); it is read-only" ;; esac
    if [ -n "${FACTORY_LOCKED_FILES:-}" ] && grep -Fxq -- "$rel" <<<"$FACTORY_LOCKED_FILES"; then
      block "$rel is a locked regression test: it must pass unchanged after the fix"
    fi
    if g="$(protected_match "$rel")"; then
      block "$rel is protected ($g); this needs a human"
    fi
    if is_check_file "$rel" && ! grep -Fxq -- "$rel" <<<"${FACTORY_TEST_CHANGES:-}" \
       && git -C "$WT" cat-file -e "$BASE:$rel" 2>/dev/null; then
      block "$rel decides the checks this work must pass; make the code pass them as they are"
    fi
    if [ "$TESTS_ARE_LOAD_BEARING" = true ] && is_test_file "$rel" \
       && git -C "$WT" cat-file -e "$BASE:$rel" 2>/dev/null; then
      # The approved issue may list existing tests that this change may edit.
      case "$ROLE" in implementer|fixer) allowed="${FACTORY_TEST_CHANGES:-}" ;; *) allowed="" ;; esac
      if [ -z "$allowed" ] || ! grep -Fxq -- "$rel" <<<"$allowed"; then
        block "$rel is an existing test file; add a new test file instead"
      fi
    fi
    ;;
esac
exit 0
