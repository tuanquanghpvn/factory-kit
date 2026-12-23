# shellcheck shell=bash
# shellcheck disable=SC2034,SC2154  # state is shared with bin/factory-run, which sources this file
# The agents: prompts, calls of Claude Code, budgets and limits, what an agent asks.
# Functions of bin/factory-run only: they use its variables (WT, ISSUE, RUN_DIR, ...).

# render_prompt TEMPLATE OUT KEY=VALUE... : the shared variables first, so the
# phase's own KEY=VALUE arguments win where they overlap (e.g. GATE_LEVEL).
render_prompt() {
  local tpl="$1" out="$2"; shift 2
  set -- "ISSUE=$ISSUE" "TITLE=$TITLE" "DONE_WHEN=$DONE_WHEN" "BRANCH=$BRANCH" \
    "IMPL_BASE=$IMPL_BASE" "GATES=$GATES" "GATE_LEVEL=$GATE_LEVEL" "TEST_RULE=$TEST_RULE" \
    "TEST_CHANGES_NOTE=$TEST_CHANGES_NOTE" \
    "PROTECTED=$PROTECTED_GLOBS" "MAX_LINES=$MAX_CHANGED_LINES" "MAX_TEST_LINES=$MAX_TEST_LINES" "MAX_DELETED_LINES=$MAX_DELETED_LINES" "MAX_ROUNDS=$ROUND_LIMIT" \
    "CONTEXT_DIR=$CONTEXT_DIR" "TOOLS_NOTE=$TOOLS_NOTE" "BASE_SHA=${BASE_SHA:-}" "CONTRACT_NOTE=$CONTRACT_NOTE" \
    "QUESTION_NOTE=$QUESTION_NOTE" "CHECKS_NOTE=${CHECKS_NOTE:-}" "FINDINGS_NOTE=$(findings_note)" "LOCKED_CSV=$(printf '%s' "${LOCKED_TESTS:-}" | paste -sd ',' -)" "$@"
  render "$(kit_file "$tpl")" "$@" > "$out"
}

# judges ROLE : it reads the work and does none of it: a session of its own every time, whose
# reply is never the author's.
judges() { case "$1" in verifier|reviewer) ;; *) return 1 ;; esac; }

# role_model ROLE : the model of its calls; empty: Claude Code's own default.
role_model() {
  case "$1" in
    verifier) printf '%s' "$VERIFY_MODEL" ;;
    reviewer) printf '%s' "${REVIEWER_CLAUDE_MODEL:-$VERIFY_MODEL}" ;;
    *)        printf '%s' "$IMPLEMENT_MODEL" ;;
  esac
}

# role_effort ROLE : how hard its calls think; empty: Claude Code's own default.
role_effort() { if judges "$1"; then printf '%s' "$VERIFY_EFFORT"; else printf '%s' "$IMPLEMENT_EFFORT"; fi; }

# role_settings ROLE : the name of its settings file.
role_settings() { if judges "$1"; then echo verifier; else echo implementer; fi; }

# claude_call ROLE PROMPT_FILE OUT_JSON [RESUME_SESSION] : one call of Claude Code, and what
# claude_read sets.
claude_call() {
  claude_launch "$1" "$2" "$3" "${4:-}"
  claude_read "$1" "$3" "${4:-}"
}

# claude_launch ROLE PROMPT_FILE OUT_JSON [RESUME_SESSION] [STATUS_FILE] : runs Claude Code; its
# events go to a file next to OUT_JSON. With STATUS_FILE for at most REVIEWER_TIMEOUT seconds
# (lib/limited.pl). Sets nothing and leaves run.json alone, so it can run in the background.
claude_launch() {
  local role="$1" prompt="$2" out="$3" resume="${4:-}" status="${5:-}" model effort extra kv cmd=("$CLAUDE_BIN")
  model="$(role_model "$role")"; effort="$(role_effort "$role")"
  [ -z "$status" ] || cmd=(perl "$KIT/lib/limited.pl" "$REVIEWER_TIMEOUT" "$status" "$CLAUDE_BIN")
  local envs=("FACTORY_RUN=1" "FACTORY_ROLE=$role" "FACTORY_WORKTREE=$WT" "FACTORY_BASE_SHA=$BASE_SHA"
              "FACTORY_CONTEXT_DIR=$CONTEXT_DIR" "FACTORY_LOCKED_FILES=$LOCKED_TESTS")
  case "$role" in implementer|fixer) envs+=("FACTORY_TEST_CHANGES=$FACTORY_TEST_CHANGE_PATHS") ;; esac
  # The tools' environment is for the tools: gates.sh undoes it, so that the agent's gates see
  # what the runner's see (its names, and the runner's own values of them).
  local key keys=""
  while IFS= read -r kv; do
    [ -n "$kv" ] || continue
    key="${kv%%=*}"; keys="$keys $key"; envs+=("$kv")
    [ -z "${!key+x}" ] || envs+=("FACTORY_OUTER_$key=${!key}")
  done < <(tools_env_lines)
  envs+=("FACTORY_TOOLS_ENV=$keys")
  # stream-json keeps every event (each tool call and its result), not only the
  # final answer: the full transcript stays with the run for later review.
  set -- -p --output-format stream-json --verbose --permission-mode dontAsk --settings "$RUN_DIR/$(role_settings "$role")-settings.json"
  set -- "$@" ${MCP_ARGS[@]+"${MCP_ARGS[@]}"}
  [ -n "$model" ] && set -- "$@" --model "$model"
  [ -n "$effort" ] && set -- "$@" --effort "$effort"
  [ -n "$resume" ] && set -- "$@" --resume "$resume"
  set -f
  for extra in $CLAUDE_EXTRA_ARGS; do set -- "$@" "$extra"; done
  set +f
  log "claude ($role${resume:+, resumed}) ... this can take a while"
  (cd "$WT" && env "${envs[@]}" "${cmd[@]}" "$@" < "$prompt" > "${out%.json}.stream.jsonl" 2> "$out.err") || true
}

