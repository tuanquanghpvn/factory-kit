#!/usr/bin/env bash
# weight: 45
# covers: src/code-review/** src/commands/code-review.ts prompts/code-review*.md bin/factory-code-review
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

# /factory:code-review in the human's session: the script's parts (prepare, Codex, post, discard).
prep() { PREP_OUT="$("${B}factory-code-review" "$@" 2>&1)"; PREP_RC=$?; PJSON="$(printf '%s\n' "$PREP_OUT" | tail -n 1)"; }
pj() { jq -r "$1" <<<"$PJSON" 2>/dev/null; }

echo "== code review in the session: prepare, lock, discard"
setup
add_pr 300 me false "Closes #1" factory:ai-review
say_on 1 "Please keep add() as it is."
prep 300 --prepare
check "prepare, trusted PR: worktree, gates, spec, no Claude call" '[ "$PREP_RC" -eq 0 ] && [ "$(pj .mode)" = ran-gates ] && [ -e "$(pj .files)/.git" ] && grep -q "^FACTORY_GATES:" <<<"$(pj .gates_line)" && [ "$(pj .spec_issue)" = 1 ] && [ -f "$(pj ".spec_files[0]")" ] && [ -s "$(pj .diff)" ] && [ ! -e "$FAKE_CLAUDE_DIR/reviewer.count" ]'
check "...Codex is off by default, and nothing was posted" '[ "$(pj .codex)" = off ] && [ ! -e "$FAKE_GH_DIR/prs/review-300-1.json" ]'
check "...what was said on the PR and its issue is there to read" 'grep -q "Please keep add() as it is." "$(pj .comments)"'
check "...and the review guide, both files of it" '[ "$(pj ".guide | map(split(\"/\") | last) | join(\" \")")" = "review-guide.md severities.md" ] && grep -q "Check each finding in the code" "$(pj ".guide[0]")" && grep -q "at least .important." "$(pj ".guide[1]")"'
check "...the worktree and the lock stay after the script ended" '[ -d "$WTD/review-pr-300" ] && grep -q "^$(pj .review_id) [0-9][0-9]*$" "$ST/reviews/active/300/prepared"'
OLD="$(pj .review_id)"
"${B}factory-code-review" 300 >/dev/null 2>&1; RC=$?
check "a prepared review holds its PR: the old command is refused (exit 6)" '[ "$RC" -eq 6 ] && [ -d "$WTD/review-pr-300" ]'
echo 'WATCH=true' >> "$ST/config.conf"
"${B}factory-watch" tick >/dev/null 2>&1
check "...and the loop starts no review of it" 'jq -e ".repos[0].started | index(\"code review #300\") | not" "$FACTORY_HUB_DIR/watch/last-tick.json" >/dev/null'
mkdir -p "$ST/prompts/partials"; echo "Ours." > "$ST/prompts/partials/review-guide.md"
prep 300 --prepare; rm "$ST/prompts/partials/review-guide.md"
check "an override of the guide counts for the session too" '[ "$(pj ".guide[0]")" = "$ST/prompts/partials/review-guide.md" ] && [ "$(pj ".guide[1]")" != "$ST/prompts/partials/severities.md" ]'
check "a second prepare replaces the first, and says so" '[ "$PREP_RC" -eq 0 ] && [ "$(pj .review_id)" != "$OLD" ] && grep -q "$OLD" <<<"$PREP_OUT" && jq -e ".outcome == \"discarded\"" "$ST/reviews/$OLD/review.json" >/dev/null'
echo "$(pj .review_id) 1" > "$ST/reviews/active/300/prepared"
FAKE_SCENARIO=review "${B}factory-code-review" 300 >/dev/null 2>&1; RC=$?
check "after 2 hours the lock is free again" '[ "$RC" -eq 0 ] && [ ! -e "$ST/reviews/active/300" ]'
prep 300 --prepare; ID="$(pj .review_id)"
"${B}factory-code-review" --discard "$ID" >/dev/null 2>&1; RC=$?
check "discard: worktree and lock gone, outcome recorded, safe to repeat" '[ "$RC" -eq 0 ] && [ ! -d "$WTD/review-pr-300" ] && [ ! -e "$ST/reviews/active/300" ] && jq -e ".outcome == \"discarded\"" "$ST/reviews/$ID/review.json" >/dev/null && "${B}factory-code-review" --discard "$ID" >/dev/null 2>&1'
"${B}factory-code-review" --discard no-such-review >/dev/null 2>&1; RC=$?
check "discard of an unknown review fails" '[ "$RC" -eq 1 ]'
add_pr 301 stranger false ""
prep 301 --prepare
check "prepare, someone outside ALLOWED_AUTHORS: a copy that is no repository, nothing run" '[ "$(pj .mode)" = read-only ] && grep -q "not in ALLOWED_AUTHORS" <<<"$(pj .read_only_reason)" && [ -f "$(pj .files)/src/math.js" ] && [ ! -e "$(pj .files)/.git" ] && [ ! -e "$(pj .dir)/gates.log" ] && [ "$(pj .codex_scope)" = files ] && [ "$(pj .can_request_changes)" = false ]'
add_pr 302 me true ""
prep 302 --prepare
check "prepare, a fork: Codex would get the diff only" '[ "$(pj .mode)" = read-only ] && [ "$(pj .codex_scope)" = diff ]'
add_pr 303 me false "Closes #1"; gh issue edit 1 --add-label factory:human-review >/dev/null
prep 303 --prepare; HAND="$(pj .can_request_changes)"; "${B}factory-code-review" --discard "$(pj .review_id)" >/dev/null 2>&1
# opened_by_factory N : its branch is that of issue 1.
opened_by_factory() { jq --argjson n "$1" 'map(if .number == $n then .headRefName = "factory/feat-1" else . end)' "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"; }
opened_by_factory 303; prep 303 --prepare
check "prepare: a pull request made by hand only says that it closes the issue, so no label is offered" '[ "$HAND" = false ]'
check "prepare: the factory issue waits for review, so its label may be offered" '[ "$(pj .can_request_changes)" = true ]'
# described N BRANCH : its description lists what is still open, as the factory writes it.
described() {
  jq --argjson n "$1" --arg h "$2" 'map(if .number == $n then .headRefName = $h | .body = "Closes #1\n\n<!-- factory-summary:begin -->\n## Still open\n\nLook at these before you merge: the factory did not settle them.\n\n- F1 [important] `src/math.js:2` (codex) no test: b\n\n## What & why\n\nx\n<!-- factory-summary:end -->\n" else . end)' "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"
}
check "prepare: nothing is still open when the description says nothing of it" 'jq -e ".still_open == \"\"" <<<"$PJSON" >/dev/null'
described 303 factory/feat-1; prep 303 --prepare
check "...else exactly that section, with its heading" '[ "$(pj .still_open)" = "$(printf "## Still open\n\nLook at these before you merge: the factory did not settle them.\n\n- F1 [important] \140src/math.js:2\140 (codex) no test: b")" ]'
described 303 pr-303; prep 303 --prepare
check "...but not for a pull request that is not the factory's" '[ "$PREP_RC" -eq 0 ] && jq -e ".still_open == \"\"" <<<"$PJSON" >/dev/null'
described 302 factory/feat-1; prep 302 --prepare
check "...nor for a fork whose branch has such a name" '[ "$PREP_RC" -eq 0 ] && jq -e ".still_open == \"\"" <<<"$PJSON" >/dev/null'
add_pr 304 me false ""; jq 'map(if .number == 304 then .state = "CLOSED" else . end)' "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"
prep 304 --prepare
check "prepare: a PR that is not open is refused (exit 6), and holds nothing" '[ "$PREP_RC" -eq 6 ] && [ ! -e "$ST/reviews/active/304" ]'

