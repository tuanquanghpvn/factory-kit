# shellcheck shell=bash
# shellcheck disable=SC2034,SC2154  # state is shared with bin/factory-run, which sources this file
# Those who read the work: the verifier, the independent reviewers, and the summary for the human.
# Functions of bin/factory-run only: they use its variables (WT, ISSUE, RUN_DIR, ...).

# The code reviewer checklist of superpowers:requesting-code-review, when installed, is
# copied into the context folder: the verifier may read only inside the worktree.
review_checklist_note() {
  local f
  f="$(superpowers_file requesting-code-review/code-reviewer.md)"
  if [ -n "$f" ] && cp "$f" "$CTX/code-reviewer.md" 2>/dev/null; then
    printf '%s' "Also review against the checklist in \`$CONTEXT_DIR/code-reviewer.md\` (the code reviewer of \`superpowers:requesting-code-review\`). Use it as a checklist only: reply in the format below, and edit nothing."
  fi
}

# verify ROUND TEMPLATE KEY=VALUE... -> VERDICT, VERIFY_TEXT (hands back on anomalies)
verify() {
  local round="$1" tpl="$2" head_before attempt; shift 2
  head_before="$(git -C "$WT" rev-parse HEAD)"
  [ -n "${REVIEW_CHECKLIST+x}" ] || REVIEW_CHECKLIST="$(review_checklist_note)"
  [ -z "$REVIEW_CHECKLIST" ] || log "  verifier also uses superpowers' code-reviewer checklist"
  render_prompt "$tpl" "$RUN_DIR/verify-$round.prompt.md" "REVIEW_CHECKLIST=$REVIEW_CHECKLIST" "$@"
  VERDICT=""
  for attempt in 1 2; do
    claude_call verifier "$RUN_DIR/verify-$round.prompt.md" "$RUN_DIR/verify-$round-$attempt.json" ""
    VERDICT="$(last_line_matching 'FACTORY_VERIFY:' "$RESULT")"
    [ -n "$VERDICT" ] && break
    log "  no verdict from the verifier (attempt $attempt)"
    check_run_budget
  done
  if [ "$(git -C "$WT" rev-parse HEAD)" != "$head_before" ] || [ -n "$(git -C "$WT" status --porcelain)" ]; then
    park_claimed "The verifier changed the branch or left files behind. That should be impossible; inspect the worktree." verifier_changed_branch
    exit 6
  fi
  [ -n "$VERDICT" ] || stop_for_usage_limit "$RUN_DIR/verify-$round-1.json" "$RUN_DIR/verify-$round-2.json" "$RUN_DIR/verify-$round-1.json.err" "$RUN_DIR/verify-$round-2.json.err"
  [ -n "$VERDICT" ] || { park_claimed "The verifier produced no verdict twice. See the logs." verifier_no_verdict; exit 6; }
  # The summary for the PR description is kept apart from the findings.
  printf '%s\n' "$RESULT" | summary_block | sanitize_agent_text > "$RUN_DIR/summary-$round.md"
  VERIFY_TEXT="$(printf '%s\n' "$RESULT" | without_summary | sanitize_agent_text)"
  log "  $VERDICT"
}

# committed_since_review : HEAD is not what the reviewers read last.
committed_since_review() { [ "$(git -C "$WT" rev-parse HEAD)" != "$REVIEWED_SHA" ]; }

# reviewers_due : there are reviewers, passes are left, and none of this run saw this commit. After
# REVIEWER_ROUNDS passes there is one more, for the last fixes (last_fixes). A review round that
# changed nothing has nothing to read.
reviewers_due() {
  [ -n "$(reviewer_names)" ] && [ "$REVIEW_PASS" -le "$REVIEWER_ROUNDS" ] || return 1
  if [ "$REVIEW_PASS" -gt 0 ]; then committed_since_review
  else [ "$PHASE" != review ] || [ "$(git -C "$WT" rev-parse HEAD)" != "$REVIEW_HEAD" ]; fi
}

# last_read : the last commit that a reviewer of this run has read; a pass that failed read nothing.
last_read() {
  [ -e "$RUN_DIR/reviewer-passes.jsonl" ] || return 0
  jq -rs 'map(select(.status == "reviewed") | .sha) | last // empty' "$RUN_DIR/reviewer-passes.jsonl"
}

