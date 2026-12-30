# shellcheck shell=bash disable=SC2034,SC2154
# What the suites ai-review-labels, ai-review-findings and ai-review-tries share: a draft of the factory on its way through the AI review.
export AI_REVIEWS=on
# lw [SETTING...] : a world where the loop is on, and the draft #100 of issue 1.
lw() { setup; C="$FAKE_CLAUDE_DIR"; printf '%s\n' WATCH=true "$@" >> "$ST/config.conf"; run good; next_second; }
cr() { OUT="$(FAKE_SCENARIO="${SCENARIO:-review}" "${B}factory-code-review" "$@" 2>&1)"; RC=$?; RV="$(ls -td "$ST"/reviews/2* | head -n 1)"; }
# replies N VERDICT [FINDING...] : what review N of this world says, each finding from found.
replies() { local n="$1" v="$2"; shift 2; jq -n -c --arg v "$v" '{verdict: $v, summary: "Adds mul.", findings: ($ARGS.positional | map(fromjson))}' --args "$@" > "$C/code-review-$n"; }
found() { jq -n -c --arg s "$1" --arg b "$2" --arg r "${3:-}" '{severity: $s, path: "src/math.js", line: 2, body: $b, repeats: (if $r == "" then null else $r end), in_task: false}'; }   # SEVERITY TEXT [REPEATS]
turns() { cat "$ST/news.jsonl" 2>/dev/null | jq -s 'map(select(.state == "turn")) | length'; }
pr_labels() { jq -r --argjson n "${1:-100}" 'map(select(.number == $n))[0].labels | map(.name) | map(select(. != "factory:verified")) | join(",")' "$FAKE_GH_DIR/prs.json"; }
posts() { local f n=0; for f in "$FAKE_GH_DIR/prs/review-${1:-100}-"*.json; do [ ! -e "$f" ] || n=$((n + 1)); done; echo "$n"; }   # how many reviews are on it
post_line() { jq -r .body "$FAKE_GH_DIR/prs/review-$1-$2.json" | sed -n "$3p"; }   # PR K LINE
post_says() { jq -r .body "$FAKE_GH_DIR/prs/review-$1-$2.json" | grep -q -- "$3"; }   # PR K TEXT
is_on() { [ "$(labels_of 1)" = "factory:$1" ] && [ "$(pr_labels)" = "factory:$1" ]; }   # STATE : the issue and its pull request
to() { gh issue edit "${3:-1}" --remove-label "factory:$1" --add-label "factory:$2" >/dev/null; }   # FROM TO [N]
# while_it_reads WHAT... : WHAT happens while the reviewer works.
while_it_reads() {
  local n; n="$(calls reviewer)"
  FAKE_SCENARIO=review FAKE_SLEEP=60 FAKE_SLEEP_ROLE=reviewer "${B}factory-code-review" 100 --post > "$W/cr.out" 2>&1 & local pid=$!
  until_so '[ "$(calls reviewer)" -gt '"$n"' ]'; "$@"; agents_go; wait "$pid"; RC=$?; OUT="$(cat "$W/cr.out")"; rm -f "$C/go"
}
# pr_label WHO : ai-review on the pull request #100, by them.
pr_label() { jq --arg a "$1" --arg t "$(date -u +%Y-%m-%dT%H:%M:%SZ)" 'map(if .number == 100 then .labels = [{name: "factory:ai-review"}] | .events = (.events // []) + [{event: "labeled", label: {name: "factory:ai-review"}, actor: {login: $a}, created_at: $t}] else . end)' "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"; }
