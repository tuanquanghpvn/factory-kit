# shellcheck shell=bash
# shellcheck disable=SC2034,SC2154  # state is shared with bin/factory-run, which sources this file
# Stopping and continuing: hands an issue back with its work saved, and opens saved work again.
# Functions of bin/factory-run only: they use its variables (WT, ISSUE, RUN_DIR, ...).

cleanup_local() {
  git worktree remove --force "$WT" >/dev/null 2>&1 || true
  git branch -D "$BRANCH" >/dev/null 2>&1 || true
}

# handback_question CATEGORY : what to tell the human when no agent asked something.
handback_question() {
  case "$1" in
    check:protected_path|check:investigation_protected_path|check:proposed_fix_protected|check:*too_large)
      echo "An answer cannot allow this: change the setting or narrow the work. You can still give guidance, or put the label back to continue." ;;
    budget_exceeded|stopped_by_user|runner_crashed|usage_limit|claude_call_failed)
      echo "Nothing to decide: put the label back to continue." ;;
    *) echo "Give guidance on how to go on, or put the label back to continue." ;;
  esac
}

# parked_session : the working agent's Claude session. A run stopped inside its first
# call has it only in that call's stream.
parked_session() {
  local s="${SESSION:-$SESSION_ID}" stream
  if [ -z "$s" ]; then
    stream="$(ls -t "$RUN_DIR"/implementer-*.stream.jsonl "$RUN_DIR"/fixer-*.stream.jsonl 2>/dev/null | head -n 1 || true)"
    [ -z "$stream" ] || s="$(jq -n -R -r 'first(inputs | fromjson? | objects | .session_id // empty)' "$stream" 2>/dev/null || true)"
  fi
  printf '%s\n' "$s"
}

# save_handback FILE PHASE CATEGORY KEY=VALUE... : what both kinds of saved state share,
# plus the given keys, with QUESTION, HANDBACK_REASON and HANDBACK_SUMMARY next to it. The first hand-back's
# run and time are kept: answers count from there.
save_handback() {
  local out="$1" phase="$2" category="$3" dir head tree now first reason; shift 3
  head="$(git -C "$WT" rev-parse HEAD 2>/dev/null)" || return 1
  tree="$(worktree_print "$WT")" || return 1
  now="$(now_utc)"; dir="$(dirname "$out")"
  # A state saved by an older version has no FIRST_*: its own hand-back is the first known.
  # shellcheck source=/dev/null
  first="$(f="$(resume_env "$ISSUE")" || exit 0; unset FIRST_RUN FIRST_AT; . "$f"
           printf '%s %s' "${FIRST_RUN:-$PARKED_RUN}" "${FIRST_AT:-$PARKED_AT}")"
  [ -n "$first" ] || first="$RUN_ID $now"
  mkdir -p "$dir" || return 1
  printf '%s\n' "$QUESTION" > "$dir/question.md" || return 1
  # A run that ended before its agent replied keeps the earlier summary, and the earlier
  # reason: no agent has dealt with the findings in it yet.
  if [ -n "$HANDBACK_SUMMARY" ] || [ ! -f "$dir/summary.md" ]; then
    printf '%s\n' "$HANDBACK_SUMMARY" > "$dir/summary.md" || return 1
  fi
  if [ -n "$HANDBACK_SUMMARY$FEEDBACK" ] || [ ! -f "$dir/reason.md" ]; then
    reason="$HANDBACK_REASON"
    # FEEDBACK that is still set was never answered (see claude_call): it goes along.
    case "$reason" in *"$FEEDBACK"*) ;; *) reason="$reason"$'\n\nFindings of the round before, not dealt with yet:\n\n'"$FEEDBACK" ;; esac
    printf '%s\n' "$reason" | sanitize_agent_text > "$dir/reason.md" || return 1
  fi
  save_env "$out" "PARKED_PHASE=$phase" "PARKED_RUN=$RUN_ID" "PARKED_AT=$now" \
    "FIRST_RUN=${first%% *}" "FIRST_AT=${first#* }" "PARKED_SHA=$head" "PARKED_TREE=$tree" \
    "PARKED_REASON=$category" "$@" || return 1
  rm -f "$dir/refused"
}

