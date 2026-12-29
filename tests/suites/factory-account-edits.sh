#!/usr/bin/env bash
# weight: 150
# covers: src/lib/accounts.ts src/lib/approval.ts src/lib/issues.ts
# shellcheck disable=SC2016,SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

count() { grep -c "$2" "$FAKE_GH_DIR/comments/$1.md" 2>/dev/null || true; }   # N TEXT
export FACTORY_BATCH_POLL=0.3

echo "== own account: what a person asked for or took back"
robot; run good 1; next_second; add_review me comment "Rename add."; swap me awaiting-review changes-requested; run usage-limit 1
check "a round at the usage limit: the factory puts the label back" '[ "$RC" -eq 7 ] && [ "$(labels_of 1)" = factory:changes-requested ] && [ "$(jq -r ".[0].events[-1].actor.login" "$FAKE_GH_DIR/issues.json")" = robot ]'
run good 1; check "...and goes on with it: a person asked since the last hand-over" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = factory:awaiting-review ]'
swap robot awaiting-review changes-requested; run good 1
check "that request is done: its label alone asks for nothing" '[ "$RC" -eq 6 ] && [ "$(why)" = untrusted_requester ]'
swap robot changes-requested awaiting-review; swap me awaiting-review changes-requested; as me gh issue edit 1 --remove-label factory:changes-requested; as robot gh issue edit 1 --add-label factory:changes-requested; run good 1
check "a request that the person took back is none" '[ "$RC" -eq 6 ] && [ "$(why)" = untrusted_requester ]'

robot; N="$(new_feature "By the factory")"; ready me "$N"; as me gh issue edit "$N" --remove-label factory:ready-to-implement; ready robot "$N"; run good "$N"
check "the person took the approval back: its own label does not renew it" '[ "$RC" -eq 6 ] && [ "$(why)" = not_approved ] && [ "$(labels_of "$N")" = factory:needs-info ]'
ready me "$N"; run good "$N"; check "...a new label of the person does" '[ "$RC" -eq 0 ]'

echo "== own account: the title"
robot; N="$(new_feature "By the factory")"; ready me "$N"; renamed "$N" robot "Something else"; run good "$N"
check "renamed after the label: not approved" '[ "$RC" -eq 6 ] && [ "$(why)" = not_approved ]'
ready me "$N"; run good "$N"; check "the label after that approves the new title" '[ "$RC" -eq 0 ]'

echo "== own account: edits while a pull request is open"
next_second; add_review me comment "Rename add."; rewritten "$N" robot; swap me awaiting-review changes-requested "$N"; next_second; run good "$N"; run good "$N"
check "a round waits for the approval, and the issue says so once" '[ "$RC" -eq 6 ] && [ "$(why)" = not_approved ] && [ "$(labels_of "$N")" = factory:changes-requested ] && [ "$(count "$N" factory-not-approved:v1)" = 1 ]'
rewritten "$N" robot "something new"; next_second; run good "$N"; check "another edit: said again" '[ "$RC" -eq 6 ] && [ "$(count "$N" factory-not-approved:v1)" = 2 ]'
next_second; as me gh issue edit "$N" --add-label factory:ready-to-implement; run good "$N"
check "approved: the round runs, and nothing stays ready" '[ "$RC" -eq 0 ] && [ "$(labels_of "$N")" = factory:awaiting-review ]'

echo "== own account: gh is signed in as the person"
robot; N="$(new_feature "By the factory")"; ready me "$N"; export FAKE_GH_ACTOR=me; run usage-limit "$N"
check "nothing changed: back in the queue at the usage limit" '[ "$RC" -eq 7 ] && [ "$(labels_of "$N")" = factory:ready-to-implement ]'
mkdir "$W/bin"; export -f in_issue rewritten next_second; export W FAKE_GH_DIR N
cat > "$W/bin/gh" <<SH
#!/usr/bin/env bash
"$HERE/fake/gh" "\$@" || exit
case "\$*" in "issue edit "*"--add-label factory:in-progress"*) PATH="$PATH"; rewritten "\$N" robot ;; esac
SH
chmod +x "$W/bin/gh"; P0="$PATH"; PATH="$W/bin:$PATH"; run usage-limit "$N"; PATH="$P0"
check "edited during the run: handed back, so that its label approves nothing" '[ "$RC" -eq 7 ] && [ "$(labels_of "$N")" = factory:needs-info ] && [ "$(why)" = not_approved ] && [ -f "$ST/parked/$N/state.env" ] && grep -q "has not been approved" "$FAKE_GH_DIR/comments/$N.md"'
FAKE_GH_ACTOR=robot; ready robot "$N"; run good "$N"; check "...and it does not run" '[ "$RC" -eq 6 ] && [ "$(why)" = not_approved ]'

robot; N="$(new_feature "By the factory")"; ready me "$N"; export FAKE_GH_ACTOR=me FAKE_SCENARIO=ask; run ask "$N"
S0="$(cat "$FAKE_GH_DIR/issues.json")"; rewritten "$N" robot; C0="$(n_comments "$N")"; ans "$N" "Half up."
check "a person answers here, the text was edited since: refused with the reason, nothing posted" '[ "$RC" -ne 0 ] && grep -q "has not been approved" <<<"$OUT" && [ "$(n_comments "$N")" = "$C0" ] && [ "$(labels_of "$N")" = factory:needs-info ]'
OUT="$("${B}factory-release" "$N" --yes 2>&1)"; RC=$?
check "nor does a release queue it" '[ "$RC" -ne 0 ] && grep -q "has not been approved" <<<"$OUT" && [ "$(labels_of "$N")" = factory:needs-info ] && [ -f "$ST/parked/$N/state.env" ]'
printf '%s' "$S0" > "$FAKE_GH_DIR/issues.json"; ans "$N" "Half up."; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "not edited: the answer goes on, and the claim took no approval back" '[ "$(labels_of "$N")" = factory:awaiting-review ]'
robot; N="$(new_feature "By the factory")"; ready me "$N"; run ask "$N"; rewritten "$N" robot; next_second; say_on "$N" "Half up."; ready me "$N"; run ask "$N"
check "answered and approved on GitHub: goes on" '[ "$RC" -eq 0 ]'

echo "== own account: who gh is signed in as is asked only when it matters"
setup; echo 'ALLOWED_AUTHORS="me"' >> "$ST/config.conf"; add_pr 200 me false "By hand." factory:review-requested; mkdir "$W/bin"
printf '#!/bin/sh\ncase "$*" in "api user"*) echo "HTTP 403" >&2; exit 1 ;; esac\nexec "%s/fake/gh" "$@"\n' "$HERE" > "$W/bin/gh"; chmod +x "$W/bin/gh"
check "the reviews you asked for are listed with a token that has no user" '[ "$(PATH="$W/bin:$PATH" "${B}factory-code-review" --pending 2>/dev/null)" = 200 ]'
unset FACTORY_BATCH_POLL FAKE_GH_ACTOR

finish
