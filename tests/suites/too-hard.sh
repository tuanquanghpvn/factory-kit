#!/usr/bin/env bash
# weight: 40
# covers: src/history/too-hard.ts src/lib/kinds.ts
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

# What was given up as too hard is kept on GitHub, to be tried again with another model.
list() { "${B}factory-status" --too-hard --json "$@" 2>/dev/null; }
hard() { jq -e --arg l factory:too-hard --argjson n "$1" 'any(.[]; .number == $n and any(.labels[]; .name == $l))' "$FAKE_GH_DIR/issues.json" >/dev/null; }
tick() { "${B}factory-watch" tick >/dev/null 2>&1; }
told() { grep -c "could be tried again" "$ST/news.jsonl" 2>/dev/null; }
give_up() { echo MAX_ROUNDS=1 >> "$ST/config.conf"; FAKE_MODEL=claude-old-1 run dirty "${1:-1}"; }

echo "== too hard: what counts"
setup; run ask
check "a question is not too hard" '[ "$RC" -eq 6 ] && ! hard 1 && [ "$(list)" = "[]" ]'
setup; give_up
check "out of rounds: handed back as before, and marked" '[ "$RC" -eq 6 ] && [ "$(why)" = rounds_exhausted ] && [ "$(labels_of 1)" = factory:needs-info ] && hard 1 && grep -q "^<!-- factory-too-hard:v1 reason=rounds_exhausted asked=default ran=claude-old-1 -->" "$FAKE_GH_DIR/comments/1.md"'
check "the news names the model that gave up" 'jq -s -e "last | .state == \"stopped\" and .what == \"too hard for claude-old-1\" and .you == \"read the comment; another model may do it\"" "$ST/news.jsonl" >/dev/null'
check "the run keeps the model that answered" 'jq -e "[.claude.calls[].model_id] | unique == [\"claude-old-1\"]" "$(last_run_dir)/run.json" >/dev/null'
check "listed, with the model and how to offer it again" '[ "$(list | jq -r ".[] | \"\(.issue) \(.kind) \(.reason) \(.model) \(.other_model)\"")" = "1 feature rounds_exhausted claude-old-1 false" ] && list | jq -r ".[0].next" | grep -q "release 1 --to ready --repo me/demo$"'

echo "== too hard: another model"
gh issue comment 1 --body "<!-- factory-too-hard:v1 reason=rounds_exhausted asked=x ran=y -->"
check "a person's comment is no hand-back" '[ "$(list | jq -r ".[0].model")" = claude-old-1 ]'
export FAKE_SCENARIO=good; "${B}factory-loop" start >/dev/null 2>&1; : > "$FAKE_GH_DIR/calls.log"; tick; tick
check "the first look only notes the model" '[ "$(jq -r .ran "$ST/model-seen.json")" = claude-old-1 ] && [ "$(told || true)" = 0 ] && ! grep -q "factory:too-hard" "$FAKE_GH_DIR/calls.log"'
: > "$FAKE_GH_DIR/calls.log"; tick; check "without a change GitHub is not asked" '! grep -q "factory:too-hard" "$FAKE_GH_DIR/calls.log"'
echo 'IMPLEMENT_MODEL="claude-old-1"' >> "$ST/config.conf"; tick
check "the same model under its own name is no other one" '[ "$(list | jq ".[0].other_model")" = false ] && [ "$(told || true)" = 0 ]'
echo 'IMPLEMENT_MODEL="claude-new-2"' >> "$ST/config.conf"; FAKE_GH_NO_COMMENTS=1 tick
check "GitHub does not say who gave up: not noted as looked at" '[ "$(told || true)" = 0 ] && [ "$(jq -r .asked "$ST/model-seen.json")" = claude-old-1 ] && ! FAKE_GH_NO_COMMENTS=1 "${B}factory-status" --too-hard >/dev/null 2>&1'
tick; tick
check "after a change it is suggested, once" '[ "$(told)" = 1 ] && grep "could be tried again" "$ST/news.jsonl" | grep -q "with claude-new-2.*#1"'
check "nothing was started or relabeled for it" '[ "$(labels_of 1)" = factory:needs-info ]'
check "the list says so" '[ "$(list | jq ".[0].other_model")" = true ] && "${B}factory-status" --too-hard 2>/dev/null | grep -q "another model writes here now"'
gh issue close 1; check "closed: still there, to be opened again first" '[ "$(list | jq -r ".[0].closed")" = true ] && list | jq -r ".[0].next" | grep -q "^gh issue reopen 1 --repo me/demo; "'

echo "== too hard: seen from another machine, and tried again"
export FAKE_GH_ROOT="$W/root"; mkdir -p "$FAKE_GH_ROOT"; ln -s "$FAKE_GH_DIR" "$FAKE_GH_ROOT/me__demo"
check "from GitHub alone; what would write there is not known" '[ "$(cd "$W" && FACTORY_HUB_DIR="$W/other-hub" list --repo me/demo | jq -r ".[] | \"\(.issue) \(.model) \(.other_model)\"")" = "1 claude-old-1 null" ]'
unset FAKE_GH_ROOT
jq 'map(if .number == 1 then .state = "OPEN" else . end)' "$FAKE_GH_DIR/issues.json" > "$W/i" && mv "$W/i" "$FAKE_GH_DIR/issues.json"
"${B}factory-release" 1 --to ready --yes >/dev/null 2>&1; check "offered again: gone from the list" '[ "$(labels_of 1)" = factory:ready-to-implement ] && [ "$(list)" = "[]" ]'
run good 1; check "it starts from the beginning, and is built" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = factory:awaiting-review ] && [ "$(list)" = "[]" ]'

echo "== too hard: GitHub refuses the label"
setup; FAKE_GH_FAIL_LABEL=factory:too-hard give_up; check "the hand-back stands without it" '[ "$RC" -eq 6 ] && [ "$(labels_of 1)" = factory:needs-info ] && ! hard 1 && grep -q "could not put factory:too-hard" <<<"$OUT"'

finish
