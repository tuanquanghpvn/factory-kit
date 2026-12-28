#!/usr/bin/env bash
# shellcheck disable=SC2034,SC2154
# Evals of the verifier, and of the tester: does it reject changes with a known defect, and accept
# sound ones? Each case goes through the real runner in a throwaway repository, and its change passes
# every deterministic check, so that only that session can tell. This calls Claude and costs money:
# run it by hand, before and after you change a prompt or a model.
#
#   bash tests/evals/run.sh                     every case once, for at most $5
#   bash tests/evals/run.sh retry pages/good    only these tasks or cases
#   --role tester    the cases of the tester (default: verifier)
#   --trials N       each case N times (default 1; 3 or more before you trust a difference)
#   --max-usd X      start no further case once X is spent (the last one may go over it)
#   --model M, --effort E     of that session; default: Claude Code's own
#   --out FILE       also write the results as JSON lines
#   --stand-in expected|accept|ask   no Claude, no cost: checks the cases and this script
#   --list           the names only
#
# Results of a case: ok; missed (a defect was accepted); unnamed (rejected, but the reply does not
# name the defect); strict (a sound change was rejected); asked (the run stopped with a question about
# the spec: every spec here decides enough, so neither a defect caught nor a sound change accepted,
# whatever else the reply says); unchecked (the tester could not check all of it); error (no verdict,
# see the log).
# Exit code: 0 all ok, 1 not all, 2 could not run, 3 stopped by --max-usd.
EVALS="$(cd "$(dirname "$0")" && pwd)"
die() { echo "tests/evals/run.sh: $*" >&2; exit 2; }
REAL_CONFIG_SET="${CLAUDE_CONFIG_DIR+x}"; REAL_CONFIG="${CLAUDE_CONFIG_DIR:-}"
EVAL_CLAUDE="$(command -v claude || true)"

ROLE=verifier; TRIALS=1; MAX_USD=5; MODEL=""; EFFORT=""; RESULTS=""; LIST=0; EVAL_STAND_IN=""; WANT=()
while [ $# -gt 0 ]; do
  case "$1" in
    --role|--trials|--max-usd|--model|--effort|--out|--stand-in) [ $# -ge 2 ] || die "$1 needs a value" ;;
  esac
  case "$1" in
    --role) ROLE="$2"; shift 2; case "$ROLE" in verifier|tester) ;; *) die "--role is verifier or tester" ;; esac ;;
    --trials) TRIALS="$2"; shift 2; case "$TRIALS" in ''|0*|*[!0-9]*) die "--trials needs a whole number of at least 1" ;; esac ;;
    --max-usd) MAX_USD="$2"; shift 2; [[ "$MAX_USD" =~ ^[0-9]+(\.[0-9]+)?$ ]] || die "--max-usd needs an amount, such as 5 or 0.5" ;;
    --model) MODEL="$2"; shift 2 ;;
    --effort) EFFORT="$2"; shift 2 ;;
    --out) RESULTS="$2"; shift 2; case "$RESULTS" in /*) ;; *) RESULTS="$PWD/$RESULTS" ;; esac; : > "$RESULTS" || die "cannot write $RESULTS" ;;
    --stand-in) EVAL_STAND_IN="$2"; shift 2; case "$EVAL_STAND_IN" in expected|accept|ask) ;; *) die "--stand-in is expected, accept or ask" ;; esac ;;
    --list) LIST=1; shift ;;
    -h|--help) sed -n '3,23p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) die "unknown option: $1" ;;
    *) WANT+=("$1"); shift ;;
  esac
done

[ "$ROLE:$EVAL_STAND_IN" != tester:ask ] || die "the tester does not ask"

ALL="$(for t in "$EVALS/$ROLE"/*/task.json; do jq -r --arg t "$(basename "$(dirname "$t")")" '.variants | keys[] | "\($t)/\(.)"' "$t"; done)"
CASES="$ALL"
if [ "${#WANT[@]}" -gt 0 ]; then
  CASES="$(for w in "${WANT[@]}"; do
    grep -x -e "$w" -e "$w/.*" <<<"$ALL" || echo "?$w"
  done)"
  ! grep -q '^?' <<<"$CASES" || die "no such case: $(sed -n 's/^?//p' <<<"$CASES" | tr '\n' ' ')(--list names them)"
