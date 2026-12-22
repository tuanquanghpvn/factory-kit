#!/usr/bin/env bash
# weight: 89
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

check "md_section: a heading inside a ~~~ fence is not a section" '[ "$(H md_section "Root cause" <<<"$(printf "## Evidence\n~~~\n## Root cause\n~~~\n## Root cause\nReal.")")" = "Real." ]'
check "md_section: a 4-backtick fence holding a 3-backtick line stays open" '[ "$(H md_section "Root cause" <<<"$(printf "## Evidence\n\`\`\`\`\n\`\`\`\n## Root cause\n\`\`\`\`\n## Root cause\nReal.")")" = "Real." ]'

echo "== human layout: handback_headline"
FIXED="It stopped and needs you; the reason is below."
check "headline: a reason ending in a colon -> fixed sentence" '[ "$(H handback_headline "Not accepted after 2 round(s). The last findings were:")" = "$FIXED" ]'
check "headline: a list -> fixed sentence" '[ "$(H handback_headline "- a list")" = "$FIXED" ]'
check "headline: 301 characters -> fixed sentence" '[ "$(H handback_headline "$(printf "x%.0s" $(seq 301))")" = "$FIXED" ]'
check "headline: two lines in the first paragraph -> fixed sentence" '[ "$(H handback_headline "$(printf "Line one\nline two")")" = "$FIXED" ]'
check "headline: a colon followed by a space -> fixed sentence" '[ "$(H handback_headline "foo: ")" = "$FIXED" ]'
check "headline: a leading-space list item -> fixed sentence" '[ "$(H handback_headline "  - item")" = "$FIXED" ]'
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

echo "== human layout: feature issue"
setup
mkdir -p docs/plans
cat > docs/plans/mul.md <<'PLAN'
# Plan: multiply

## Task Contracts

```yaml
- id: mul-t01
  goal: "mul"
  spec_refs: ["docs/superpowers/specs/2026-12-12-mul-design.md"]
  depends_on: []
  non_goals: ["Division"]
  acceptance:
    - "a | b passes"
    - "x"
  verification: []
  risk: medium
```
PLAN
SPEC=docs/superpowers/specs/2026-12-12-mul-design.md; PLAN=docs/superpowers/plans/2026-12-12-mul.md
OV=$'Line one with `code` | pipe.\nLine two.'
FF() { factory-feature --spec "$SPEC" --plan "$PLAN" --title "Add mul" "$@" --dry-run 2>/dev/null; }
BO="$(FF --overview "$OV" --contract docs/plans/mul.md#mul-t01)"
BN="$(FF --contract docs/plans/mul.md#mul-t01)"
check "overview: both lines verbatim under ## Overview" '[ "$(grep -A3 "^## Overview$" <<<"$BO" | sed -n 3,4p)" = "$OV" ]'
check "at a glance: acceptance bullet with a pipe as written, Not in scope" 'grep -q "^## At a glance$" <<<"$BO" && grep -qxF -- "- a | b passes" <<<"$BO" && [ "$(grep -A1 -F "**Not in scope**" <<<"$BO" | tail -n 1)" = "- Division" ]'
check "at a glance: info line, new test, tests line" 'grep -qF "**Risk:** medium · **Depends on:** none · **Gate:** full · **Execution:** subagent-driven · **Base:** main" <<<"$BO" && grep -qxF "**New test required:** yes" <<<"$BO" && grep -qxF "**Existing tests that may change:** none; every existing test stays locked." <<<"$BO"'
check "order: Overview, At a glance, What happens next, For the factory, handoff; no Summary" 'L() { grep -n -m1 -F -x -- "$1" <<<"$BO" | cut -d: -f1; }; [ "$(L "## Overview")" -lt "$(L "## At a glance")" ] && [ "$(L "## At a glance")" -lt "$(L "## What happens next")" ] && [ "$(L "## What happens next")" -lt "$(L "## For the factory")" ] && [ "$(L "## For the factory")" -lt "$(L "<!-- factory-handoff:v1 -->")" ] && ! grep -q "^## Summary" <<<"$BO"'
check "the overview is outside the hash" '[ "$(grep "^content_sha256:" <<<"$BO")" = "$(grep "^content_sha256:" <<<"$BN")" ]'
BD="$(FF --done-when "y" --contract docs/plans/mul.md#mul-t01)"
check "--done-when with a contract: Done when, then the contract items" '[ "$(grep -A1 -Fx "**Done when**" <<<"$BD" | tail -n 1)" = "- y" ] && grep -qFx "**Acceptance (task contract)**" <<<"$BD" && grep -qxF -- "- a | b passes" <<<"$BD" && grep -qxF -- "- x" <<<"$BD"'
BX="$(FF --done-when "y")"
check "no contract: no Not in scope, Risk or Depends on" '! grep -qF "**Not in scope**" <<<"$BX" && ! grep -qF "**Risk:**" <<<"$BX" && ! grep -qF "**Depends on:**" <<<"$BX" && grep -qF "**Gate:** full" <<<"$BX"'
check "--no-test is said in plain words" 'grep -qxF "**New test required:** no (no behavior change)" <<<"$(FF --done-when y --no-test)"'
check "without --overview: no Overview section, no placeholder left" '! grep -q "^## Overview" <<<"$BX" && ! grep -qF "{{" <<<"$BX"'
check "an overview with a factory marker is refused" '! factory-feature --spec "$SPEC" --plan "$PLAN" --title x --done-when y --overview "x <!-- factory-spec:begin -->" --dry-run >/dev/null 2>&1'
mkdir -p $ST/templates
cat > $ST/templates/issue-feature.md <<'OLD'
{{HANDOFF}}

