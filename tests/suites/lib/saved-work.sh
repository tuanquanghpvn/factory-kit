# shellcheck shell=bash disable=SC2034,SC2120,SC2154
# What the suites saved-work, saved-work-away, saved-work-trust, saved-work-word, saved-work-proof share.
# Two machines: A is the world of setup, B has a hub, a checkout, worktrees and Claude sessions of its
# own. They share origin and GitHub.
REF=refs/factory/saved/factory
at() { # A | B : from now on every command runs on that machine
  if [ "$1" = A ]; then M="$W"; else M="$W/b"; fi
  export FACTORY_HUB_DIR="$M/hub" FACTORY_WORKTREE_ROOT="$M/wt" FAKE_CLAUDE_DIR="$M/claude"
  ST="$M/hub/repos/me__demo"; WTD="$M/wt/me__demo"; cd "$M/repo" || exit 1
}
two() { # [SETTING...] : both machines share saved work
  setup; mkdir -p "$W/b/claude"
  git clone -q -b main "$ORIGIN" "$W/b/repo"; at B
  git config user.email t@t; git config user.name t; git config push.negotiate false
  "${B}factory-init" > "$W/install-b.log" 2>&1
  for m in A B; do
    at $m; on_github; git config core.excludesFile /dev/null   # the machine's own may ignore .env
    [ $m = A ] || printf 'TEST_FILES_CMD="node --test"\nUSE_CAFFEINATE=false\nNOTIFY=false\nBASELINE_GATES=none\nAI_REVIEW=false\n' >> "$ST/config.conf"
    printf '%s\n' SAVED_WORK=remote "$@" >> "$ST/config.conf"
  done
  at A
}
tip() { git ls-remote origin "$REF/$1" | cut -f1; }          # feat-1 -> the commit on origin
subject() { git -C "$ORIGIN" log -1 --format=%s "$REF/$1"; }
why() { jq -r '"\(.outcome) \(.reason_category)"' "$(last_run_dir)/run.json"; }
where() { jq -r '"\(.saved_work.at) \(.saved_work.why)"' "$(last_run_dir)/run.json"; }
runnable() { "$HERE/unit/ask" runnable | tr '\n' ' '; }
comments_of() { cat "$FAKE_GH_DIR/comments/$1.md"; }
kept() { [ "$RC" -eq 6 ] && [ -z "$(tip feat-1)" ] && [ "$(where)" = "here $1" ] && [ -f "$ST/parked/1/state.env" ] && comments_of 1 | grep -q "It can only continue on this machine: $2" && ! comments_of 1 | grep -q factory-saved; }
drop_in() { # FILE TEXT : the agent leaves this file
  printf '%s\n' "$2" > "$W/dropped"; export FAKE_DROP="$1" FAKE_DROP_FROM="$W/dropped"
}
refused() { [ "$RC" -eq 6 ] && [ "$(why)" = "refused saved_work_invalid" ] && [ "$(labels_of 1)" = "factory:needs-info" ] && grep -q "$1" <<<"$OUT" && [ ! -e "$ST/parked/1" ] && [ ! -e "$WTD/feat-1" ] && [ ! -e "$W/pwned" ] && [ ! -e "$FAKE_CLAUDE_DIR/implementer-1.pid" ]; }
anew() { rm -rf "$FAKE_CLAUDE_DIR"; mkdir -p "$FAKE_CLAUDE_DIR"; }   # the fake asks only in its first call
change() { jq --argjson n "$1" "map(if .number == \$n then $2 else . end)" "$FAKE_GH_DIR/issues.json" > "$W/i.json" && mv "$W/i.json" "$FAKE_GH_DIR/issues.json"; }
# released : handed back on A, released on B; A has not looked since.
released() { two; run ask-dirty; at B; next_second; factory-release 1 --yes > "$W/rel.log" 2>&1; at A; anew; next_second; ready_again 1; }
copy() { [ -e "$ST/parked/1/state.env" ] && [ -e "$WTD/feat-1/src/draft.js" ]; }