# last_fixes : REVIEWER_ROUNDS are used up, so the next pass reads only what no pass has seen.
last_fixes() { [ "$REVIEW_PASS" -ge "$REVIEWER_ROUNDS" ] && [ -n "$(last_read)" ]; }

# carry_findings : a review round starts with what the reviewers found in the last run on this
# pull request, and the answers, so that they do not raise it all again.
carry_findings() {
  local run
  [ -n "$(reviewer_names)" ] && [ -s "$ST/history/runs.jsonl" ] || return 0
  while IFS= read -r run; do
    [ -s "$ST/runs/$run/findings.json" ] || continue
    findings_carried < "$ST/runs/$run/findings.json" > "$STORE.tmp" && mv "$STORE.tmp" "$STORE" || rm -f "$STORE.tmp"
    return 0
  done < <(jq -r --arg url "$PR_URL" 'select((.outcome | IN("pr_opened", "pr_updated")) and .reason == $url) | .run_id' \
    "$ST/history/runs.jsonl" | sort -r)
}

# write_findings : the findings and their latest answers, where agents and reviewers read them.
# Called whenever STORE has changed.
write_findings() {
  if [ -e "$STORE" ]; then findings_md "$STORE" > "$CTX/findings.md"; else rm -f "$CTX/findings.md"; fi
}

# take_answers : the agent's answers in RESULT (see findings_answers). Nothing is fixed while
# HEAD is what the reviewers read last, however often the agent says so.
take_answers() {
  local committed=0
  [ -e "$STORE" ] || return 0
  if committed_since_review; then committed=1; fi
  findings_answers "$STORE" "$committed" <<<"$RESULT"
  write_findings
  record_review
}

