#!/usr/bin/env bash
# weight: 50
# covers: src/lib/new-issue.ts src/lib/bug-issue.ts src/lib/text.ts src/run/handback.ts prompts/partials/question-layout.md templates/**
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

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
check "root cause: the marker, who wrote it, then the decision header" '[ "$RC" -eq 0 ] && grep -q "factory-rootcause:v1" <<<"$(sed -n 1p "$RCC")" && [ "$(sed -n 2p "$RCC")" = "🤖 **AI question**" ] && [ "$(sed -n 4p "$RCC")" = "**Factory investigated this bug. Your decision is needed.**" ]'
check "root cause: the root cause and the decision come before <details>" 'B4 "**Root cause**" && B4 "add() uses + on its arguments" && B4 "**Your decision**" && B4 "- Approve:" && B4 "- Steer:" && B4 "- Stop:"'
check "root cause: <details> holds the repro line, the regression tests, the full report" 'FD="$(first_details)"; [ "$(sed -n 1p <<<"$FD")" = "<details><summary>Full investigation: reproduction, regression tests, evidence, ruled-out hypotheses, blast radius</summary>" ] && grep -q "REPRODUCE: status=FAILS_ON_UNFIXED_CODE" <<<"$FD" && grep -qF "Regression tests (committed on" <<<"$FD" && grep -q "^## Blast radius" <<<"$FD"'
check "root cause: empty lines after </summary> and before </details>" 'FD="$(first_details)"; [ -z "$(sed -n 2p <<<"$FD")" ] && [ "$(tail -n 1 <<<"$FD")" = "</details>" ] && [ -z "$(tail -n 2 <<<"$FD" | head -n 1)" ]'
setup; echo BUG_FIX_REVIEW=auto >> "$ST/config.conf"; make_bug; run bug-good 2
RCC="$FAKE_GH_DIR/comments/2.md"
check "root cause, BUG_FIX_REVIEW=auto: the auto header, no decision block" '[ "$(sed -n 2p "$RCC")" = "🤖 **AI note**" ] && [ "$(sed -n 4p "$RCC")" = "**Factory investigated this bug. The fix starts now (BUG_FIX_REVIEW=auto).**" ] && ! grep -qF "**Your decision**" "$RCC"'
setup; make_bug; run bug-titled 2
RCC="$FAKE_GH_DIR/comments/2.md"
check "root cause: a report with a title gives only the root cause under its label" '[ "$RC" -eq 0 ] && [ "$(sed -n "/^\*\*Root cause\*\*$/,/^\*\*Proposed fix\*\*$/p" "$RCC" | sed "1d;\$d")" = "add() uses + on its arguments, which concatenates strings." ]'

