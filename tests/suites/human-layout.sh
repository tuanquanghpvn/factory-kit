#!/usr/bin/env bash
# weight: 60
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

# The helpers behind the human part of issues and comments (lib/common.sh), each in a subshell.
H() { ( . "$KIT_SRC/lib/common.sh"; "$@" ); }

echo "== human layout: md_section"
check "md_section: the section body, up to the next heading" '[ "$(H md_section "root cause" <<<"$(printf "# Root cause report\n## Root cause\nA.\n## Evidence\nB.")")" = "A." ]'
check "md_section: a level-1 title is not a section" '[ "$(H md_section Scope <<<"$(printf "# Scope filter drops rows\n## Scope\nKeep X.")")" = "Keep X." ]'
check "md_section: only a comment is empty (exit 1, no output)" 'O="$(H md_section Scope <<<"$(printf "## Scope\n<!-- what must not change -->\n## Notes")")"; RC=$?; [ "$RC" -eq 1 ] && [ -z "$O" ]'
check "md_section: a heading inside a code fence is not a section" '[ "$(H md_section "Root cause" <<<"$(printf "## Evidence\n\`\`\`\n## Root cause\n\`\`\`\n## Root cause\nReal.")")" = "Real." ]'
check "md_section: a heading inside a fence does not end the section" '[ "$(H md_section "Root cause" <<<"$(printf "## Root cause\nA.\n\`\`\`\n## Evidence\n\`\`\`\nB.\n## Next\nC.")")" = "$(printf "A.\n\`\`\`\n## Evidence\n\`\`\`\nB.")" ]'
check "md_section: the name must equal the heading, not prefix it" 'O="$(H md_section Expected <<<"$(printf "## Expected behavior\nX")")"; RC=$?; [ "$RC" -eq 1 ] && [ -z "$O" ]'
check "md_section: case-insensitive, first match wins, deeper headings stay inside" '[ "$(H md_section scope <<<"$(printf "## SCOPE\nA\n### Sub\nB\n## Scope\nC")")" = "$(printf "A\n### Sub\nB")" ]'
check "md_section: CR line endings are ignored" '[ "$(H md_section Scope <<<"$(printf "## Scope\r\nKeep X.\r\n")")" = "Keep X." ]'

echo "== human layout: handback_headline"
FIXED="It stopped and needs you; the reason is below."
check "headline: a reason ending in a colon -> fixed sentence" '[ "$(H handback_headline "Not accepted after 2 round(s). The last findings were:")" = "$FIXED" ]'
check "headline: a list -> fixed sentence" '[ "$(H handback_headline "- a list")" = "$FIXED" ]'
check "headline: 301 characters -> fixed sentence" '[ "$(H handback_headline "$(printf "x%.0s" $(seq 301))")" = "$FIXED" ]'
check "headline: two lines in the first paragraph -> fixed sentence" '[ "$(H handback_headline "$(printf "Line one\nline two")")" = "$FIXED" ]'
check "headline: a short reason is used as is" '[ "$(H handback_headline "Claude usage limit reached.")" = "Claude usage limit reached." ]'
check "headline: the first paragraph only" '[ "$(H handback_headline "$(printf "Short.\n\nMore detail.")")" = "Short." ]'
check "headline: empty reason, fence, pipe, quote -> fixed sentence" '[ "$(H handback_headline "")" = "$FIXED" ] && [ "$(H handback_headline "a \`\`\` b")" = "$FIXED" ] && [ "$(H handback_headline "| a |")" = "$FIXED" ] && [ "$(H handback_headline "> q")" = "$FIXED" ] && [ "$(H handback_headline "# h")" = "$FIXED" ]'

