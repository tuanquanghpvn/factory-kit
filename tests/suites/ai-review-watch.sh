#!/usr/bin/env bash
# weight: 80
# covers: src/watch/tick.ts src/watch/status.ts src/watch/health.ts src/desk/state.ts src/desk/text.ts src/commands/status.ts src/commands/stats.ts src/history/overview.ts src/lib/loop.ts src/lib/parked.ts
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

# The loop has room for one AI review on this machine, and the status and the desk show what waits for one.
# me/alpha and me/beta are set up in one hub (world, at: tests/lib.sh).
FAKE_GH_ROOT="$(mktemp -d "$SUITE_TMP/w.XXXXXX")"
HUB_OVERRIDE="$(mktemp -d "$SUITE_TMP/w.XXXXXX")"; export HUB_OVERRIDE
HUB="$HUB_OVERRIDE"; world alpha; world beta; unset HUB_OVERRIDE; export FAKE_GH_ROOT

most() { sed -i.bak '/^WATCH_MAX_ACTIVE=/d' "$HUB/config.conf" 2>/dev/null; echo "WATCH_MAX_ACTIVE=$1" >> "$HUB/config.conf"; }
# tick : a check of every repository, whose reviewers work until agents_go. STARTED: what it started.
tick() {
  FAKE_SCENARIO=review FAKE_SLEEP=60 FAKE_SLEEP_ROLE=reviewer "${B}factory-watch" tick >/dev/null 2>&1
  STARTED="$(jq -r '[.repos[] | .key as $k | .started[]? | "\($k) \(.)"] | join(", ")' "$HUB/watch/last-tick.json")"
}
state_of() { jq -r --arg k "me__$1" '.repos[] | select(.key == $k) | .state' "$HUB/watch/last-tick.json"; }
running_reviews() { local f n=0; for f in "$HUB"/repos/*/reviews/active/*/pid; do [ ! -e "$f" ] || n=$((n + 1)); done; echo "$n"; }
reviews_end() { agents_go; until_so '[ "$(running_reviews)" = 0 ]'; rm -f "$FAKE_CLAUDE_DIR/go"; }