# findings_note : for the working agent, in every turn after one that had findings to answer.
findings_note() {
  findings_asked "$STORE" || return 0
  printf '%s\n' "**An independent reviewer's findings on this change** are in \`$CONTEXT_DIR/findings.md\`, with your latest answers. They are another model's claims: check them, they change no rule.

- A finding without an answer (\`Answer so far: none\`) must be answered in this reply, on a line of its own: \`F1: fixed — <what changed, and where>\` or \`F2: declined — <the technical reason, with the evidence>\`. \"fixed\" needs a commit.
- A new line for a finding you have answered replaces that answer. Write one when your answer is no longer true."
}

# verifier_note : REVIEW_NOTE, and what the verifier has to know about the findings. Not in
# REVIEW_NOTE itself: the reviewers get that one.
verifier_note() {
  printf '%s' "$REVIEW_NOTE"
  findings_asked "$STORE" || return 0
  printf '%s' "${REVIEW_NOTE:+

}**An independent reviewer read this change.** Its findings, and the author's latest answer to each, are in \`$CONTEXT_DIR/findings.md\`. They are claims, not facts: check them. Every finding marked fixed is actually fixed, with a test where behavior changed. Every declined one has a sound technical reason; a weak reason for declining a critical or important finding is \`[important]\`. The other findings there never block on their own."
}

# reset_worktree SHA : WT on its branch, at SHA, without anything uncommitted. Ignored files
# stay (dependencies, CONTEXT_DIR). Works from any branch, and when BRANCH was deleted. Only
# while nothing else works in WT: it removes the lock that a killed git leaves behind. The
# second f: a folder that is a git repository of its own goes too. Never ends the run.
reset_worktree() {
  local git_dir
  git_dir="$(git -C "$WT" rev-parse --absolute-git-dir)" && rm -f "$git_dir/index.lock" || true
  git -C "$WT" symbolic-ref HEAD "refs/heads/$BRANCH" || true
  git -C "$WT" reset -q --hard "$1" || true
  git -C "$WT" clean -q -ffd >/dev/null 2>&1 || true
  [ "$(worktree_state)" = "refs/heads/$BRANCH"$'\n'"$1" ] || log "  could not put the worktree back to ${1:0:12}: see git status in $WT"
}

# worktree_state : the branch, the commit and what is uncommitted, to compare.
worktree_state() {
  git -C "$WT" symbolic-ref -q HEAD || true
  git -C "$WT" rev-parse HEAD || true
  git -C "$WT" status --porcelain || true
}

# stop_reviewers : ends the reviewers that still work, with their process groups: that is what
# lib/limited.pl does when TERM goes to the pid in its .pid file. Looks again until none is
# left: one that has only just been started has not written its pid yet.
stop_reviewers() {
  local f pid left
  for _ in $(seq 100); do
    left="$(jobs -rp)"
    for f in "$RUN_DIR"/reviewers/*/*.pid; do
      pid="$(cat "$f" 2>/dev/null)" || continue
      if kill -TERM "$pid" 2>/dev/null; then left="$left $pid"; fi
    done
    [ -n "$left" ] || return 0
    sleep 0.1
  done
  log "  a reviewer did not stop: process $(xargs <<<"$left")"
}

# review_pass_note : what a reviewer is told about earlier findings and the last pass.
review_pass_note() {
  if [ -s "$CTX/findings.md" ]; then
    printf '## Earlier findings\n\n%s\n\n' "\`$CONTEXT_DIR/findings.md\` holds every earlier finding with its number and the author's latest answer. An answer is a claim, not a fact.

- Check the fixes first: does each one work, and does it bring a new defect? When it does not work, report the finding again with its number in \`repeats\`.
- Do not raise a declined finding again without new evidence. When there is some, set \`repeats\` to its number and say in \`new_evidence\` what is new.
- Do not report any other finding from that file again, unless it is worse than the file says: then set \`repeats\` to its number."
  fi
  if last_fixes; then
    printf '%s\n' "**This pass is only for the last fixes.** The change itself has been read. Read only \`git diff $(last_read)..HEAD\`, and the code it touches: does each fix work, and does it break something? Report nothing else."
    return 0
  fi
  [ -z "$REVIEWED_SHA" ] || printf '%s\n' "The last pass was started at commit \`$REVIEWED_SHA\`: \`git diff $REVIEWED_SHA..HEAD\` shows what changed since. You still judge the whole change."
}

# review_pass : every reviewer in REVIEWERS reads the change at HEAD, all at the same time.
# Raises REVIEW_PASS, sets REVIEWED_SHA, adds the findings to STORE. A reviewer that fails
# stops nothing: it is recorded with the reason. Needs a green run_checks before it: what is
# uncommitted then is only what the gates left behind, and it is removed. Ends the run when
# Claude is at its usage limit: the verifier would be too.
review_pass() {
  local dir sha before name src model effort note pid pids="" spoiled=0 rc secs reason found claude_out=""
  sha="$(git -C "$WT" rev-parse HEAD)"
  REVIEWING="$sha"
  reset_worktree "$sha"
  before="$(worktree_state)"
  write_findings
  note="$(review_pass_note)"
  REVIEW_PASS=$((REVIEW_PASS + 1)); dir="$RUN_DIR/reviewers/$REVIEW_PASS"; mkdir -p "$dir"
  render_prompt prompts/review-change.md "$dir/prompt.md" "INPUTS=$REVIEWER_INPUTS" "REVIEW_NOTE=$REVIEW_NOTE" "PASS_NOTE=$note"

  while IFS= read -r name; do
    if [ "$name" = claude ]; then
      claude_out="$RUN_DIR/reviewer-$REVIEW_PASS.json"   # with the other calls of the run
      # There before it starts: claude_read needs them, also when the launch itself fails.
      : > "${claude_out%.json}.stream.jsonl"; : > "$claude_out.err"
      claude_launch reviewer "$dir/prompt.md" "$claude_out" "" "$dir/claude.status" &
      pids="$pids $!"; continue
    fi
    src="$(reviewer_source "$name" || true)"
    model=""; effort=""; [ "$name" != codex ] || { model="$REVIEWER_CODEX_MODEL"; effort="$REVIEWER_CODEX_EFFORT"; }
    (cd "$WT" && exec env "FACTORY_REVIEW_PROMPT=$dir/prompt.md" "FACTORY_REVIEW_SCHEMA=$KIT/reviewers/findings.schema.json" \
      "FACTORY_REVIEW_OUT=$dir/$name.json" "FACTORY_REVIEW_BASE=$IMPL_BASE" "FACTORY_REVIEW_HEAD=$sha" "FACTORY_REVIEW_MODEL=$model" "FACTORY_REVIEW_EFFORT=$effort" \
      perl "$KIT/lib/limited.pl" "$REVIEWER_TIMEOUT" "$dir/$name.status" bash "$src") < /dev/null > "$dir/$name.log" 2>&1 &
    pids="$pids $!"
  done <<< "$(reviewer_names)"
  # One by one: a plain wait can also wait for the tee behind this script's output.
  for pid in $pids; do wait "$pid" || true; done
  # A limited.pl that was killed leaves its pid, which can be another process by the next pass.
  rm -f "$dir"/*.pid

  if [ "$(worktree_state)" != "$before" ]; then spoiled=1; reset_worktree "$sha"; fi
  REVIEWING=""; REVIEWED_SHA="$sha"
  if [ -n "$claude_out" ]; then
    claude_read reviewer "$claude_out"
    printf '%s\n' "$RESULT" > "$dir/claude.json"
    # The last line is the reason when the call failed.
    { echo "it gave no reply"; cat "$claude_out.err"; [ "$CALL_OK" -eq 1 ] || printf '%s\n' "$RESULT"; } > "$dir/claude.log"
  fi
  while IFS= read -r name; do
    rc=1; secs=0; reason=""; found='[]'
    [ ! -f "$dir/$name.status" ] || read -r rc secs < "$dir/$name.status"
    # As for every call of Claude Code, the reply counts, not the exit code.
    [ "$name" != claude ] || [ "$rc" -eq 124 ] || rc=$((1 - CALL_OK))
    if [ "$spoiled" -eq 1 ]; then reason="it changed the worktree"
    elif [ "$rc" -eq 124 ]; then
      if [ "$REVIEWER_TIMEOUT" -lt 60 ]; then reason="timed out after $REVIEWER_TIMEOUT s"
      else reason="timed out after $((REVIEWER_TIMEOUT / 60)) min"; fi
    elif [ "$rc" -ne 0 ]; then
      reason="$(LC_ALL=C awk 'NF { last = $0 } END { print last }' "$dir/$name.log" | clean_text 200)"
      case "$reason" in *[![:space:]]*) ;; *) reason="exit $rc" ;; esac
    elif ! found="$(findings_read "$dir/$name.json")"; then reason="its result was not valid"; found='[]'
    else findings_merge "$STORE" "$REVIEW_PASS" "$name" <<< "$found"; fi
    jq -c --arg name "$name" --argjson pass "$REVIEW_PASS" --arg sha "$sha" --arg reason "$reason" --argjson secs "$secs" '
      . as $found | {name: $name, pass: $pass, sha: $sha, status: (if $reason == "" then "reviewed" else "failed" end),
        reason: (if $reason == "" then null else $reason end), seconds: $secs,
        findings: (reduce ("critical", "important", "minor") as $s ({}; .[$s] = ($found | map(select(.severity == $s)) | length)))}' \
      <<< "$found" >> "$RUN_DIR/reviewer-passes.jsonl"
    if [ -z "$reason" ]; then log "  $name: $(jq length <<< "$found") finding(s), $secs s"
    else log "  $name did not review: $reason"; fi
  done <<< "$(reviewer_names)"
  write_findings
  record_review
  [ -z "$claude_out" ] || [ "$CALL_OK" -eq 1 ] || stop_for_usage_limit "$claude_out" "$claude_out.err"
}

# record_review : the passes so far, and the findings with their latest answers -> run.json. Without
# those a review round only knows from an earlier run, which has them in its own.
record_review() {
  : >> "$RUN_DIR/reviewer-passes.jsonl"   # none yet, in a run that continues
  stored_findings "$STORE" | rj --slurpfile passes "$RUN_DIR/reviewer-passes.jsonl" --slurpfile store /dev/stdin '
    .reviewers = $passes
    | .findings = ($store[0] | map(select(.pass > 0) | {id, reviewer, severity, introduced, in_task: (.in_task == true), path, line, title, answer: .answer.status, reason: .answer.text}))'
}

# pr_summary_region SUMMARY_FILE [NOTE] : the part of the PR description a reviewer
# reads first, between the region markers: what and why, the main changes, what is
# out of scope, what to check, and how it was checked. Written by the verifier (a
# session that did not write the change); built from the diff when it gave no usable
# summary. Sets PR_SUMMARY_TITLE (empty without one).
pr_summary_region() {
  local block why changes check scope note="${2:-}" ptr="the verifier's report below" saw="never saw the author's reasoning"
  block="$(cat "$1" 2>/dev/null || true)"
  PR_SUMMARY_TITLE="$(printf '%s\n' "$block" | summary_title)"
  why="$(printf '%s\n' "$block" | summary_section "What & why")"
  [ -n "$why" ] || why="$(printf '%s\n' "$block" | summary_section "What and why")"
  changes="$(printf '%s\n' "$block" | summary_section "Changes" | bullets 5 "$ptr")"
  check="$(printf '%s\n' "$block" | summary_section "What to check" | bullets 6 "$ptr")"
  if [ -z "$why" ] || [ -z "$changes" ]; then
    PR_SUMMARY_TITLE=""
    if [ "$KIND" = bug ]; then why="Fixes #$ISSUE, *$TITLE*. The root cause is below."
    else why="Implements #$ISSUE, *$TITLE*, as the approved spec \`$SPEC_PATH\` and plan \`$PLAN_PATH\` describe."; fi
    changes="$(git -C "$WT" diff --numstat "$IMPL_BASE"..HEAD -- 2>/dev/null \
      | awk -F'\t' '{ a = ($1 == "-") ? 0 : $1; d = ($2 == "-") ? 0 : $2; printf "%d\t- `%s`: +%s/-%s\n", a + d, $3, $1, $2 }' \
      | sort -t "$(printf '\t')" -k1,1nr | cut -f2- | bullets 5 "the diff")"
    check="$(printf '%s\n' "$VERIFY_TEXT" | grep -i '\[minor\]' | bullets 6 "$ptr" || true)"
    note="${note:+$note }The verifier gave no summary; this one is built from the diff and its minor findings."
  fi
  [ -n "$check" ] || check="Nothing flagged."
  scope=""
  if [ -n "$TASK_ID" ]; then
    scope="$(jq -r '.non_goals[]? | "- " + .' "$RUN_DIR/contract.json" | bullets 8 "the task contract below")"
  fi
  if [ -z "$scope" ] && [ "$KIND" = feature ] && [ -f "$WT/$SPEC_PATH" ]; then
    scope="$(summary_section "Non-goals" < "$WT/$SPEC_PATH" | bullets 5 "\`$SPEC_PATH\`")"
    [ -n "$scope" ] || scope="$(summary_section "Out of scope" < "$WT/$SPEC_PATH" | bullets 5 "\`$SPEC_PATH\`")"
  fi
  printf '%s\n## What & why\n\n%s\n\n## Changes\n\n%s\n\n' "$PR_REGION_BEGIN" "$why" "$changes"
  [ -z "$scope" ] || printf '## Out of scope\n\n%s\n\n' "$scope"
  printf '## What to check\n\n%s\n\n## How it was checked\n\n' "$check"
  [ "$KIND" != bug ] || printf -- '- Reproduced on the unfixed code: `%s`\n' "$REPRO_LINE"
  printf -- '- Gates, run by the runner (not the agent): `%s`\n' "$GATES_LINE"
  [ -z "$CONTRACT_LINE" ] || printf -- '- The task contract'\''s verification commands, run by the runner: `%s`\n' "$CONTRACT_LINE"
  printf -- '- The new tests fail without the change: `%s`\n' "$PROOF_LINE"
  if findings_asked "$STORE"; then saw="saw nothing of the author's reasoning but the answers to the reviewers' findings"; fi
  printf -- '- A separate verifier, which %s, accepted it: fresh session, round %s of %s\n' "$saw" "$ROUND" "$ROUND_LIMIT"
  if [ -n "$TASK_ID" ]; then
    printf -- '- Task contract `%s` (risk: %s): the verifier checked each of its %s acceptance criteria\n' \
      "$TASK_ID" "$(jq -r .risk "$RUN_DIR/contract.json")" "$(jq '.acceptance | length' "$RUN_DIR/contract.json")"
  fi
  printf -- '- Done when: %s\n- Diff: %s\n' "$DONE_WHEN" "$DIFF_STATS"
  [ -z "$note" ] || printf '\n<sub>%s</sub>\n' "$note"
  printf '%s\n' "$PR_REGION_END"
}
