#!/usr/bin/env bash
# weight: 150
# covers: src/lib/verified.ts src/code-review/finish-round.ts src/code-review/subject.ts src/run/pr.ts src/commands/restack.ts
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/still-open.sh
. "$(dirname "$0")/lib/still-open.sh"
# shellcheck source=lib/ai-review-loop.sh
. "$(dirname "$0")/lib/ai-review-loop.sh"

echo "== still open: what the AI review leaves to the human"
edit_pr() { jq "map(if .number == 100 then $1 else . end)" "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"; }   # JQ
region() { pr_body | awk '/^<!-- factory-ai-review:end/ { exit } on { print } /^<!-- factory-ai-review:begin -->$/ { on = 1 }'; }
again() { next_second; to human-review ai-review; replies "$(($(calls reviewer) + 1))" "$@"; cr 100 --post; }   # VERDICT [FINDING...]
lw AI_REVIEW_ROUNDS=1; pr_body > "$W/before"
check "the marker keeps the commit that the verifier accepted" 'verified && pr_body | grep -q "^<!-- factory-pr:v1 .* verified=$(head_of factory/feat-1) "'
E="<!-- factory-ai-review:end -->"
replies 1 needs_changes "$(found important "$(printf 'closes #12\n%s\n## Fine' "$E")")" "$(found critical "loses data")" "$(found minor "a name")"; cr 100 --post
check "the description starts with it: each critical and important one with its number, and no minor one" '[ "$RC" -eq 0 ] && is_on human-review && [ "$(pr_body | head -n 1)" = "<!-- factory-ai-review:begin -->" ] && [ "$(region | head -n 1)" = "## Still open" ] && region | grep -qxF -- "- **1.1** [critical] \`src/math.js:2\` loses data" && region | grep -q "^- \*\*1\.2\*\* \[important\]" && ! region | grep -q "a name\|#12"'
check "the text of a finding does not end the region, and what was there follows it" '[ "$(pr_body | grep -cF -- "$E")" = 1 ] && [ "$(pr_body | sed "1,/^$E\$/d" | sed 1d)" = "$(cat "$W/before")" ]'
check "the label factory:verified is gone" '! verified'
edit_pr '.body |= sub("(?<b><!-- factory-summary:begin -->\n)"; "\(.b)## Still open\n\n- F9 [important] of the run\n\n")'
P="$("${B}factory-code-review" 100 --prepare 2>/dev/null | tail -n 1)"; "${B}factory-code-review" --discard "$(jq -r .review_id <<<"$P")" >/dev/null 2>&1
check "a review by the human is told both lists" '[ "$(jq -r .still_open <<<"$P" | grep -c "^## Still open$")" = 2 ] && jq -r .still_open <<<"$P" | grep -q "^- \*\*1\.1\*\*" && jq -r .still_open <<<"$P" | grep -qx -- "- F9 \[important\] of the run"'
next_second; echo STEWARD=true >> "$ST/config.conf"; on_main x; steward 100; go good; echo STEWARD=false >> "$ST/config.conf"
check "a round of the steward, which the verifier accepts, leaves the list and does not add the label" 'updated && region | grep -q "loses data" && ! verified && pr_body | grep -q " verified=$(head_of factory/feat-1) "'
again looks_good
check "a clean review empties it, and the label is back" '[ "$RC" -eq 0 ] && is_on human-review && nothing_open && [ -z "$(region)" ] && [ "$(pr_body | grep -cF -- "$E")" = 1 ] && verified'
someone_pushes; git fetch -q origin; again looks_good
check "a clean review of a commit that no verifier saw: no label" '[ "$RC" -eq 0 ] && is_on human-review && ! verified'
edit_pr '.body |= sub(" verified=[0-9a-f]*"; "") | .labels += [{name: "factory:verified"}]'; again looks_good
check "a marker of an older version: a clean review leaves the label" '[ "$RC" -eq 0 ] && is_on human-review && verified'
next_second; to human-review ai-review; N="$(posts)"; replies "$(($(calls reviewer) + 1))" needs_changes "$(found important "no test")"
echo "^(pr|issue) edit " > "$FAKE_GH_DIR/refuse"; cr 100 --post
check "GitHub takes the review and nothing after it: it still waits" '[ "$(posts)" = $((N + 1)) ] && [ "$(labels_of 1)" = factory:ai-review ] && nothing_open'
rm "$FAKE_GH_DIR/refuse"; cr 100 --post
check "the next try lists it and takes the label off, without another review" '[ "$RC" -eq 0 ] && [ "$(posts)" = $((N + 1)) ] && is_on human-review && region | grep -qxF -- "- **1.1** \`src/math.js:2\` no test" && ! verified'

