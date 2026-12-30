#!/usr/bin/env bash
# weight: 50
# covers: src/lib/reviewers.ts reviewers/**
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
T="$(mktemp -d "$SUITE_TMP/w.XXXXXX")"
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
codex_review FACTORY_REVIEW_NO_REPO=1
check "codex: for a folder that is no repository, when asked" '[ "$RC" -eq 0 ] && [ "$(cat "$T/codex-5.args")" = "exec -s read-only --ephemeral --ignore-user-config --color never --output-schema $T/schema.json -o $T/result.json --skip-git-repo-check -" ]'
cp "$(command -v codex)" "$T/my-codex"; codex_review PATH=/usr/bin:/bin FACTORY_CODEX_BIN="$T/my-codex"
check "codex: another program in its place" '[ "$RC" -eq 0 ] && [ "$(cat "$T/codex.count")" = 6 ]'
codex_review FACTORY_CODEX_BIN=no-such-codex
check "codex: the other program is not installed" '[ "$RC" -eq 1 ] && [ "$OUT" = "no-such-codex is not installed" ] && [ "$(cat "$T/codex.count")" = 6 ]'
rm -r "$T"

echo "== reviewers: the pull request says when one did not review"
is_open() { section "Still open" | grep -qxF -- "- $1"; }   # LINE
all_read() { ! pr_body | grep -q "reviewer read\|did not review\|last read"; }
rv; FAKE_CODEX=fail go good
check "the only one failed: no reviewer read it" 'accepted && is_open "No reviewer read this change: \`codex\`: usage limit reached." && [ "$(calls verifier)" = 1 ]'
check "what the verifier flagged is still there" 'section "What to check" | grep -q "no overflow handling"'
: > "$C/review-nocommit"; next_second; add_review me review "Why mul?"; next_second; request_changes; go good
check "a review round that changed nothing: no pass, and still nobody has read this commit" '[ "$RC" -eq 0 ] && [ "$(rjq .outcome)" = pr_updated ] && [ "$(calls codex)" = 1 ] && pr_body | grep -q "Updated after review" && is_open "No reviewer read this change: \`codex\`: usage limit reached."'
with_claude "codex claude"; FAKE_CODEX=fail go good
check "one of two failed: which one, why, and who did" 'accepted && is_open "\`codex\` did not review this change: usage limit reached. Only \`claude\` did."'
rv; f important true null "" | result 1; FAKE_CODEX=fail FAKE_CODEX_CALL=2 go good
check "it failed in the last pass only: the commit it read last" 'accepted && [ "$(calls codex)" = 2 ] && is_open "\`codex\` last read \`$(rjq ".reviewers[0].sha[:12]")\` and not what came after it: usage limit reached."'
rv; f important true null "" | result 1; go good
check "every pass reviewed: nothing is said" 'accepted && [ "$(calls codex)" = 2 ] && all_read'

finish