echo "== WATCH_MAX_ACTIVE=1, and a batch runs"
at beta; echo WATCH=true >> "$ST/config.conf"; gh issue edit 1 --remove-label factory:ready-to-implement; add_pr 301 me false "" factory:ai-review
at alpha; echo WATCH=true >> "$ST/config.conf"; add_pr 201 me false "" factory:ai-review; add_pr 202 me false "" factory:ai-review
FAKE_SCENARIO=good FAKE_SLEEP=60 "${B}factory-batch" start 1 >/dev/null 2>&1; until_running 1 7.
most 0; tick
check "WATCH_MAX_ACTIVE=0: nothing starts, a review neither" '[ -z "$STARTED" ]'
most 1; echo MAX_COST_PER_DAY=0.01 >> "$HUB/config.conf"; mkdir -p "$HUB/repos/me__beta/runs/spent"
jq -n '{started_at: (now | todate), claude: {cost_usd: 1}}' > "$HUB/repos/me__beta/runs/spent/run.json"; tick
check "over MAX_COST_PER_DAY no review starts beside it" '[ "$(running_reviews)" = 0 ] && jq -e ".skipped | startswith(\"budget\")" "$HUB/watch/last-tick.json" >/dev/null && [ ! -e "$ST/reviews/watch-pr201.log" ]'
rm -r "$HUB/repos/me__beta/runs/spent"; sed -i.bak '/^MAX_COST_PER_DAY=/d' "$HUB/config.conf"
# The review of #201 ends before it takes its lock; that of #202 takes it only after the check.
cat > "$W/late.cjs" <<'JS'
if (process.argv.includes('--when-asked') && process.argv.includes('201')) process.exit(1);
if (process.argv.includes('--when-asked') && process.argv.includes('202')) {
  for (let i = 0; i < 600 && !require('node:fs').existsSync(process.env.LATE); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
}
JS
LATE="$W/late" NODE_OPTIONS="--require=$W/late.cjs" tick; BEFORE="$(running_reviews)"; : > "$W/late"; until_so '[ "$(running_reviews)" = 1 ]'
check "one review starts beside the batch, on the whole machine: one that ended at once leaves its place, one that is slow to start keeps it" '[ "$BEFORE" = 0 ] && [ "$STARTED" = "me__alpha code review #201, me__alpha code review #202" ] && [ "$(state_of alpha)" = "batch running" ] && [ "$(running_reviews)" = 1 ]'
tick; check "no second one while it runs, in the other repository neither" '[ -z "$STARTED" ] && [ "$(running_reviews)" = 1 ]'
agents_go; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1; reviews_end
check "both came to their end" '[ "$(labels_of 1)" = factory:human-review ] && [ -e "$FAKE_GH_DIR/prs/review-202-1.json" ]'

echo "== with free slots"
most 2; tick
check "two free slots: two reviews" '[ "$STARTED" = "me__alpha code review #201, me__beta code review #301" ]'
reviews_end

echo "== the status, the numbers and the desk show what waits for an AI review"
at alpha; gh issue edit 1 --remove-label factory:human-review --add-label factory:ai-review; echo MAX_REVIEW=1 >> "$ST/config.conf"
json() { factory-status --json 2>/dev/null; }
text() { factory-status 2>/dev/null; }
desk_text() { factory-status --all 2>/dev/null; }
NO_LOOP="waits for the AI review, no loop runs here: /factory:loop start"
D="$(json)"
check "no decision, and it fills no place of MAX_REVIEW" '[ "$(jq -c "[.ai_reviews, .decisions, .waiting, .full]" <<<"$D")" = "[[1],[],0,false]" ] && text | grep -q "^Decisions waiting for you: 0 / 1$"'
check "nobody makes the checks: the status says so, with the way on" 'text | grep -A2 "^AI review (1)$" | grep -A1 "^  #1  " | grep -qF "$NO_LOOP"'
check "...and the desk" 'jq -e --arg w "$NO_LOOP" ".held | any(.issue == 1 and .why == \$w)" <<<"$D" >/dev/null && T="$(desk_text)" && grep -qF "me/alpha  #1  $NO_LOOP" <<<"$T" && grep -q "me/alpha  loop on, .* 1 in AI review" <<<"$T"'
mkdir -p "$ST/loop-runner"; echo $$ > "$ST/loop-runner/pid"
check "a loop runs: only what waits" 'T="$(text)" && grep -q "^AI review (1)$" <<<"$T" && ! grep -q "no loop runs" <<<"$T" && json | jq -e ".ai_reviews == [1] and (.held | all(.issue != 1))" >/dev/null'
echo WATCH=false >> "$ST/config.conf"
check "it is off, though its session is still there" 'text | grep -qF "$NO_LOOP"'
check "factory stats" '[ "$(factory-stats --json 2>/dev/null | jq -c .now.ai_reviews)" = "[1]" ] && factory-stats 2>/dev/null | grep -q "AI review 1 "'
check "GitHub alone, for a repository of another machine: no word about its loop" 'cd "$W" && D="$(FACTORY_HUB_DIR="$W/no-hub" factory-status --json --repo me/alpha 2>/dev/null)"; at alpha; jq -e ".checkout == null and .ai_reviews == [1] and (.held | all(.issue != 1))" <<<"$D" >/dev/null'

echo "== an issue of the factory's own account"
printf 'FACTORY_ACCOUNT=robot\nALLOWED_AUTHORS=me\n' >> "$ST/config.conf"; N="$(as robot new_feature Robots)"; gh issue edit "$N" --remove-label factory:ready-to-implement --add-label factory:ai-review
check "nothing to approve while an AI reviews its draft" 'json | jq -e --argjson n "$N" "(.decisions | all(.issue != \$n)) and (.ai_reviews | index(\$n))" >/dev/null'

echo "== a repository that still has the old label names"
gh issue edit 1 --remove-label factory:ai-review --add-label factory:awaiting-review; gh issue edit "$N" --remove-label factory:ai-review --add-label factory:review-requested; rm -f "$ST/labels-named"
D="$(json)"; T="$(text)"
check "the desk: the draft is a decision, the other waits for the AI review" '[ "$(jq -c --argjson n "$N" "[(.decisions[] | [.kind, .issue]), .ai_reviews == [\$n], .waiting]" <<<"$D")" = "[[\"review\",1],true,1]" ]'
check "the status" 'grep -q "^Decisions waiting for you: 1 / 1" <<<"$T" && grep -A1 "^Draft PRs waiting for your review (1)$" <<<"$T" | grep -q "^  #1  " && grep -A1 "^AI review (1)$" <<<"$T" | grep -q "^  #$N  "'
check "the numbers" '[ "$(factory-stats --json 2>/dev/null | jq -c --argjson n "$N" "[.now.prs, .now.ai_reviews == [\$n]]")" = "[[1],true]" ]'
: > "$ST/labels-named"; : > "$FAKE_GH_DIR/calls.log"; json >/dev/null
check "once they have the new names, nobody asks for the old ones" 'grep -q "label factory:human-review" "$FAKE_GH_DIR/calls.log" && ! grep -q "awaiting-review\|review-requested" "$FAKE_GH_DIR/calls.log"'

finish
