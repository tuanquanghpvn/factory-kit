#!/usr/bin/env bash
# weight: 60
# covers: src/lib/principles.ts src/run/inputs.ts
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# The principles documents (PRINCIPLES): who is pointed to which, at which version, and that no run
# changes them.

# docs_on_base ROLE... : these documents, on origin's main. BASE: that commit.
docs_on_base() {
  local r; mkdir -p docs
  for r in "$@"; do case "$r" in
    product) echo "A calculator for shops." > docs/PRODUCT.md ;;
    design) echo "Functions are pure." > docs/DESIGN.md ;;
    threats) echo "Input is never evaluated as code." > docs/THREAT_MODEL.md ;;
  esac; done
  git add -A; git commit -q -m principles; git push -q origin main; BASE="$(git rev-parse HEAD)"
}
told() { cat "$FAKE_CLAUDE_DIR/$1.prompt"; }   # ROLE-CALL
# points ROLE-CALL : the documents its prompt points to at the base commit, by name.
points() { told "$1" | sed -n "s|^- .git show $BASE:docs/\([A-Z_]*\)\.md.: .*|\1|p" | paste -sd ' ' -; }
no_placeholder() { ! grep -lF '{{' "$FAKE_CLAUDE_DIR"/*.prompt; }

echo "== no documents: nothing is said"
setup; echo 'REVIEWERS="codex"' >> "$ST/config.conf"; run good
check "accepted, and no prompt speaks of principles" '[ "$RC" -eq 0 ] && ! grep -qi "principle" "$FAKE_CLAUDE_DIR"/*.prompt && no_placeholder'
check "the log says none" 'grep -q "principles on the base commit: none" <<<"$OUT"'

echo "== a feature"
setup; docs_on_base product design threats; echo 'REVIEWERS="codex"' >> "$ST/config.conf"
echo "Input may be evaluated." > docs/THREAT_MODEL.md; git commit -qam "not pushed"   # not what the run builds on
run good
check "implementer: all three; reviewer: design and threats; verifier: threats" '[ "$RC" -eq 0 ] && [ "$(points implementer-1)" = "PRODUCT DESIGN THREAT_MODEL" ] && [ "$(points codex-1)" = "DESIGN THREAT_MODEL" ] && [ "$(points verifier-1)" = "THREAT_MODEL" ]'
check "the command in the prompt gives the version on the base commit" '[ "$(eval "$(told verifier-1 | grep -o "git show [0-9a-f]*:docs/THREAT_MODEL.md")")" = "Input is never evaluated as code." ]'
check "the verifier rejects only with the sentence, and never for a conflict with the spec" 'told verifier-1 | grep -q "Quote that sentence" && told verifier-1 | grep -q "never a reason to reject" && told verifier-1 | grep -q "accepts is no finding"'
check "a reviewer leaves a conflict with the task to the human" 'told codex-1 | grep -q "asks for what a principle rules out.*in_task: true"'
check "the implementer hears that they are protected" 'told implementer-1 | grep "protected paths" | grep -q "docs/PRODUCT.md docs/DESIGN.md docs/THREAT_MODEL.md"'
check "no placeholder is left" 'no_placeholder'
check "the log names them" 'grep -qF "principles on the base commit: product (docs/PRODUCT.md), design (docs/DESIGN.md), threats (docs/THREAT_MODEL.md)" <<<"$OUT"'

echo "== later turns: the findings of a reviewer, saved work, a review round"
setup; docs_on_base design; C="$FAKE_CLAUDE_DIR"; echo 'REVIEWERS="codex"' >> "$ST/config.conf"; f important true null "" | result 1; run good
check "the turn that answers findings" '[ "$RC" -eq 0 ] && told implementer-2 | grep -q "^An independent reviewer read" && [ "$(points implementer-2)" = DESIGN ]'
setup; docs_on_base design; run ask; next_second; say_on 1 "Half up."; ready_again 1; run ask 1
check "continued work" '[ "$RC" -eq 0 ] && told implementer-2 | grep -q "^You are continuing work" && [ "$(points implementer-2)" = DESIGN ]'
next_second; add_review me comment "Explain it."; next_second; request_changes; run good
check "a review of the human" '[ "$RC" -eq 0 ] && told implementer-3 | grep -q "asked for changes" && [ "$(points implementer-3)" = DESIGN ] && no_placeholder'

echo "== a bug"
setup; docs_on_base product threats; make_bug; run bug-good 2; approve 2; run bug-good 2
check "the investigator is not told; the fixer and the verifier are" '[ "$RC" -eq 0 ] && ! told investigator-1 | grep -q "Principles of this" && [ "$(points fixer-1)" = "PRODUCT THREAT_MODEL" ] && [ "$(points verifier-1)" = THREAT_MODEL ] && no_placeholder'

echo "== no run changes them"
handed_back() { [ "$RC" -eq 6 ] && [ "$(jq -r .reason_category "$(last_run_dir)/run.json")" = check:protected_path ] && [ ! -e "$FAKE_CLAUDE_DIR/verifier.count" ]; }
touches() { export FAKE_TOUCH="$1"; run touch; unset FAKE_TOUCH; }
setup; docs_on_base design; touches docs/DESIGN.md
check "an edit goes to the human, who reads which file" 'handed_back && grep -q "docs/DESIGN.md" "$FAKE_GH_DIR/comments/1.md"'
setup; touches docs/THREAT_MODEL.md
check "so does writing one that was missing" 'handed_back'
guard() { jq -n --arg p "$1" '{tool_name: "Write", tool_input: {file_path: $p}}' | FACTORY_RUN=1 FACTORY_ROLE=implementer FACTORY_WORKTREE="$PWD" FACTORY_BASE_SHA="$(git rev-parse HEAD)" bash "$KIT_SRC/hooks/guard.sh" 2>&1; }
check "the guard stops the edit early" '! guard docs/PRODUCT.md >/dev/null && grep -q "docs/PRODUCT.md is protected" <<<"$(guard docs/PRODUCT.md)" && guard docs/OTHER.md'

echo "== the repository names its own"
setup; mkdir -p .factory docs; echo "Lists have at most 50 rows." > docs/ui.md
echo 'PRINCIPLES="design:docs/ui.md design:docs/api.md threat:docs/x.md threats:../out.md"' > .factory/config.conf; docs_on_base design
touches docs/DESIGN.md
check "only its files count; the usual ones are free" '[ "$RC" -eq 0 ] && grep -qF "principles on the base commit: design (docs/ui.md)" <<<"$OUT" && told implementer-1 | grep -qF "git show $BASE:docs/ui.md" && ! told implementer-1 | grep -q "show.*DESIGN.md"'
check "a wrong word is told" 'grep "PRINCIPLES: ignored" <<<"$OUT" | grep -F "threat:docs/x.md" | grep -qF "threats:../out.md"'
echo "Not committed." > docs/api.md
check "--paths says which exist here, and which the agents get" '[ "$("${B}factory-status" --paths 2>/dev/null | jq -r ".principles[] | \"\(.role) \(.path) \(.in_checkout) \(.on_base)\"")" = "design docs/ui.md true true"$'"'\\n'"'"design docs/api.md true false" ]'
echo 'PRINCIPLES=""' > .factory/config.conf
check "none, when it is empty" '[ "$("${B}factory-status" --paths | jq -c .principles)" = "[]" ] && guard docs/DESIGN.md'
check "outside a repository --paths still works" '(cd / && "${B}factory-status" --paths | jq -e ".principles | length == 3 and all(.in_checkout or .on_base | not)" >/dev/null)'

finish