| **Done when** | {{DONE_WHEN}} |
| {{EXECUTION}} | {{REQUIRES_TEST}} |

{{SPEC}}

{{PLAN}}
OLD
BOLD="$(FF --done-when "old layout works" --overview "o")"
check "an old-style template override still works" '! grep -qF "{{" <<<"$BOLD" && grep -qF "old layout works" <<<"$BOLD"'
rm -f $ST/templates/issue-feature.md
check "every </summary> is followed by an empty line" 'awk "/<\/summary>/ { want = 1; next } want { if (\$0 != \"\") bad = 1; want = 0 } END { exit bad }" <<<"$BO"'
HN="$(factory-feature --spec "$SPEC" --plan "$PLAN" --title "Add mul" --done-when "ok" --overview "$OV" 2>/dev/null)"; HN="${HN##*/}"
jq --argjson n "$HN" 'map(if .number == $n then .body |= sub("Line one"; "Edited one") else . end)' "$FAKE_GH_DIR/issues.json" > "$W/i.json" && mv "$W/i.json" "$FAKE_GH_DIR/issues.json"
run good "$HN"
check "editing the overview in the issue changes nothing for the runner" '[ "$RC" -eq 0 ]'

echo "== human layout: bug issue"
setup
awk '/^## Expected behavior/ { print; print "Returns 5."; next } /^## Actual behavior/ { print; print "Returns 23."; next }
     /^## Steps to reproduce/ { print; print "add(\"2\", \"3\")"; next } /^## Scope/ { print; print "Keep add(1, 2)."; next } { print }' "$KIT_SRC/templates/bug-report.md" > $ST/docs/bugs/h.md