echo "== human layout: hand-back comment"
FIXED="It stopped and needs you; the reason is below."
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
check "hand-back, saved: What it needs from you, then How to answer with both ways on" '[ "$RC" -eq 6 ] && [ -n "$(PL "**What it needs from you:**")" ] && [ "$(PL "**What it needs from you:**")" -lt "$(PL "### How to answer")" ] && grep -q "^3\. Run .*continues from where it stopped\.$" <<<"$P" && grep "^Or in one step" <<<"$P" | grep -qF "factory batch answer 1"'
check "hand-back, saved: To start over, Branch and Logs are in Where the work is" 'WD="$(details_of "Where the work is" <<<"$P")"; grep -qF "To start over instead: \`factory release 1 --to ready\`" <<<"$WD" && [ "$(grep -c "To start over instead" <<<"$P")" = 1 ] && grep -q "^- Branch \`factory/feat-1\`" <<<"$WD" && grep -q "^- Logs: " <<<"$WD"'
check "hand-back, saved: the question once, the run id in the body" '[ "$(grep -c "Round half up" <<<"$P")" = 1 ] && grep -qF "$(basename "$(last_run_dir)")" <<<"$P"'
setup; make_bug; run bug-blocked 2; P="$(park_comment 2)"; PARKS="$PARKS$P"$'\n'
check "hand-back, saved investigation: how to answer, then the report after Where the work is" '[ -n "$(PL "### How to answer")" ] && grep -q "^3\. Run .*resumes from its branch with your answers\.$" <<<"$P" && [ -n "$(PL "<summary>Investigation report</summary>")" ] && [ "$(PL "<summary>Where the work is</summary>")" -lt "$(PL "<summary>Investigation report</summary>")" ]'
setup; run ask-broken; P="$(park_comment 1)"; PARKS="$PARKS$P"$'\n'
check "hand-back, not saved, asked: What it asked with the question once, To retry, no region" '[ -n "$(PL "**What it asked:**")" ] && [ "$(PL "**What it asked:**")" -lt "$(PL "Round half up")" ] && [ "$(grep -c "Round half up" <<<"$P")" = 1 ] && grep -qF "**To retry:** Retry after fixing the cause:" <<<"$P" && ! grep -q "factory-question" <<<"$P" && ! grep -qF "To start over instead" <<<"$P"'
setup; run good; next_second; add_review me comment "Rename add."; request_changes; run ask-review; P="$(park_comment 1)"; PARKS="$PARKS$P"$'\n'
check "hand-back, review round: the header alone, the reason open, To retry" '[ "$(sed -n 2p <<<"$P")" = "🤖 **AI question**" ] && [ "$(sed -n 4p <<<"$P")" = "**Factory handed this issue back to you.**" ] && ! grep -qF "<summary>Why it stopped</summary>" <<<"$P" && [ "$(grep -c "Round half up" <<<"$P")" = 1 ] && grep -qF "**To retry:** Retry after fixing the cause" <<<"$P"'
setup; run protected; P="$(park_comment 1)"; PARKS="$PARKS$P"$'\n'
check "hand-back, a lead-in ending in a colon: the fixed headline, the reason in Why it stopped" '[ "$(sed -n 4p <<<"$P")" = "**Factory handed this issue back to you.** It stopped and needs you; the reason is below." ] && details_of "Why it stopped" <<<"$P" | grep -q "Deterministic checks found a problem" && sed -n "/factory-question:begin/,/factory-question:end/p" <<<"$P" | grep -q "An answer cannot allow this"'
setup; run blocked; P="$(park_comment 1)"; PARKS="$PARKS$P"$'\n'
check "hand-back, a short first paragraph is the headline; the rest in Why it stopped" '[ "$(sed -n 4p <<<"$P")" = "**Factory handed this issue back to you.** The implementer stopped: \`rounding mode undecided\`" ] && details_of "Why it stopped" <<<"$P" | grep -q "Its summary:"'
setup; make_bug; run bug-good 2; approve 2; run usage-limit 2; P="$(park_comment 2)"; PARKS="$PARKS$P"$'\n'
check "hand-back, usage limit: the whole one-line reason is the headline, no Why it stopped" '[ "$RC" -eq 7 ] && [ "$(sed -n 4p <<<"$P")" != "**Factory handed this issue back to you.** It stopped and needs you; the reason is below." ] && L2="$(sed -n 4p <<<"$P")"; H2="**Factory handed this issue back to you.** "; [ "${L2#"$H2"}" != "$L2" ] && [ "${L2#"$H2"}" = "Claude Code reached its usage limit (resets around ${L2#*resets around }" ] && [ "${L2#"$H2"}" != "$FIXED" ] && [ -z "$(sed -n 5p <<<"$P")" ] && [ "$(sed -n 6p <<<"$P")" = "**What it needs from you:**" ] && ! grep -qF "<summary>Why it stopped</summary>" <<<"$P"'
check "hand-back: empty lines after every </summary> and before every </details>" '[ "$(grep -c "</summary>" <<<"$PARKS")" -ge 10 ] && blank_around_details <<<"$PARKS"'

finish