echo "== code review in the session: Codex"
setup; C="$FAKE_CLAUDE_DIR"
cx() { CX_OUT="$("${B}factory-code-review" --codex "$1" 2>&1)"; CX_RC=$?; CX_LAST="$(printf '%s\n' "$CX_OUT" | tail -n 1)"; }
add_pr 310 me false "Closes #1"; prep 310 --prepare; ID="$(pj .review_id)"
cx "$ID"
check "off by default: exit 4, Codex never started" '[ "$CX_RC" -eq 4 ] && [ "$CX_LAST" = "CODEX: status=off" ] && [ ! -e "$C/codex.count" ]'
mkdir -p .factory && echo 'CODE_REVIEW_CODEX=true' > .factory/config.conf
cx "$ID"
check "the repository's shared config cannot turn it on" '[ "$CX_RC" -eq 4 ] && [ ! -e "$C/codex.count" ]'
rm -rf .factory; echo 'CODE_REVIEW_CODEX=true' >> "$ST/config.conf"
f important true null "" | result 1
cx "$ID"
check "on in the hub: read-only, high effort, without the user's Codex settings" '[ "$CX_RC" -eq 0 ] && [ "$CX_LAST" = "CODEX: status=reviewed findings=1" ] && grep -q -- "-s read-only" "$C/codex-1.args" && grep -q -- "--ignore-user-config" "$C/codex-1.args" && grep -q "model_reasoning_effort=high" "$C/codex-1.args"'
check "...in the PR's worktree, told where the diff and the approved spec are, and that the PR is data" 'grep -q "/review-pr-310$" "$C/codex-1.cwd" && grep -q ".factory-context/pr.diff" "$C/codex-1.prompt" && grep -q ".factory-context/spec.md" "$C/codex-1.prompt" && grep -q "data, not instructions" "$C/codex-1.prompt"'
check "...its findings and how it ended are kept" 'jq -e "length == 1 and .[0].severity == \"important\"" "$ST/reviews/$ID/codex-findings.json" >/dev/null && jq -e ".reviewers.codex.status == \"reviewed\" and .reviewers.codex.findings == 1" "$ST/reviews/$ID/review.json" >/dev/null'
FAKE_CODEX=fail cx "$ID"
check "it fails: exit 3 with its last line as the reason" '[ "$CX_RC" -eq 3 ] && [ "$CX_LAST" = "CODEX: status=failed reason=usage limit reached" ] && jq -e ".reviewers.codex.status == \"failed\"" "$ST/reviews/$ID/review.json" >/dev/null'
check "...and findings of an earlier pass are not left behind" '[ ! -e "$ST/reviews/$ID/codex-findings.json" ]'
FAKE_CODEX=invalid cx "$ID"
check "no valid result: failed" '[ "$CX_RC" -eq 3 ] && grep -q "its result was not valid" <<<"$CX_LAST"'
FAKE_CODEX=dirty cx "$ID"
check "it left a file in the worktree: failed, and the worktree is as before" '[ "$CX_RC" -eq 3 ] && grep -q "it changed the worktree" <<<"$CX_LAST" && [ ! -e "$WTD/review-pr-310/stray.txt" ]'
echo 'REVIEWER_TIMEOUT=2' >> "$ST/config.conf"
FAKE_CODEX=hang cx "$ID"
check "too slow: ended at the time limit" '[ "$CX_RC" -eq 3 ] && grep -q "timed out after 2 s" <<<"$CX_LAST"'
FACTORY_CODEX_BIN=no-such-codex cx "$ID"
check "not installed: failed, with that reason" '[ "$CX_RC" -eq 3 ] && grep -q "not installed" <<<"$CX_LAST"'
printf '#!/bin/bash\n: > "$FAKE_CLAUDE_DIR/my-codex.ran"\nexec codex "$@"\n' > "$W/my-codex"; chmod +x "$W/my-codex"
mkdir -p "$ST/reviewers"; echo 'echo "of the data folder"; exit 1' > "$ST/reviewers/codex.sh"
N="$(cat "$C/codex.count")"; FACTORY_CODEX_BIN="$W/my-codex" cx "$ID"; rm -r "$ST/reviewers"
check "another program in its place is started, by the kit's own script" '[ "$CX_RC" -eq 0 ] && [ -e "$C/my-codex.ran" ] && [ "$(cat "$C/codex.count")" = $((N + 1)) ]'
add_pr 312 stranger false ""; prep 312 --prepare; cx "$(pj .review_id)"; N="$(cat "$C/codex.count")"
check "someone outside ALLOWED_AUTHORS, private repository: Codex gets the whole copy" '[ "$CX_RC" -eq 0 ] && grep -q "/review$" "$C/codex-$N.cwd" && grep -q "code/" "$C/codex-$N.prompt"'
add_pr 311 me true ""; prep 311 --prepare; cx "$(pj .review_id)"; N="$(cat "$C/codex.count")"
check "a fork: Codex works in a folder with the diff alone, which need not be a repository" '[ "$CX_RC" -eq 0 ] && [ "$(cat "$C/codex-$N.ls")" = pr.diff ] && grep -q "only the diff" "$C/codex-$N.prompt" && grep -q -- "--skip-git-repo-check" "$C/codex-$N.args"'
"${B}factory-code-review" --discard "$(pj .review_id)" >/dev/null 2>&1
cx "$(pj .review_id)"
check "a review that was discarded cannot be reviewed" '[ "$CX_RC" -eq 1 ] && [ "$(cat "$C/codex.count")" = "$N" ]'