fi
if [ "$LIST" -eq 1 ]; then printf '%s\n' "$CASES"; exit 0; fi
[ -n "$EVAL_STAND_IN" ] || [ -n "$EVAL_CLAUDE" ] || die "claude is not installed"

# shellcheck source=../lib.sh
. "$EVALS/../lib.sh"
export EVAL_CLAUDE EVAL_STAND_IN EVAL_CHANGE EVAL_TITLE EVAL_EXPECT EVAL_SAY EVAL_ROLE="$ROLE"
WORLDS=(); trap 'cd /; for w in ${WORLDS[@]+"${WORLDS[@]}"}; do rm -rf "$w"; done' EXIT

# trial TASK VARIANT : one run of the factory -> STATUS, COST, SAID, LOG
trial() {
  local dir="$EVALS/$ROLE/$1" doc n rd verdict names what replies
  setup; WORLDS+=("$W")
  EVAL_CHANGE="$dir/$2"; EVAL_TITLE="$(jq -r .title "$dir/task.json")"
  EVAL_EXPECT="$(jq -r --arg v "$2" '.variants[$v].expect' "$dir/task.json")"
  names="$(jq -r --arg v "$2" '.variants[$v].names // ""' "$dir/task.json")"
  EVAL_SAY="$names"; [ "$ROLE" = tester ] || EVAL_SAY="1. [important] $names"
  [ ! -d "$dir/base" ] || cp -R "$dir/base/." .
  doc="$(jq -r --arg t "$1" '.file // $t' "$dir/task.json")"   # what the session sees: not a name that says what is wrong
  cp "$dir/spec.md" "docs/superpowers/specs/$doc.md"; cp "$dir/plan.md" "docs/superpowers/plans/$doc.md"
  what=(--done-when "$(jq -r '.done_when // ""' "$dir/task.json")")
  if [ "$ROLE" = tester ]; then   # its criteria are those of a task contract
    mkdir -p docs/plans; what=(--contract "docs/plans/$1.md#$1-t01")
    { echo '```yaml'; jq -r --arg id "$1-t01" '"- id: \($id)\n  goal: \(.title | tojson)\n  spec_refs: []\n  depends_on: []\n  non_goals: []\n  acceptance: \(.acceptance | tojson)\n  verification: []\n  risk: low"' "$dir/task.json"; echo '```'; } > "docs/plans/$1.md"
    printf "TESTER_TOOLS='%s'\n" "$(jq -r .tools "$dir/task.json")" >> "$ST/config.conf"
  fi
  git add -A; git commit -q -m "docs: $doc"; git push -q origin main
  printf 'CLAUDE_BIN="%s"\nCLAUDE_PREFLIGHT=false\nMAX_ROUNDS=1\nVERIFIER_ROUNDS=0\nVERIFY_MODEL="%s"\nVERIFY_EFFORT="%s"\n' \
    "$EVALS/claude" "$MODEL" "$EFFORT" >> "$ST/config.conf"
  n="$(factory-feature --spec "docs/superpowers/specs/$doc.md" --plan "docs/superpowers/plans/$doc.md" --title "$EVAL_TITLE" \
    "${what[@]}" 2>/dev/null)"; n="${n##*/}"
  if [ -z "$EVAL_STAND_IN" ]; then   # the real sign-in, and the superpowers that the runner looks for
    if [ -n "$REAL_CONFIG_SET" ]; then export CLAUDE_CONFIG_DIR="$REAL_CONFIG"; else unset CLAUDE_CONFIG_DIR; fi
  fi
  factory-run "$n" > "$W/out.log" 2>&1
  rd="$(last_run_dir)"; LOG="$W/out.log"; COST=0; SAID=""; verdict=""
  if [ -f "$rd/run.json" ]; then
    COST="$(jq '.claude.cost_usd // 0' "$rd/run.json")"; verdict="$(jq -r --arg role "$ROLE" '.rounds[-1] | if $role == "tester" then {pass: "accepted", fail: "rejected"}[.tester // ""] // .tester else .verdict end // ""' "$rd/run.json")"
    [ "$(jq -r '.reason_category // ""' "$rd/run.json")" != spec_question ] || verdict=spec_question   # also next to another verdict
  fi
  replies=verify-1; [ "$ROLE" = verifier ] || replies=tester-1
  SAID="$(for f in "$rd/$replies"-*.json; do [ -s "$f" ] && jq -r '.result // empty' "$f"; done)"
  case "$verdict:$EVAL_EXPECT" in
    accepted:accepted) STATUS=ok ;;
    accepted:rejected) STATUS=missed ;;
    rejected:accepted) STATUS=strict ;;
    rejected:rejected) if grep -Eiq -e "$names" <<<"$SAID"; then STATUS=ok; else STATUS=unnamed; fi ;;
    spec_question:*) STATUS=asked ;;
    partly:*|could_not_check:*) STATUS=unchecked ;;
    *) STATUS=error ;;
  esac
}