# save_investigation CATEGORY : where a handed-back investigation continues (see RESUME).
save_investigation() {
  local head
  head="$(git -C "$WT" rev-parse HEAD 2>/dev/null)" || return 1
  remove_probes
  save_handback "$BUG_DIR/investigation.env" investigate "$1" \
    "INVESTIGATE_BASE=${INVESTIGATE_BASE:-$head}" "SAVED_BASE_SHA=${BASE_SHA:-}"
}

# save_parked CATEGORY : where a handed-back feature or fix continues. Returns 1 when
# nothing is saved: a review round, nothing built yet, or a worktree that cannot be
# trusted (then an older state must not resume it either). The findings go last: without the
# latest ones the reviewers repeat themselves, but no answer is there without its commit.
save_parked() {
  local dir="$ST/parked/$ISSUE"
  [ "$PHASE" != review ] && [ -n "$IMPL_BASE" ] || return 1
  case "$1" in verifier_changed_branch|check:prove_restore_failed) drop_parked "$ISSUE"; return 1 ;; esac
  save_handback "$dir/state.env" "$PHASE" "$1" "PARKED_SESSION=$(parked_session)" \
    "SAVED_BASE=$BASE" "SAVED_BASE_SHA=$BASE_SHA" "SAVED_IMPL_BASE=$IMPL_BASE" "SAVED_TRUNK=$TRUNK" \
    "SAVED_STACKED_ON=$STACKED_ON" "SAVED_STACKED_PR=$STACKED_PR" "SAVED_HASH=$WANT_HASH" "SAVED_SPEC_IN_PR=$SPEC_IN_PR" \
    "SAVED_ROOTCAUSE_STATUS=$ROOTCAUSE_STATUS" "SAVED_HANDED_BACK_AT=$HANDED_BACK_AT" \
    "SAVED_REVIEWED_SHA=$REVIEWED_SHA" || return 1
  [ ! -e "$STORE" ] || { cp "$STORE" "$dir/findings.json.tmp" && mv -f "$dir/findings.json.tmp" "$dir/findings.json"; } \
    || log "could not save the reviewers' findings in $dir"
}