FB() { factory-bug --report "${REPORT_FILE:-$ST/docs/bugs/h.md}" --title "add concatenates" "$@" --dry-run 2>/dev/null; }
BB="$(FB --overview "Bug in add." --origin 7 --done-when "d")"
L() { grep -n -m1 -F -x -- "$1" <<<"$BB" | cut -d: -f1; }
check "bug: Overview and Done when" 'grep -qx "## Overview" <<<"$BB" && grep -qxF "**Done when:** d" <<<"$BB"'
check "bug: Expected label then the text, Actual, Must not change" '[ "$(grep -A1 -Fx "**Expected (confirmed by you, binding; the factory reads the copy in the bug report below)**" <<<"$BB" | tail -n 1)" = "Returns 5." ] && [ "$(grep -A1 -Fx "**Actual**" <<<"$BB" | tail -n 1)" = "Returns 23." ] && [ "$(grep -A1 -Fx "**Must not change**" <<<"$BB" | tail -n 1)" = "Keep add(1, 2)." ]'
check "bug: info line with Reported in, Gate, Base; tests line" 'grep -qxF "**Reported in:** #7 · **Gate:** full · **Base:** main" <<<"$BB" && grep -qxF "**Existing tests that may change:** none; every existing test stays locked." <<<"$BB"'
check "bug: At a glance, then For the factory, then the bug marker" '[ "$(L "## At a glance")" -lt "$(L "## For the factory")" ] && [ "$(L "## For the factory")" -lt "$(L "<!-- factory-bug:begin -->")" ] && ! grep -q "^## Summary" <<<"$BB"'
sed 's/^## Scope$/## Scope/; /^Keep add(1, 2).$/d' $ST/docs/bugs/h.md > $ST/docs/bugs/noscope.md
check "bug: Scope with only the guidance comment -> no Must not change" '! grep -qF "**Must not change**" <<<"$(REPORT_FILE=$ST/docs/bugs/noscope.md FB --done-when d)"'
BN2="$(FB --done-when d)"
check "bug: no --origin -> no Reported in; no --overview -> no Overview, no placeholder" '! grep -qF "Reported in" <<<"$BN2" && ! grep -q "^## Overview" <<<"$BN2" && ! grep -qF "{{" <<<"$BN2"'
sed 's/$/\r/' $ST/docs/bugs/h.md > $ST/docs/bugs/crlf.md
BC="$(REPORT_FILE=$ST/docs/bugs/crlf.md FB --done-when d --overview o)"
CR=$'\r'
check "bug: a CRLF report gives an At a glance with no CR" '[ "$(grep -c "^Returns 5.$" <<<"$BC")" -ge 2 ] && ! sed -n "/^## At a glance/,/^## For the factory/p" <<<"$BC" | grep -q "$CR"'
mkdir -p $ST/templates
printf '%s\n' '{{HANDOFF}}' '| **Done when** | {{DONE_WHEN}} |' '| {{ORIGIN}} |' '{{BUG_REPORT}}' '{{TESTS}}' > $ST/templates/issue-bug.md
BBO="$(FB --done-when "old bug layout" --origin 7 --overview o)"
check "bug: an old-style template override still works" '! grep -qF "{{" <<<"$BBO" && grep -qF "old bug layout" <<<"$BBO"'
rm -f $ST/templates/issue-bug.md
check "bug: every </summary> is followed by an empty line" 'awk "/<\/summary>/ { want = 1; next } want { if (\$0 != \"\") bad = 1; want = 0 } END { exit bad }" <<<"$BB"'
check "bug: an overview with a factory marker is refused" '! factory-bug --report $ST/docs/bugs/h.md --title t --done-when d --overview "x <!-- factory-bug:begin -->" --dry-run >/dev/null 2>&1'