echo "== human layout: rootcause_summary"
REPORT="$(cat <<'EOF'
## Reproduction
test/add-strings.test.js calls add('2', '3') and expects 5.
## Root cause
add() uses + on its arguments, which concatenates strings.
## Evidence
src/math.js:1 returns a + b without converting.
## Hypotheses ruled out
Not a caller bug: the report shows strings arrive from form input by design.
## Proposed fix
Convert both arguments with Number() inside add().
## Files to change
`src/math.js`
## Blast radius
Every caller of add(); all pass numbers or numeric strings.
## Open questions
none
EOF
)"
check "summary: Root cause comes before Proposed fix, with the text" 'S="$(H rootcause_summary <<<"$REPORT")"; [ "$(grep -n -e "^\*\*Root cause\*\*$" -e "^\*\*Proposed fix\*\*$" -e "^\*\*Files to change\*\*$" -e "^\*\*Open questions\*\*$" <<<"$S" | cut -d: -f2 | paste -sd "|" -)" = "**Root cause**|**Proposed fix**|**Files to change**|**Open questions**" ] && grep -q "add() uses + on its arguments" <<<"$S"'
check "summary: a label with no section is left out, exit 0" 'S="$(H rootcause_summary <<<"$(grep -v -e "^## Proposed fix" -e "^Convert both" <<<"$REPORT")")"; RC=$?; [ "$RC" -eq 0 ] && ! grep -q "Proposed fix" <<<"$S" && grep -q "^\*\*Root cause\*\*$" <<<"$S"'
check "summary: no Root cause -> exit 1, nothing printed" 'S="$(H rootcause_summary <<<"$(grep -v -e "^## Root cause" -e "^add() uses" <<<"$REPORT")")"; RC=$?; [ "$RC" -eq 1 ] && [ -z "$S" ]'

echo "== human layout: small helpers"
check "details_block: empty line after the summary and before </details>" 'D="$(H details_block "S" <<<"x")"; [ "$(sed -n 1p <<<"$D")" = "<details><summary>S</summary>" ] && [ -z "$(sed -n 2p <<<"$D")" ] && [ "$(sed -n 3p <<<"$D")" = x ] && [ -z "$(sed -n 4p <<<"$D")" ] && [ "$(sed -n 5p <<<"$D")" = "</details>" ]'
check "tests_for_people: none -> the exact line" '[ "$(H tests_for_people)" = "**Existing tests that may change:** none; every existing test stays locked." ]'
check "tests_for_people: an entry becomes a bullet" 'T="$(H tests_for_people "test/a.test.js: delete it")"; [ "$(sed -n 1p <<<"$T")" = "**Existing tests that may change:**" ] && [ -z "$(sed -n 2p <<<"$T")" ] && [ "$(sed -n 3p <<<"$T")" = "- \`test/a.test.js\`: delete it" ]'
check "strip_marker_lines: drops marker lines, keeps the rest" '[ "$(H strip_marker_lines <<<"$(printf "<!-- factory-question:begin -->\nplain\n<!-- /factory-question:end -->")")" = plain ]'
check "refuse_marker_text: dies on a marker, passes plain text" '! H refuse_marker_text overview "a <!-- factory-x -->" 2>/dev/null && ! H refuse_marker_text overview "a <!-- /factory-x -->" 2>/dev/null && H refuse_marker_text overview "plain"'

echo "== human layout: finish_issue_body hash anchoring"
FB="$(mktemp)"
printf 'text\ncontent_sha256: PENDING\n\n<!-- factory-handoff:v1 -->\nkind: feature\ncontent_sha256: PENDING\n<!-- /factory-handoff:v1 -->\n' > "$FB"
H finish_issue_body "$FB" feature >/dev/null 2>&1
check "finish_issue_body: the first PENDING above the handoff stays, the one inside is filled" '[ "$(grep -c "^content_sha256: PENDING$" "$FB")" = 1 ] && [ "$(grep -n "^content_sha256: PENDING$" "$FB" | cut -d: -f1)" = 2 ] && grep -Eq "^content_sha256: [0-9a-f]{64}$" "$FB"'

finish