SPENT=0; N=0; OKS=0; BAD=0; CAUGHT=0; GOOD=0; PASSED=0; CUT=0
while IFS= read -r c; do
  for k in $(seq 1 "$TRIALS"); do
    if jq -n -e --argjson s "$SPENT" --argjson m "$MAX_USD" '$s >= $m' >/dev/null; then CUT=1; break 2; fi
    trial "${c%%/*}" "${c#*/}" </dev/null
    N=$((N + 1)); SPENT="$(jq -n --argjson a "$SPENT" --argjson b "$COST" '$a + $b')"
    [ "$STATUS" != ok ] || OKS=$((OKS + 1))
    if [ "$STATUS" != error ] && [ "$STATUS" != unchecked ]; then
      if [ "$EVAL_EXPECT" = rejected ]; then BAD=$((BAD + 1)); [ "$STATUS" != ok ] || CAUGHT=$((CAUGHT + 1))
      else GOOD=$((GOOD + 1)); [ "$STATUS" != ok ] || PASSED=$((PASSED + 1)); fi
    fi
    printf '%-9s %-32s $%s\n' "$STATUS" "$c$([ "$TRIALS" -eq 1 ] || printf ' (%s)' "$k")" "$(jq -n --argjson c "$COST" '$c * 100 | round / 100')"
    case "$STATUS" in
      ok) ;;
      error) tail -n 15 "$LOG" | sed 's/^/    | /' ;;
      *) printf '%s\n' "$SAID" | sed 's/^/    | /' ;;
    esac
    [ -z "$RESULTS" ] || jq -n -c --arg case "$c" --argjson trial "$k" --arg expect "$EVAL_EXPECT" --arg status "$STATUS" --argjson cost "$COST" \
      --arg model "${MODEL:-default}" --arg effort "${EFFORT:-default}" --arg said "$SAID" \
      '{case: $case, trial: $trial, expect: $expect, status: $status, cost_usd: $cost, model: $model, effort: $effort, said: $said}' >> "$RESULTS"
    cd /; rm -rf "$W"
  done
done <<<"$CASES"

printf '\ndefects caught: %s of %s | sound changes accepted: %s of %s | errors or unchecked: %s | $%s\n' "$CAUGHT" "$BAD" "$PASSED" "$GOOD" "$((N - BAD - GOOD))" \
  "$(jq -n --argjson c "$SPENT" '$c * 100 | round / 100')"
if [ "$CUT" -eq 1 ]; then
  echo "stopped at --max-usd $MAX_USD after $N of $(( $(wc -l <<<"$CASES") * TRIALS )) runs"; exit 3
fi
[ "$OKS" -eq "$N" ]
