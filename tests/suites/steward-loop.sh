#!/usr/bin/env bash
# weight: 215
# covers: src/steward/** src/run/steward.ts src/watch/tick.ts tests/suites/lib/steward-people.sh
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/steward-people.sh
. "$(dirname "$0")/lib/steward-people.sh"

echo "== steward: a stacked pull request"
stack_setup; echo STEWARD=true >> "$ST/config.conf"; run good "$T1"; run pow "$T2"; next_second
check "two pull requests, one on the other" '[ "$(jq -c "map(.baseRefName)" "$FAKE_GH_DIR/prs.json")" = "[\"main\",\"factory/feat-$T1\"]" ]'
on_main x; steward
check "a conflict with the trunk is worked on below, and not in the one above" 'grep -q "#100: it conflicts with main" <<<"$OUT" && grep -q "#101: ready" <<<"$OUT"'
H2="$(head_of "factory/feat-$T2")"; ci "$H2" ext failure; ci "$(head_of "factory/feat-$T1")" ext failure; steward 101
check "a check that fails in the one below is not of the one above" 'grep -q "#101: only checks fail that fail on the base branch too" <<<"$OUT"'

echo "== steward: the loop"
sw WATCH=true; ci "$H" ext failure; export FAKE_SCENARIO=good; "${B}factory-watch" tick > "$W/tick.log" 2>&1
for _ in $(seq 1 150); do [ "$(rj .outcome)" = pr_updated ] && break; sleep 0.4; done
check "a check of the loop finds it, and a batch repairs it" '[ "$(rj .outcome)" = pr_updated ] && [ "$(head_of factory/feat-1)" != "$H" ] && grep -q "round 1 of 3 is queued" "$ST/steward.log"'
"${B}factory-batch" stop --now >/dev/null 2>&1

sw WATCH=true; on_main x; steward; FAKE_SLEEP=60 "${B}factory-batch" start 1 >/dev/null 2>&1; until_running 1 7; A="$ST/active/1.json"; R="$(jq -r .run_dir "$A")"
check "a round records its claim as any run" 'jq -e ".claim > 0 and .group > 1 and .who != \"\"" "$A" >/dev/null'
for p in "$(cat "$ST/batch/worker.lock/pid")" "$(jq .pid "$A")" $(cat "$FAKE_CLAUDE_DIR"/*.pid 2>/dev/null); do g="$(ps -o pgid= -p "$p" | tr -d ' ')"; [ -z "$g" ] || echo "$g"; done | sort -u > "$W/groups"
while read -r g; do kill -9 -- "-$g"; done < "$W/groups"
for _ in $(seq 1 50); do kill -0 -- "-$(jq .group "$A")" 2>/dev/null || break; sleep 0.2; done
git worktree add -q --detach "$WTD/feat-1-side" HEAD   # as one that is killed in step 8a or 8b leaves
"${B}factory-watch" tick >/dev/null 2>&1
check "a killed round is handed back with one label, and the pull request as it was" '[ "$(labels_of 1)" = factory:needs-info ] && [ "$(head_of factory/feat-1)" = "$H" ] && [ "$(git rev-parse factory/feat-1)" = "$H" ] && [ ! -e "$WTD/feat-1" ] && [ -s "$R/work.patch" ] && grep -q "round of the steward" "$FAKE_GH_DIR/comments/1.md"'
check "its side worktree is dropped" '[ ! -e "$WTD/feat-1-side" ] && ! git worktree list | grep -q -- "-side"'
gh issue edit 1 --remove-label factory:needs-info --add-label "$AR" >/dev/null; steward 1; run good
check "and it can be tried again" '[ "$RC" -eq 0 ] && [ "$(rj .outcome)" = pr_updated ] && grep -q "round=2 " <<<"$(pr_says)"'

echo "== steward: it is set to merge by itself, and the last round"
sw; ci "$H" ext failure; steward; during auto_merge
check "it is set to merge by itself meanwhile: nothing is pushed" 'called_off && [ "$(head_of factory/feat-1)" = "$H" ]'
auto_ask() { auto_merge; add_review me review "Rename it."; }
sw; ci "$H" ext failure; steward; during auto_ask
check "also when somebody requested changes" 'called_off && [ "$(head_of factory/feat-1)" = "$H" ]'
sw STEWARD_ROUNDS=1; ci "$H" ext failure; steward; run usage-limit; run usage-limit
check "a second usage limit on the same commit counts" '[ "$RC" -eq 7 ] && grep -q "factory:steward" <<<"$(labels_of 1)" && [ "$(jq .rounds "$ST/steward/100.json")" = 1 ]'
rm -f "$FAKE_CLAUDE_DIR"/*.count; run good; steward
check "so that it ends at the limit, and the human hears it" '[ ! -e "$FAKE_CLAUDE_DIR/implementer.count" ] && [ "$(labels_of 1)" = "$AR" ] && pr_says | grep -q "This pull request needs you"'

finish