# park_claimed REASON(markdown) [CATEGORY] : hands the issue back and saves where it
# stopped, with QUESTION (a text by category when no agent asked) and HANDBACK_SUMMARY.
park_claimed() {
  local category="${2:-unknown}" saved="" asked="$QUESTION" report by_command reason headline trimmed row goes_on
  by_command="Or, on this machine, in one step: \`$(fcmd factory-batch) answer $ISSUE \"your answer\"\`, or \`/factory:run\` in Claude Code."
  log "handing #$ISSUE back to a human"
  outcome parked "$category" "$1"
  # The label first: the queue reads it, and whatever ends this run early must not
  # leave the issue in progress.
  back_to_human "$LABEL_PROGRESS"
  STAGE=parked
  [ -n "$QUESTION" ] || QUESTION="$(handback_question "$category")"
  HANDBACK_REASON="$1"
  if [ "$KIND" = bug ] && [ "$PHASE" = investigate ]; then
    if save_investigation "$category"; then saved=investigation; fi
  elif save_parked "$category"; then saved=work; fi
  # An older state stays with the run before: who has seen that one must hear of this one.
  [ -n "$saved" ] || write_refused "$(printf 'It went on, and stopped again:\n\n%s\n\nWhere it stopped could not be saved. The hand-back comment on the issue says how to go on.\n' "$1" | scrub_secrets)"
  [ -z "$saved" ] || rj --arg q "$QUESTION" '.question = $q'
  # The reason now comes after the question region, and readers take the last begin marker:
  # factory marker lines an agent quoted in it are dropped.
  reason="$(printf '%s\n' "$1" | strip_marker_lines)"
  headline="$(handback_headline "$reason")"
  trimmed="$(printf '%s\n' "$reason" | tr -d '\r' | awk 'NF { s = 1 } s')"
  # The layout's case: saved (the question region), asked (not saved, the question open),
  # plain (not saved and nothing asked, or a review round: the reason open).
  if [ -n "$saved" ]; then row=saved
  elif [ "$PHASE" != review ] && [ -n "$asked" ]; then row=asked   # the state could not be saved: no region, nothing to resume
  else row=plain; fi
  {
    if [ "$row" = plain ]; then
      printf '%s\n**Factory handed this issue back to you.**\n\n%s\n\n' "$PARK_MARK" "$reason"
    else
      printf '%s\n**Factory handed this issue back to you.** %s\n\n' "$PARK_MARK" "$headline"
    fi
    if [ "$row" = saved ]; then
      printf '**What it needs from you:**\n\n%s\n%s\n%s\n\n' "$QUESTION_REGION_BEGIN" "$QUESTION" "$QUESTION_REGION_END"
      if [ "$saved" = investigation ]; then goes_on="the investigation resumes from its branch with your answers"
      else goes_on="the work continues from where it stopped"; fi
      printf '**How to answer:** Answer on this issue, then put `%s` back and run `%s %s`: %s. %s\n\n' \
        "$LABEL_READY" "$(fcmd factory-run)" "$ISSUE" "$goes_on" "$by_command"
    else
      [ "$row" = plain ] || printf '**What it asked:**\n\n%s\n\n' "$asked"
      printf '**To retry:** Retry after fixing the cause: `%s %s --to ready` then `%s %s`\n\n' \
        "$(fcmd factory-release)" "$ISSUE" "$(fcmd factory-run)" "$ISSUE"
    fi
    # The full reason, unless it is open above or the headline already says all of it.
    [ "$row" = plain ] || [ "$headline" = "$trimmed" ] || printf '%s\n' "$reason" | details_block "Why it stopped"
    # The Logs line holds the run id: handback_at finds this comment by it.
    {
      if [ "$REMOTE_CLAIM" = true ]; then
        printf -- '- Branch `%s` (pushed to origin) and worktree `%s` were kept for inspection.\n' "$BRANCH" "$WT"
      else
        printf -- '- Branch `%s` (local only) and worktree `%s` were kept for inspection.\n' "$BRANCH" "$WT"
      fi
      printf -- '- Logs: `%s`\n' "$RUN_DIR"
      [ "$row" != saved ] || printf -- '- To start over instead: `%s %s --to ready`.\n' "$(fcmd factory-release)" "$ISSUE"
    } | details_block "Where the work is"
    if [ "$saved" = investigation ]; then
      # A resumed run that ends before its own report keeps the earlier one: the next
      # resume reads the questions from this comment.
      report="$WT/$CONTEXT_DIR/rootcause.md"
      [ -s "$report" ] || report="$WT/$CONTEXT_DIR/previous-rootcause.md"
      [ ! -s "$report" ] || sanitize_agent_text < "$report" | details_block "Investigation report"
    fi
  } | scrub_secrets > "$RUN_DIR/park.md"
  gh issue comment "$ISSUE" --body-file "$RUN_DIR/park.md" >/dev/null || true
  notify "Factory: #$ISSUE needs you" "$TITLE" "$(jq -r '.url // empty' "$RUN_DIR/issue.json" 2>/dev/null)"
}

# take_lock : one run at a time works on an issue. Only a run that continues saved work takes
# over the lock of a run that was killed: it then checks that the worktree is as it was saved.
take_lock() {
  mkdir -p "$ST/bugs"
  if with_lock "$ST/bugs/.take-lock" claim_issue_lock "$LOCK" $((RESUME | RESUME_BUILD)); then LOCKED_BY_ME=1
  else log "another run is working on #$ISSUE ($LOCK exists). If none is, $(fcmd factory-release) $ISSUE removes the lock, and says what else it removes"; outcome claimed_elsewhere lock "$LOCK"; exit 4; fi
}

