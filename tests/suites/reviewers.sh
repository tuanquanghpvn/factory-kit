#!/usr/bin/env bash
# weight: 31
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

echo "== reviewers: settings"
setup
check "off by default" '[ "$("${B}factory-status" --paths | jq -c .reviewers)" = "[]" ]'
mkdir -p .factory; echo 'REVIEWERS="codex"' > .factory/config.conf; OUT="$("${B}factory-status" --paths 2>&1 >"$W/p.json")"
check "the repository's own settings cannot turn one on" '[ "$(jq -c .reviewers "$W/p.json")" = "[]" ] && grep -q "REVIEWERS is not a shared setting" <<<"$OUT"'
rm -r .factory
echo 'REVIEWERS="claude nope"' >> "$ST/config.conf"; run good
check "an unknown name: refused before the claim, the issue stays ready" '[ "$RC" -eq 5 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && [ "$(jq -r "[.outcome,.reason_category]|join(\" \")" "$(last_run_dir)/run.json")" = "preflight_failed reviewer_config" ] && grep -q "reviewers/nope.sh" <<<"$OUT" && [ ! -e "$FAKE_CLAUDE_DIR/implementer.count" ]'
check "--paths shows a name without a script" '[ "$("${B}factory-status" --paths | jq -c .reviewers)" = "[{\"name\":\"claude\",\"source\":\"built in\"},{\"name\":\"nope\",\"source\":null}]" ]'
mkdir -p "$ST/reviewers"; echo 'exit 0' > "$ST/reviewers/nope.sh"
check "a script in the data folder is found" '[ "$("${B}factory-status" --paths | jq -c "[.reviewers[].source]")" = "[\"built in\",\"$ST/reviewers/nope.sh\"]" ]'
echo 'REVIEWER_ROUNDS=abc' >> "$ST/config.conf"; run good
check "a setting that is not a number: the same, and run.json keeps it as written" '[ "$RC" -eq 5 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && [ "$(jq -c "[.reason_category, .config.REVIEWERS, .config.REVIEWER_ROUNDS]" "$(last_run_dir)/run.json")" = "[\"reviewer_config\",\"claude nope\",\"abc\"]" ]'

# A run that only finishes has no reviewers: the same setting does not stop it. A review round has.
setup; unfinished_run
echo 'REVIEWERS="nope"' >> "$ST/config.conf"; ready_again 1; run good
check "a run that only finishes an open pull request goes on" '[ "$RC" -eq 0 ] && grep -q "its pull request is open already" <<<"$OUT" && [ "$(labels_of 1)" = "factory:awaiting-review" ]'
next_second; add_review me comment "Explain the rounding."; next_second; request_changes; run good
check "a review round is refused before the claim, and stays requested" '[ "$RC" -eq 5 ] && [ "$(labels_of 1)" = "factory:changes-requested" ] && [ "$(jq -r .reason_category "$(last_run_dir)/run.json")" = reviewer_config ]'

echo "== reviewers: Codex"
T="$(mktemp -d)"
# codex_review [NAME=VALUE...] -> RC, OUT : reviewers/codex.sh as the runner calls it.
codex_review() {
  OUT="$(env FAKE_CLAUDE_DIR="$T" FACTORY_REVIEW_PROMPT="$T/prompt.md" FACTORY_REVIEW_SCHEMA="$T/schema.json" \
    FACTORY_REVIEW_OUT="$T/result.json" "$@" /bin/bash "$KIT_SRC/reviewers/codex.sh" 2>&1)"; RC=$?
}
printf 'Review this.\nSecond line.\n' > "$T/prompt.md"
codex_review FACTORY_REVIEW_MODEL=
check "codex: read-only, no session kept, none of the human's settings, the result by schema" '[ "$RC" -eq 0 ] && [ "$(cat "$T/codex-1.args")" = "exec -s read-only --ephemeral --ignore-user-config --color never --output-schema $T/schema.json -o $T/result.json -" ]'
check "codex: the prompt comes on standard input, the result goes to the file" 'cmp -s "$T/prompt.md" "$T/codex-1.prompt" && [ "$(jq -c . "$T/result.json")" = "{\"findings\":[]}" ]'
codex_review FACTORY_REVIEW_MODEL=gpt-x
check "codex: the model when one is set, before the prompt" 'grep -q -- " -m gpt-x -$" "$T/codex-2.args"'
codex_review FACTORY_REVIEW_EFFORT=high
check "codex: the effort when one is set" 'grep -q -- " -c model_reasoning_effort=high -$" "$T/codex-3.args"'
codex_review FAKE_CODEX=fail
check "codex: its failure is passed on" '[ "$RC" -eq 1 ] && [ "$OUT" = "usage limit reached" ]'
codex_review PATH=/usr/bin:/bin
check "codex: not installed" '[ "$RC" -eq 1 ] && [ "$OUT" = "codex is not installed" ] && [ "$(cat "$T/codex.count")" = 4 ]'
rm -r "$T"

finish