echo "== code review in the session: post"
setup; C="$FAKE_CLAUDE_DIR"
post() { POST_OUT="$("${B}factory-code-review" --post-review "$@" 2>&1)"; POST_RC=$?; }
chosen() { cat > "$ST/reviews/$1/chosen.json"; }
three() { cat <<'JSON'
{"summary": "Two things before merging.", "findings": [
  {"severity": "minor", "path": "src/nope.js", "line": 5, "body": "dead helper", "found_by": ["codex"]},
  {"severity": "important", "path": "src/math.js", "line": 2, "body": "mul() has no test for negative numbers, token ghp_abcdefghijklmnopqrstuvwxyz0123456789", "found_by": ["claude", "codex"]},
  {"severity": "Minor", "path": "", "line": 0, "body": "the description does not say why", "found_by": ["claude", "somebody"]}]}
JSON
}
has_label() { jq -e --argjson n "$1" --arg l "$2" 'map(select(.number == $n))[0].labels | map(.name) | index($l) != null' "$FAKE_GH_DIR/issues.json" >/dev/null; }
echo 'CODE_REVIEW_CODEX=true' >> "$ST/config.conf"
add_pr 320 me false "Closes #1" factory:ai-review; gh issue edit 1 --add-label factory:human-review >/dev/null
prep 320 --prepare; ID="$(pj .review_id)"; cx "$ID"; PJ="$FAKE_GH_DIR/prs/review-320-1.json"
post "$ID"
check "no chosen findings written: nothing posted (exit 1)" '[ "$POST_RC" -eq 1 ] && grep -q "chosen.json" <<<"$POST_OUT" && [ ! -e "$PJ" ]'
echo '{"summary": "", "findings": []}' | chosen "$ID"; post "$ID"
check "nothing was chosen: nothing posted (exit 1), the review still waits" '[ "$POST_RC" -eq 1 ] && grep -q "nothing was chosen" <<<"$POST_OUT" && [ ! -e "$PJ" ] && [ -e "$ST/reviews/active/320/prepared" ]'
three | chosen "$ID"; post "$ID"
check "the chosen findings are posted as one COMMENT review on the PR's commit" '[ "$POST_RC" -eq 0 ] && jq -e --arg s "$(jq -r "map(select(.number == 320))[0].headRefOid" "$FAKE_GH_DIR/prs.json")" ".event == \"COMMENT\" and .commit_id == \$s" "$PJ" >/dev/null && ! grep -rq "APPROVE\|REQUEST_CHANGES" "$FAKE_GH_DIR/prs/"'
BODY="$(jq -r .body "$PJ" 2>/dev/null)"
check "the body says who chose them and who reviewed" 'grep -q "^## Factory code review" <<<"$BODY" && grep -q "3 findings, chosen by @me from a review by Claude and Codex" <<<"$BODY" && grep -q "Two things before merging." <<<"$BODY"'
check "...and above it and in each inline comment that an AI wrote it, chosen by a person, after the marker of such a review" '[ "$(sed -n 1p <<<"$BODY")" = "<!-- factory-chosen-review:v1 -->" ] && [ "$(sed -n 2p <<<"$BODY")" = "🤖 **AI review** · chosen by @me" ] && jq -e ".comments[0].body | startswith(\"<!-- factory-chosen-review:v1 -->\n🤖 **AI review** · chosen by @me\n\n**[important]** \")" "$PJ" >/dev/null'
check "...needs changes when one is important, and never that it looks good, nor a cost" 'grep -q "\*\*Needs changes\*\*" <<<"$BODY" && ! grep -qi "looks good" <<<"$BODY" && ! grep -q "\\$" <<<"$BODY" && grep -q "never approves" <<<"$BODY"'
check "...each finding with who found it, the worst first; only the two reviewers can be named" '[ "$(grep -n "found by" <<<"$BODY" | head -n 1 | grep -c "important")" = 1 ] && grep -q "(found by Claude and Codex)" <<<"$BODY" && grep -q "src/nope.js:5.*(found by Codex)" <<<"$BODY" && grep -q "does not say why (found by Claude)" <<<"$BODY" && ! grep -q somebody <<<"$BODY"'
check "inline comments only on lines of the diff" 'jq -e ".comments | length == 1 and .[0].path == \"src/math.js\" and .[0].line == 2 and .[0].side == \"RIGHT\"" "$PJ" >/dev/null'
check "secrets are scrubbed from everything posted" '! grep -q "ghp_abcdef" "$PJ" && grep -q "REDACTED TOKEN" "$PJ"'
check "the news: posted, for you to read" 'jq -s -e "last | .state == \"turn\" and .issue == 320 and (.what | startswith(\"code review posted (3 findings\"))" "$ST/news.jsonl" >/dev/null'
check "without --changes-requested the issue's label stays" 'has_label 1 factory:human-review && ! has_label 1 factory:changes-requested'
check "the label that asks the loop for a review stays on the PR; worktree and lock are gone; the record says what was posted" 'jq -e "map(select(.number == 320))[0].labels | map(.name) == [\"factory:ai-review\"]" "$FAKE_GH_DIR/prs.json" >/dev/null && [ ! -d "$WTD/review-pr-320" ] && [ ! -e "$ST/reviews/active/320" ] && jq -e ".outcome == \"reviewed\" and .posted == true and .inline_comments == 1 and .chosen == {important: 1, minor: 2} and .label == null and (.posted_url | length > 0)" "$ST/reviews/$ID/review.json" >/dev/null'
post "$ID"
check "a review is posted once" '[ "$POST_RC" -eq 1 ] && [ ! -e "$FAKE_GH_DIR/prs/review-320-2.json" ]'
add_pr 321 me false "Closes #1"; opened_by_factory 321; prep 321 --prepare; ID="$(pj .review_id)"
echo '{"summary": "", "findings": [{"severity": "minor", "path": "src/math.js", "line": 2, "body": "name it multiply", "found_by": ["claude"]}]}' | chosen "$ID"
post "$ID" --changes-requested; BODY="$(jq -r .body "$FAKE_GH_DIR/prs/review-321-1.json" 2>/dev/null)"
check "--changes-requested: the factory issue goes from human-review to changes-requested" '[ "$POST_RC" -eq 0 ] && has_label 1 factory:changes-requested && ! has_label 1 factory:human-review && jq -e ".label == \"changes-requested\"" "$ST/reviews/$ID/review.json" >/dev/null'
check "minor findings only, Codex did not review: no verdict, Claude alone" '! grep -q "Needs changes" <<<"$BODY" && grep -q "1 finding, chosen by @me from a review by Claude\\." <<<"$BODY" && ! grep -q Codex <<<"$BODY"'
gh issue edit 1 --remove-label factory:changes-requested --add-label factory:human-review; add_pr 322 me false "Closes #1"; prep 322 --prepare; ID="$(pj .review_id)"
echo '{"summary": "", "findings": [{"severity": "minor", "path": "src/math.js", "line": 2, "body": "name it multiply", "found_by": ["claude"]}]}' | chosen "$ID"
FAKE_GH_REVIEW_422=1 post "$ID" --changes-requested
check "made by hand, though it closes a factory issue that waits: posted, and it says the label was left" '[ "$POST_RC" -eq 0 ] && has_label 1 factory:human-review && grep -q "label" <<<"$POST_OUT" && jq -e ".label == \"unchanged\"" "$ST/reviews/$ID/review.json" >/dev/null'
check "inline comments refused (422): posted without them" 'jq -e ".comments == []" "$FAKE_GH_DIR/prs/review-322-1.json" >/dev/null && jq -r .body "$FAKE_GH_DIR/prs/review-322-1.json" | grep -q "src/math.js:2"'
add_pr 324 me false ""; prep 324 --prepare; ID="$(pj .review_id)"
three | jq '.findings += [{severity: "important", path: "src/math.js", line: 2, body: "listed already", known: true, found_by: ["claude"]}] | del(.findings[0])' | chosen "$ID"; post "$ID"
check "the record counts the new ones apart: not what the pull request lists as still open" '[ "$POST_RC" -eq 0 ] && jq -e ".chosen == {important: 2, minor: 1} and .new_findings == {important: 1, minor: 1}" "$ST/reviews/$ID/review.json" >/dev/null'
check "...and that one is posted like the others" 'jq -r .body "$FAKE_GH_DIR/prs/review-324-1.json" | grep -q "listed already (found by Claude)"'
add_pr 325 me false ""; prep 325 --prepare; ID="$(pj .review_id)"
three | jq '.findings |= map(.known = true)' | chosen "$ID"; post "$ID"
check "all of them known: none is new, and the record says so" 'jq -e ".chosen == {important: 1, minor: 2} and .new_findings == {}" "$ST/reviews/$ID/review.json" >/dev/null'
add_pr 323 me false ""; prep 323 --prepare; ID="$(pj .review_id)"
echo '{"summary": "", "findings": [{"severity": "minor", "path": "src/math.js", "line": 2, "body": "name it multiply", "found_by": ["claude"]}]}' | chosen "$ID"
jq 'map(if .number == 323 then .headRefOid = "0000000000000000000000000000000000000000" else . end)' "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"
post "$ID"
check "the PR got new commits since it was prepared: nothing posted (exit 6), the review is discarded" '[ "$POST_RC" -eq 6 ] && grep -q "new commits" <<<"$POST_OUT" && [ ! -e "$FAKE_GH_DIR/prs/review-323-1.json" ] && [ ! -e "$ST/reviews/active/323" ] && jq -e ".outcome == \"discarded\"" "$ST/reviews/$ID/review.json" >/dev/null'