echo "== human layout: root cause comment"
setup; make_bug; run bug-good 2
RCC="$FAKE_GH_DIR/comments/2.md"
DL="$(grep -n -m1 "^<details>" "$RCC" | cut -d: -f1)"
# B4 TEXT : the first line holding TEXT comes before the first <details>.
B4() { local l; l="$(grep -n -m1 -F -- "$1" "$RCC" | cut -d: -f1)"; [ -n "$l" ] && [ -n "$DL" ] && [ "$l" -lt "$DL" ]; }
# first_details : the first <details> block of the comment.
first_details() { awk '/^<details>/ { f = 1 } f { print } f && /^<\/details>/ { exit }' "$RCC"; }
check "root cause: the marker, then the decision header" '[ "$RC" -eq 0 ] && grep -q "factory-rootcause:v1" <<<"$(sed -n 1p "$RCC")" && [ "$(sed -n 2p "$RCC")" = "**Factory investigated this bug. Your decision is needed.**" ]'
check "root cause: the root cause and the decision come before <details>" 'B4 "**Root cause**" && B4 "add() uses + on its arguments" && B4 "**Your decision**" && B4 "- Approve:" && B4 "- Steer:" && B4 "- Stop:"'
check "root cause: <details> holds the repro line, the regression tests, the full report" 'FD="$(first_details)"; [ "$(sed -n 1p <<<"$FD")" = "<details><summary>Full investigation: reproduction, regression tests, evidence, ruled-out hypotheses, blast radius</summary>" ] && grep -q "REPRODUCE: status=FAILS_ON_UNFIXED_CODE" <<<"$FD" && grep -qF "Regression tests (committed on" <<<"$FD" && grep -q "^## Blast radius" <<<"$FD"'
check "root cause: empty lines after </summary> and before </details>" 'FD="$(first_details)"; [ -z "$(sed -n 2p <<<"$FD")" ] && [ "$(tail -n 1 <<<"$FD")" = "</details>" ] && [ -z "$(tail -n 2 <<<"$FD" | head -n 1)" ]'
setup; echo BUG_FIX_REVIEW=auto >> "$ST/config.conf"; make_bug; run bug-good 2
RCC="$FAKE_GH_DIR/comments/2.md"
check "root cause, BUG_FIX_REVIEW=auto: the auto header, no decision block" '[ "$(sed -n 2p "$RCC")" = "**Factory investigated this bug. The fix starts now (BUG_FIX_REVIEW=auto).**" ] && ! grep -qF "**Your decision**" "$RCC"'
setup; make_bug; run bug-titled 2
RCC="$FAKE_GH_DIR/comments/2.md"
check "root cause: a report with a title gives only the root cause under its label" '[ "$RC" -eq 0 ] && [ "$(sed -n "/^\*\*Root cause\*\*$/,/^\*\*Proposed fix\*\*$/p" "$RCC" | sed "1d;\$d")" = "add() uses + on its arguments, which concatenates strings." ]'

