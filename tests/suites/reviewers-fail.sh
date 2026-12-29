#!/usr/bin/env bash
# weight: 220
# covers: src/lib/reviewers.ts src/run/review.ts src/run/side.ts reviewers/**
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

echo "== reviewers: a reviewer that fails"
# next_run MODE : a new issue in the same world, with a Codex that behaves like this.
next_run() { local n; n="$(new_feature "Another $1")"; FAKE_CODEX="$1" go good "$n"; }
rv; FAKE_CODEX=fail go good
check "it fails: recorded with its reason, the run goes on" 'accepted && [ "$(reviewed)" = "codex failed usage limit reached" ]'
next_run invalid
check "its result is not valid: the same" 'accepted && [ "$(reviewed)" = "codex failed its result was not valid" ]'
echo 'REVIEWER_TIMEOUT=2' >> "$ST/config.conf"; next_run hang
check "it hangs: ended at the timeout, with what it started" 'accepted && [ "$(reviewed)" = "codex failed timed out after 2 s" ] && [ -s "$C/codex.child" ] && ! kill -0 "$(cat "$C/codex.child")" 2>/dev/null'

rv; for i in 1 2; do f important true null "" | result "$i"; done
untouched() { accepted && [ "$(rjq ".reviewers | length")" = 1 ] && [ "$(reviewed)" = "codex failed it changed the worktree" ] && [ "$(rjq ".head_sha == .reviewers[0].sha")" = true ] && [ "$(rjq ".findings | length")" = 0 ]; }
next_run dirty; check "it leaves a file: removed, its findings not used" untouched
next_run commit; check "it commits: undone, its findings not used" untouched
mkdir "$ST/reviewers"; cat > "$ST/reviewers/codex.sh" <<'SH'
touch "$(git rev-parse --absolute-git-dir)/index.lock"; echo stray > src/math.js
echo '{"findings": []}' > "$FACTORY_REVIEW_OUT"
SH
next_run none
check "a script in the data folder replaces the kit's; the git lock it leaves stops nothing" 'untouched && [ "$(calls codex)" = 2 ]'

rv; mkdir "$ST/reviewers"; sed -i.bak 's/^REVIEWERS=.*/REVIEWERS="codex own"/' "$ST/config.conf"
f important true null "" | jq -c '{findings: .}' > "$C/own-result"
cat > "$ST/reviewers/own.sh" <<'SH'
if [ -e "$FAKE_CLAUDE_DIR/own-result" ]; then mv "$FAKE_CLAUDE_DIR/own-result" "$FACTORY_REVIEW_OUT"
else echo '{"findings": []}' > "$FACTORY_REVIEW_OUT"; fi
SH
FAKE_CODEX=fail go good
check "one of two fails: the findings of the other count" 'accepted && [ "$(rjq ".findings | map(\"\(.id) \(.reviewer) \(.answer)\") | join(\"; \")")" = "F1 own fixed" ] && [ "$(rjq ".reviewers | map(\"\(.pass) \(.name) \(.status)\") | join(\"; \")")" = "1 codex failed; 1 own reviewed; 2 codex failed; 2 own reviewed" ]'

rv; mkdir "$ST/reviewers"; echo 'kill -KILL "$PPID"' > "$ST/reviewers/codex.sh"; go good
check "its time limit is killed: failed, and no pid is left that a later stop could signal" 'accepted && [ "$(reviewed)" = "codex failed exit 1" ] && [ -d "$(last_run_dir)/reviewers/1" ] && [ -z "$(ls "$(last_run_dir)"/reviewers/*/*.pid 2>/dev/null)" ]'

rv; echo 'GATE_CMD_LINT="touch junk.txt"' >> "$ST/config.conf"
N="$("${B}factory-feature" --spec docs/superpowers/specs/2026-12-12-mul-design.md --plan docs/superpowers/plans/2026-12-12-mul.md --title "No test" --done-when ok --no-test 2>/dev/null)"
go good "${N##*/}"
check "a file the gates left behind is not blamed on the reviewer" 'accepted && [ "$(reviewed)" = "codex reviewed null" ]'

echo "== reviewers: other templates, and bugs"
rv; mkdir -p "$ST/prompts"; grep -v FINDINGS_NOTE "$KIT_SRC/prompts/revise.md" > "$ST/prompts/revise.md"
f important true null "" | result 1; says_in findings-reply-1 "I fixed it."; says_in reply-extra-3 "F1: fixed — done"; go good
check "an older revise.md of the data folder: the feedback says how to answer" 'accepted && grep -q "findings\.md" "$C/implementer-3.prompt" && ! grep -q "A new line for a finding" "$C/implementer-3.prompt" && [ "$(answers)" = "F1 fixed done" ]'

rv; make_bug; go bug-good 2; check "an investigation has no reviewer" '[ "$(rjq .outcome) $(calls codex)" = "root_cause_posted 0" ]'
approve 2; f important true null "" | result 1; go bug-good 2
check "a fix has: the fixer answers" 'accepted && [ "$(calls codex) $(calls fixer)" = "2 2" ] && [ "$(answers)" = "F1 fixed done" ] && grep -q "bug report" "$C/codex-1.prompt"'
check "its pull request has the section, and its verifier's prompt names the answers" 'pr_body | grep -qx "## Reviewers" && ! pr_body | grep -q "factory-reviewers" && grep -qF "account of what they did, except the answers to the reviewers'"'"' findings. Judge" "$C/verifier-2.prompt"'
check "the regression test stays locked in that turn" 'grep -q "FACTORY_LOCKED_FILES=test/add-strings\.test\.js" "$C/fixer-2.env" && grep -q "test/add-strings\.test\.js" "$C/fixer-2.prompt"'

finish