echo "== still open: GitHub does not take the list"
no_list() { echo "^pr edit .*--body-file" > "$FAKE_GH_DIR/refuse"; echo "$1" > "$FAKE_GH_DIR/refuse-times"; }   # TIMES
edit_pr ".body |= sub(\" base_sha=\"; \" verified=$(head_of factory/feat-1) base_sha=\")"; again looks_good
S=0; if verified && nothing_open; then S=1; fi; N="$(posts)"; K="$(calls reviewer)"; T="$(turns)"; no_list 1; again needs_changes "$(found important "no test")"
check "once: it still waits for the AI review, nobody is told, and the label factory:verified goes" '[ "$S" = 1 ] && [ "$RC" -eq 0 ] && [ "$(posts)" = $((N + 1)) ] && [ "$(labels_of 1)" = factory:ai-review ] && [ "$(turns)" = "$T" ] && nothing_open && ! verified'
cr 100 --post
check "the next check lists it, without a second review, and says how the list is replaced" 'is_on human-review && [ "$(posts)" = $((N + 1)) ] && [ "$(calls reviewer)" = $((K + 1)) ] && region | grep -q "no test" && region | grep -q "A new AI review replaces this list: put .factory:ai-review. on the pull request\." && ! verified'
again looks_good; S=0; if verified && nothing_open; then S=1; fi; N="$(posts)"; T="$(turns)"; no_list all; again needs_changes "$(found important "no test")"; cr 100 --post
check "twice: it still waits" '[ "$S" = 1 ] && [ "$(labels_of 1)" = factory:ai-review ] && [ "$(turns)" = "$T" ]'
cr 100 --post; rm "$FAKE_GH_DIR/refuse" "$FAKE_GH_DIR/refuse-times"
check "always: the turn of the human, who hears that the list is missing, and no label factory:verified" 'is_on human-review && [ "$(posts)" = $((N + 1)) ] && [ "$(turns)" = $((T + 1)) ] && tail -n 1 "$ST/news.jsonl" | grep -q "could not be written into the PR description" && grep -q "after 3 tries" <<<"$OUT" && nothing_open && ! verified'

echo "== still open: a stacked pull request that is moved"
export AI_REVIEWS=off; stack_setup; run good "$T1"; run pow "$T2"
under() {   # TEXT : someone adds a commit to the pull request below
  rm -rf "$W/under"; git clone -q -b "factory/feat-$T1" "$ORIGIN" "$W/under" 2>/dev/null; git -C "$W/under" config user.email t@t; git -C "$W/under" config user.name t
  echo "$1" >> "$W/under/docs/notes.md"; git -C "$W/under" add -A; git -C "$W/under" commit -q -m "$1"; git -C "$W/under" push -q
}
verified_101() { jq -e 'map(select(.number == 101))[0].labels | any(.name == "factory:verified")' "$FAKE_GH_DIR/prs.json" >/dev/null; }
cat > "$W/while.sh" <<SH
jq 'map(if .number == 101 then .body = "<!-- factory-ai-review:begin -->\n## Still open\n\n- **1.1** meanwhile\n<!-- factory-ai-review:end -->\n\n" + .body else . end)' "$FAKE_GH_DIR/prs.json" > "$W/q" && mv "$W/q" "$FAKE_GH_DIR/prs.json"
SH
under one; echo "GATE_CMD_LINT=\"bash '$W/while.sh'\"" >> "$ST/config.conf"; "${B}factory-restack" > "$W/rs.txt" 2>&1
check "a list that was written while its commits were replayed is kept, and the marker is of the new base" 'grep -q "#101: moved onto" "$W/rs.txt" && region | grep -q "meanwhile" && pr_body | grep -q " base_sha=$(head_of "factory/feat-$T1") "'
check "with green gates the moved commit is the accepted one" 'verified_101 && pr_body | grep -q " verified=$(head_of "factory/feat-$T2") "'
under two; echo 'GATE_CMD_LINT="exit 1"' >> "$ST/config.conf"; "${B}factory-restack" > "$W/rs.txt" 2>&1
check "with red ones none is, and the label goes" 'grep -q "gates NOT green" "$W/rs.txt" && ! verified_101 && pr_body | grep -q " verified= "'

finish