# session_cost_before SESSION : what Claude Code had reported for that session by the end of its
# last call, in this run or an earlier one of this repository; 0 when there is none.
session_cost_before() {
  local files=() f
  while IFS= read -r f; do files+=("$f"); done < <(grep -lF -- "$1" "$ST"/runs/*/run.json 2>/dev/null)
  [ "${#files[@]}" -gt 0 ] || { echo 0; return 0; }
  # Before session_cost_usd was recorded, cost_usd was what the session had cost.
  jq -s --arg s "$1" '[.[].claude.calls[]? | select(.session == $s) | (.session_cost_usd // .cost_usd // 0)] | max // 0' "${files[@]}" 2>/dev/null || echo 0
}

# claude_read ROLE OUT_JSON [RESUMED_SESSION] : what that call gave -> OUT_JSON, run.json,
# RESULT, SESSION_ID, CALL_OK. Before the budget check may hand back, also what a working agent's reply gives:
# SESSION, its answers to the reviewers, and FEEDBACK is cleared, which it has dealt with.
claude_read() {
  local role="$1" out="$2" stream="${2%.json}.stream.jsonl" model total=0 cost=0 before=0
  model="$(role_model "$role")"
  # The final "result" event has the same shape as --output-format json.
  jq -R -c 'fromjson? | select(type == "object" and .type == "result")' "$stream" 2>/dev/null | tail -n 1 > "$out"
  CALL_OK=0; RESULT=""; SESSION_ID=""
  if jq -e 'type == "object"' "$out" >/dev/null 2>&1; then
    RESULT="$(jq -r '.result // empty' "$out")"
    SESSION_ID="$(jq -r '.session_id // empty' "$out")"
    [ "$(jq -r '.is_error // false' "$out")" = false ] && [ -n "$RESULT" ] && CALL_OK=1
    # total_cost_usd of a resumed session is all it has cost, earlier runs included: this call
    # cost the rest. A total below the earlier one is a count that started again.
    total="$(jq '.total_cost_usd // 0' "$out")"
    [ -z "${3:-}" ] || before="$(session_cost_before "$SESSION_ID")"
    cost="$(jq -n --argjson t "$total" --argjson b "$before" 'if $t >= $b then (($t - $b) * 1000000 | round / 1000000) else $t end')"
    log "  done: $(jq -r --arg c "$cost" '"\(.subtype // "?") turns=\(.num_turns // "?") cost=$\($c) permission_denials=\(.permission_denials // [] | length)"' "$out")"
    [ "$(jq -r '.permission_denials // [] | length' "$out")" -eq 0 ] \
      || log "  denied tool calls (if legitimate: copy $KIT/settings/$(role_settings "$role").json to $ST/settings/ and widen it, or grant a read-only tool with factory-tools): $(jq -c '[.permission_denials[]? | .tool_name] | unique' "$out")"
    [ "$CALL_OK" -eq 1 ] || [ "$(jq -r '.is_error // false' "$out")" = false ] \
      || log "  error: $(jq -r '.result // "?"' "$out" | head -c 300)"
  else
    log "  claude produced no result event; see $stream and $out.err"
  fi
  # The author's own account, for a hand-back and the PR. Its question is kept apart,
  # except in a review round, whose hand-back has no place of its own for it.
  if ! judges "$role" && [ "$CALL_OK" -eq 1 ]; then
    HANDBACK_SUMMARY="$(printf '%s\n' "$RESULT" | if [ "$PHASE" = review ]; then cat; else without_question; fi | sanitize_agent_text)"
    [ -z "$SESSION_ID" ] || SESSION="$SESSION_ID"
    FEEDBACK=""
    take_answers
  fi
  # Account for the call in run.json: cost, turns, denied tools, per call.
  local turns=0 denied='[]'
  if [ -s "$out" ]; then
    turns="$(jq '.num_turns // 0' "$out")"
    denied="$(jq -c '[.permission_denials[]? | (.tool_name // "?")]' "$out")"
  fi
  rj --arg role "$role" --arg sid "$SESSION_ID" --arg file "$(basename "$stream").gz" --argjson ok "$CALL_OK" \
     --argjson cost "$cost" --argjson total "$total" --argjson turns "$turns" --argjson den "$denied" --arg model "${model:-default}" \
     '.claude.calls += [{role: $role, session: $sid, ok: ($ok == 1), model: $model, cost_usd: $cost, session_cost_usd: $total, turns: $turns, denied: $den, transcript: $file}]
      | .claude.cost_usd += $cost | .claude.turns += $turns | .claude.denied = ((.claude.denied + $den) | unique)'
  judges "$role" || check_run_budget "$role"   # what a judge says is read first
}

# check_run_budget [ROLE] : hands the issue back once this run's Claude calls cost more than
# MAX_COST_PER_RUN (checked after each call; a call is never cut off half way). What the
# working agent ROLE asked in that call is what the human has to answer.
check_run_budget() {
  local spent over line; spent="$(jq -r '.claude.cost_usd // 0' "$RJ")"
  over_budget "$MAX_COST_PER_RUN" "$spent" || return 0
  log "  budget: \$$spent spent, MAX_COST_PER_RUN=\$$MAX_COST_PER_RUN"
  over="This run's Claude calls cost \$$spent, over \`MAX_COST_PER_RUN\` (\$$MAX_COST_PER_RUN). The work so far is kept."
  if [ -n "${1:-}" ] && [ "$CALL_OK" -eq 1 ]; then
    if [ "$1" = investigator ]; then
      line="$(last_line_matching 'FACTORY_INVESTIGATE:' "$RESULT")"
      if investigation_stopped "$line"; then stop_investigation "$line" "$over"; fi
      if asks_something; then stop_investigation "FACTORY_INVESTIGATE: status=blocked reason=it has a question" "$over"; fi
    else
      line="$(last_line_matching 'FACTORY_IMPLEMENT:' "$RESULT")"
      case "$line" in *status=blocked*) stop_build "$line" "$over" ;; esac
      # A review round has no place for a question (see QUESTION_NOTE).
      if [ "$PHASE" != review ] && asks_something; then stop_build "FACTORY_IMPLEMENT: status=blocked reason=it has a question" "$over"; fi
    fi
  fi
  park_claimed "$over Check the logs for a loop, then raise the limit or split the issue." budget_exceeded
  exit 6
}

# stop_for_usage_limit OUT_FILE... : Claude Code reports a usage or rate limit. Nothing
# is wrong with the issue, and the watch pauses until the limit resets. A feature goes back
# to the queue with its work saved, a review change as it was. A bug is handed back with its
# work saved, and waits for the label. Returns when the files report no limit.
stop_for_usage_limit() {
  local until when kept=""
  until="$(usage_limit_reset "$@" 2>/dev/null)" || return 0
  when="$(date -r "$until" '+%Y-%m-%d %H:%M' 2>/dev/null || date -d "@$until" '+%Y-%m-%d %H:%M' 2>/dev/null || echo "$until")"
  log "Claude usage limit reached; resets around $when"
  watch_pause "$until" "Claude usage limit (#$ISSUE)"
  if [ "$KIND" = bug ] && [ "$REVIEW_MODE" -eq 0 ]; then
    park_claimed "Claude Code reached its usage limit (resets around $when), so nothing was judged. The work so far is kept. Put \`$LABEL_READY\` back after the reset, or release with \`$(fcmd factory-release) $ISSUE\` to start over." usage_limit
    exit 7
  fi
  if [ "$REVIEW_MODE" -eq 0 ]; then
    QUESTION="$(handback_question usage_limit)"; HANDBACK_REASON="Claude Code reached its usage limit; the last turn was not judged."
    if ! save_parked usage_limit; then
      if ! resume_env "$ISSUE" >/dev/null; then
        # Ready with its branch on origin and no state, it would never run again.
        QUESTION=""
        park_claimed "Claude Code reached its usage limit (resets around $when), and where the work stopped could not be saved." usage_limit
        exit 7
      fi
      log "could not save where the work stopped: the earlier state stays"
    fi
    kept=" The work so far is kept on this machine, and continues from where it stopped. To start over, or to free the issue for another machine: \`$(fcmd factory-release) $ISSUE --to ready\`."
  fi
  outcome requeued usage_limit "Claude usage limit; back in the queue, resets around $when"
  STAGE=requeued
  [ "$REVIEW_MODE" -eq 0 ] || git worktree remove --force "$WT" >/dev/null 2>&1 || true
  printf '<!-- factory-requeue:v1 -->\n**Factory paused this issue: Claude Code reached its usage limit** (resets around %s). Nothing is wrong with the issue: it is back in the queue as `%s`, and the watch starts it again after the reset.%s\n\n<sub>run %s</sub>\n' \
    "$when" "$FROM_LABEL" "$kept" "$RUN_ID" > "$RUN_DIR/requeue.md"
  gh issue comment "$ISSUE" --body-file "$RUN_DIR/requeue.md" >/dev/null || true
  gh_set_label "$ISSUE" "$LABEL_PROGRESS" "$FROM_LABEL" || true
  NEWS_SCOPE=all notify "Factory paused: Claude usage limit" "resets around $when"
  exit 7
}

# agent_turn ROLE PROMPT OUT : resumes SESSION when it can; hands the issue back
# when Claude Code itself fails (sign-in, quota, network).
agent_turn() {
  claude_call "$1" "$2" "$3" "$SESSION"
  if [ "$CALL_OK" -ne 1 ] && [ -n "$SESSION" ]; then
    log "  resume failed; retrying with a fresh session"
    claude_call "$1" "$2" "$3" ""
  fi
  if [ "$CALL_OK" -ne 1 ]; then
    stop_for_usage_limit "$3" "$3.err"
    park_claimed "The Claude Code call failed, so nothing was judged:

\`\`\`
$(jq -r '.result // empty' "$3" 2>/dev/null | head -c 500; tail -n 5 "$3.err" 2>/dev/null)
\`\`\`

Check \`claude\` works in a terminal (sign-in, usage limits), then run it again as described below." claude_call_failed
    exit 6
  fi
  return 0
}

# record_round PHASE ROUND AGENT_STATUS : one entry per round in run.json. Its turn is
# "findings" when the agent answered reviewers, else "build".
record_round() {
  rj --arg ph "$1" --argjson r "$2" --arg turn "$(if [ "$TURN" = findings ]; then echo findings; else echo build; fi)" \
     --arg agent "$3" --arg res "${CHECK_RESULT:-}" \
     --arg cats "$(printf '%s' "${CHECK_CATS:-}" | xargs)" --arg g "${GATES_LINE:-}" --arg p "${PROOF_LINE:-}" \
     --arg rp "${REPRO_LINE:-}" --arg d "${DIFF_STATS:-}" \
     '.rounds += [{phase: $ph, round: $r, turn: $turn, agent: $agent, checks: $res,
        categories: ($cats | split(" ") | map(select(. != ""))), gates: $g, proof: $p, repro: $rp, diff: $d, verdict: null}]'
}
record_verdict() { rj --arg v "$1" '.rounds[-1].verdict = $v'; }

# agent_question STATUS_LINE : what the agent that stopped asks -> QUESTION: its question
# block, else the reason on its status line.
agent_question() {
  QUESTION="$(printf '%s\n' "$RESULT" | question_block | sanitize_agent_text)"
  case "$QUESTION" in *[![:space:]]*) ;; *) QUESTION="$(printf '%s\n' "${1#*reason=}" | sanitize_agent_text)" ;; esac
}

# asks_something : the reply holds a question block with a text in it.
asks_something() { grep -q '[^[:space:]]' <<<"$(question_block <<<"$RESULT")"; }

# investigation_stopped LINE : the investigator's status line says that it needs the human.
investigation_stopped() { case "$1" in *status=not_reproduced*|*status=environmental*|*status=blocked*) return 0 ;; esac; return 1; }

# stop_investigation LINE [NOTE], stop_build LINE [NOTE] : the agent stopped with that status
# line: hands the issue back with what it asks, and ends the run.
stop_investigation() {
  INV_STATUS="$(printf '%s' "$1" | sed -n 's/.*status=\([a-z_]*\).*/\1/p')"
  CHECK_RESULT=""; CHECK_CATS=""; record_round investigate "$ROUND" "$INV_STATUS"
  agent_question "$1"
  park_claimed "The investigation stopped: \`${1#FACTORY_INVESTIGATE: }\`

${2:+$2

}$HANDBACK_SUMMARY" "investigation_$INV_STATUS"
  exit 6
}
stop_build() {
  local category=agent_blocked
  CHECK_RESULT=""; CHECK_CATS=""; record_round "$PHASE" "$ROUND" blocked
  case "${1#*reason=}" in architecture*) category=agent_blocked_architecture ;; esac
  agent_question "$1"
  park_claimed "The $ROLE stopped: \`${1#*reason=}\`

${2:+$2

}Its summary:

$HANDBACK_SUMMARY" "$category"
  exit 6
}

last_line_matching() { printf '%s\n' "$2" | grep -E "^$1" | tail -n 1 || true; }