# refuse_remade WHAT OUTPUT CATEGORY ADVICE : the worktree of saved work could not be made
# again. That can be due to this one issue's branch, so it must not halt a batch (exit 5).
refuse_remade() {
  refuse_resume "The worktree was deleted, and making it again from the branch \`$BRANCH\` did not work: $1.

\`\`\`text
$(printf '%s\n' "$2" | sanitize_agent_text)
\`\`\`

$4 Then put \`$LABEL_READY\` back. Do not commit to the branch: only the commit the work stopped at continues. To start over: \`$(fcmd factory-release) $ISSUE --to ready\`." "$3"
}

run_setup() {
  local cmd
  if ! cmd="$(install_deps "$WT" "$RUN_DIR/setup.log")"; then
    [ "$STAGE" != remade ] || refuse_remade "the setup command \`$cmd\` failed" "$(tail -n 20 "$RUN_DIR/setup.log")" setup_failed \
      "Fix the cause on this machine (tools, network, sign-in), or set \`SETUP_CMD\` to a command that works on this branch."
    tail -n 30 "$RUN_DIR/setup.log"; log "dependency install failed"; outcome setup_failed dependency_install "$cmd"; exit 5
  fi
  [ -z "$cmd" ] || log "setup: $cmd"
}

# remove_probes : deletes untracked *.factory-probe.* files, the name the investigator
# gives a probe that must sit in the test tree to run (it may not delete files itself).
remove_probes() {
  local f
  while IFS= read -r -d '' f; do
    case "${f##*/}" in *.factory-probe.*) rm -f -- "$WT/$f" && log "  removed probe file $f" ;; esac
  done < <(git -C "$WT" ls-files -z --others --exclude-standard)
}

no_leftovers() {
  local left; left="$(git -C "$WT" status --porcelain)"
  [ -z "$left" ] && return 0
  [ "$STAGE" != remade ] || refuse_remade "setup changed files in it" "$(printf '%s\n' "$left" | sed -n 1,20p)" setup_failed \
    "Set \`SETUP_CMD\` to a command that leaves no changes on this branch."
  printf '%s\n' "$left" | head -n 20
  log "setup or gates changed the worktree (above). Commit the lockfile to $BASE, add build output to .gitignore, or set SETUP_CMD."
  outcome setup_failed leftovers "$(printf '%s' "$left" | head -n 3 | tr '\n' ' ')"
  exit 5
}

# open_parked_worktree : WT on its branch, with the commit and the uncommitted changes of the
# hand-back, or a refusal. A deleted one is made again from the branch: its uncommitted
# changes are lost, so only the commit is compared. Sets TREE_NOTE, for the agent.
open_parked_worktree() {
  local clean want head tree ref="refs/heads/$BRANCH" what="The worktree \`$WT\`" why="" f
  clean="$(sha256_stdin < /dev/null)"
  want="${PARKED_TREE:-$clean}"   # an older version saved none, and resumed only a clean worktree
  if [ -d "$WT" ]; then
    head="$(git -C "$WT" rev-parse HEAD 2>/dev/null || true)"
    tree="$(worktree_print "$WT" || true)"
    ref="$(git -C "$WT" symbolic-ref -q HEAD || true)"   # empty: detached
  else
    what="The branch \`$BRANCH\`"
    head="$(git rev-parse "$ref")"; tree="$want"
  fi
  if [ -z "$head" ] || [ -z "$tree" ]; then why="git cannot read it"
  elif [ "$ref" != "refs/heads/$BRANCH" ]; then why="it is not on its branch \`$BRANCH\` but on \`${ref:-a detached HEAD}\`"
  elif [ "$head" != "$PARKED_SHA" ]; then why="it is at commit \`${head:0:12}\`, the work stopped at \`${PARKED_SHA:0:12}\`"
  elif [ "$tree" != "$want" ]; then why="its uncommitted changes are not the ones the work stopped with"; fi
  if [ -n "$why" ]; then
    [ ! -d "$WT" ] || git -C "$WT" status --short | sed -n 1,20p || true
    refuse_resume "$what is not as the hand-back left it: $why. Undo what changed since, then put \`$LABEL_READY\` back. To start over: \`$(fcmd factory-release) $ISSUE --to ready\`." worktree_changed
  fi
  if [ ! -d "$WT" ]; then
    git worktree remove --force "$WT" >/dev/null 2>&1 || true   # deleted by hand: git still lists it
    STAGE=remade
    git worktree add -q "$WT" "$BRANCH" 2> "$RUN_DIR/worktree.err" \
      || refuse_remade "git refused" "$(tail -n 20 "$RUN_DIR/worktree.err")" worktree_changed \
           "If the branch is checked out somewhere else, switch that checkout to another branch."
    run_setup; no_leftovers
    TREE_NOTE="The worktree was deleted and has been made again from the branch; nothing was uncommitted."
    if [ "$want" != "$clean" ]; then
      TREE_NOTE="The worktree was deleted and has been made again from the branch: its uncommitted changes are lost."
      log "$WT was deleted: made again from $BRANCH, its uncommitted changes are lost"
    fi
  elif [ "$tree" != "$clean" ]; then
    TREE_NOTE="The worktree still has the uncommitted changes it stopped with (\`git status\`, \`git diff\`). Commit what belongs to the change and discard the rest."
  else
    TREE_NOTE="The worktree has no uncommitted changes."
  fi
  if f="$(resume_env "$ISSUE")"; then rm -f "$(dirname "$f")/refused"; fi   # it goes on now
}