echo "== human layout: hand-back comment"
# park_comment N : the last hand-back comment on issue N, from its marker to its end.
park_comment() { awk '/^<!-- factory-park:v1 -->$/ { b = ""; f = 1 } f { b = b $0 "\n" } END { printf "%s", b }' "$FAKE_GH_DIR/comments/$1.md" | sed '$d'; }
# details_of SUMMARY < comment : the inside of the <details> block with that summary.
details_of() { awk -v s="<details><summary>$1</summary>" '$0 == s { f = 1; next } f && /^<\/details>$/ { exit } f { print }'; }
# PL TEXT : the line number of the first line of P holding TEXT.
PL() { grep -n -m1 -F -- "$1" <<<"$P" | cut -d: -f1; }
# blank_around_details < comment : an empty line after every </summary> and before every </details>.
blank_around_details() { awk '/<\/summary>/ { want = 1; next } want { if ($0 != "") bad = 1; want = 0 } /^<\/details>$/ && prev != "" { bad = 1 } { prev = $0 } END { exit bad }'; }
PARKS=""
setup; run ask; P="$(park_comment 1)"; PARKS="$PARKS$P"$'\n'
check "hand-back, saved: What it needs from you, then How to answer with both ways on" '[ "$RC" -eq 6 ] && [ -n "$(PL "**What it needs from you:**")" ] && [ "$(PL "**What it needs from you:**")" -lt "$(PL "**How to answer:**")" ] && grep -F "**How to answer:**" <<<"$P" | grep -q "continues from where it stopped" && grep -F "**How to answer:**" <<<"$P" | grep -qF "factory batch answer 1"'
check "hand-back, saved: To start over, Branch and Logs are in Where the work is" 'WD="$(details_of "Where the work is" <<<"$P")"; grep -qF "To start over instead: \`factory release 1 --to ready\`" <<<"$WD" && [ "$(grep -c "To start over instead" <<<"$P")" = 1 ] && grep -q "^- Branch \`factory/feat-1\`" <<<"$WD" && grep -q "^- Logs: " <<<"$WD"'
check "hand-back, saved: the question once, the run id in the body" '[ "$(grep -c "Round half up" <<<"$P")" = 1 ] && grep -qF "$(basename "$(last_run_dir)")" <<<"$P"'
setup; make_bug; run bug-blocked 2; P="$(park_comment 2)"; PARKS="$PARKS$P"$'\n'
check "hand-back, saved investigation: how to answer, then the report after Where the work is" 'grep -F "**How to answer:**" <<<"$P" | grep -q "resumes from its branch with your answers" && [ -n "$(PL "<summary>Investigation report</summary>")" ] && [ "$(PL "<summary>Where the work is</summary>")" -lt "$(PL "<summary>Investigation report</summary>")" ]'
setup; run ask-broken; P="$(park_comment 1)"; PARKS="$PARKS$P"$'\n'
check "hand-back, not saved, asked: What it asked with the question once, To retry, no region" '[ -n "$(PL "**What it asked:**")" ] && [ "$(PL "**What it asked:**")" -lt "$(PL "Round half up")" ] && [ "$(grep -c "Round half up" <<<"$P")" = 1 ] && grep -qF "**To retry:** Retry after fixing the cause:" <<<"$P" && ! grep -q "factory-question" <<<"$P" && ! grep -qF "To start over instead" <<<"$P"'
setup; run good; next_second; add_review me comment "Rename add."; request_changes; run ask-review; P="$(park_comment 1)"; PARKS="$PARKS$P"$'\n'
check "hand-back, review round: the header alone, the reason open, To retry" '[ "$(sed -n 2p <<<"$P")" = "**Factory handed this issue back to you.**" ] && ! grep -qF "<summary>Why it stopped</summary>" <<<"$P" && [ "$(grep -c "Round half up" <<<"$P")" = 1 ] && grep -qF "**To retry:** Retry after fixing the cause" <<<"$P"'
setup; run protected; P="$(park_comment 1)"; PARKS="$PARKS$P"$'\n'
check "hand-back, a lead-in ending in a colon: the fixed headline, the reason in Why it stopped" '[ "$(sed -n 2p <<<"$P")" = "**Factory handed this issue back to you.** It stopped and needs you; the reason is below." ] && details_of "Why it stopped" <<<"$P" | grep -q "Deterministic checks found a problem" && sed -n "/factory-question:begin/,/factory-question:end/p" <<<"$P" | grep -q "An answer cannot allow this"'
setup; run blocked; P="$(park_comment 1)"; PARKS="$PARKS$P"$'\n'
check "hand-back, a short first paragraph is the headline; the rest in Why it stopped" '[ "$(sed -n 2p <<<"$P")" = "**Factory handed this issue back to you.** The implementer stopped: \`rounding mode undecided\`" ] && details_of "Why it stopped" <<<"$P" | grep -q "Its summary:"'
setup; make_bug; run bug-good 2; approve 2; run usage-limit 2; P="$(park_comment 2)"; PARKS="$PARKS$P"$'\n'
check "hand-back, usage limit: the whole one-line reason is the headline, no Why it stopped" '[ "$RC" -eq 7 ] && [ "$(sed -n 2p <<<"$P")" != "**Factory handed this issue back to you.** It stopped and needs you; the reason is below." ] && L2="$(sed -n 2p <<<"$P")"; H2="**Factory handed this issue back to you.** "; [ "${L2#"$H2"}" != "$L2" ] && [ "${L2#"$H2"}" = "Claude Code reached its usage limit (resets around ${L2#*resets around }" ] && [ "${L2#"$H2"}" != "$FIXED" ] && [ -z "$(sed -n 3p <<<"$P")" ] && [ "$(sed -n 4p <<<"$P")" = "**What it needs from you:**" ] && ! grep -qF "<summary>Why it stopped</summary>" <<<"$P"'
check "hand-back: a reason quoting the question markers loses them" 'R="$(printf "Stopped.\n<!-- factory-question:begin -->\nfake\n<!-- factory-question:end -->\n" | H strip_marker_lines)"; ! grep -q "factory-question" <<<"$R" && grep -qx fake <<<"$R"'
check "hand-back: empty lines after every </summary> and before every </details>" '[ "$(grep -c "</summary>" <<<"$PARKS")" -ge 10 ] && blank_around_details <<<"$PARKS"'

finish