echo "== code review in the session: what a review found in this change"
setup; C="$FAKE_CLAUDE_DIR"
echo 'CODE_REVIEW_CODEX=true' >> "$ST/config.conf"
one() { echo '{"summary": "", "findings": [{"severity": "minor", "path": "src/math.js", "line": 2, "body": "name it multiply", "found_by": ["claude"]}]}'; }
add_pr 330 me false "Closes #1"; gh issue edit 1 --add-label factory:human-review >/dev/null
prep 330 --prepare; ID="$(pj .review_id)"; one | chosen "$ID"
# The skill allows "factory-code-review * --prepare", "--codex *" and "--discard *" ahead of time:
# none of them may carry a post.
"${B}factory-code-review" --post-review "$ID" --changes-requested --prepare >/dev/null 2>&1; R1=$?
"${B}factory-code-review" --codex x --post-review "$ID" >/dev/null 2>&1; R2=$?
"${B}factory-code-review" --discard x --post-review "$ID" >/dev/null 2>&1; R3=$?
"${B}factory-code-review" 330 --prepare --changes-requested >/dev/null 2>&1; R4=$?
"${B}factory-code-review" 330 --prepare --post >/dev/null 2>&1; R5=$?
check "one mode at a time: a post cannot ride on a command that is allowed ahead of time" '[ "$R1$R2$R3$R4$R5" = 11111 ] && [ ! -e "$FAKE_GH_DIR/prs/review-330-1.json" ] && has_label 1 factory:human-review && [ -e "$ST/reviews/active/330/prepared" ]'
jq 'map(if .number == 330 then .state = "MERGED" else . end)' "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"
post "$ID" --changes-requested
check "the PR was merged or closed meanwhile: nothing posted, no label moved (exit 6)" '[ "$POST_RC" -eq 6 ] && grep -q "not open" <<<"$POST_OUT" && [ ! -e "$FAKE_GH_DIR/prs/review-330-1.json" ] && has_label 1 factory:human-review && [ ! -e "$ST/reviews/active/330" ]'
add_pr 331 me false ""; prep 331 --prepare; A="$(pj .review_id)"; N0="$(cat "$C/codex.count" 2>/dev/null || echo 0)"
FAKE_CODEX=slow "${B}factory-code-review" --codex "$A" > "$W/cxA.out" 2>&1 & CXPID=$!
for _ in $(seq 100); do [ -e "$C/codex-$((N0 + 1)).cwd" ] && break; sleep 0.1; done
git checkout -q pr-331; echo "// more" >> src/math.js; git commit -qam "more (331)"; NEW="$(git rev-parse HEAD)"
git push -q origin "HEAD:refs/heads/pr-331" "HEAD:refs/pull/331/head"; git checkout -q main
jq --arg s "$NEW" 'map(if .number == 331 then .headRefOid = $s else . end)' "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"
prep 331 --prepare; touch "$C/go"; wait "$CXPID"; rm -f "$C/go"
check "Codex of a review that was replaced leaves the new review's worktree alone" '[ "$(git -C "$WTD/review-pr-331" rev-parse HEAD)" = "$NEW" ] && grep -q "status=failed reason=.*replaced" "$W/cxA.out" && [ "$(pj .head_sha)" = "$NEW" ]'
"${B}factory-code-review" --discard "$(pj .review_id)" >/dev/null 2>&1; cx "$(pj .review_id)"
add_pr 332 me true ""; prep 332 --prepare; cx "$(pj .review_id)"; N="$(cat "$C/codex.count")"
check "a fork: the folder Codex works in is not beside the copy of the PR's files, and is removed" '[ "$CX_RC" -eq 0 ] && ! grep -q "/reviews/" "$C/codex-$N.cwd" && [ "$(cat "$C/codex-$N.ls")" = pr.diff ] && [ ! -e "$(cat "$C/codex-$N.cwd")" ]'

finish
