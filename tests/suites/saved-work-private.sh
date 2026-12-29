#!/usr/bin/env bash
# weight: 95
# covers: src/lib/saved*.ts src/lib/ignored.ts src/lib/same-name.ts src/lib/parked.ts tests/suites/lib/saved-work.sh src/run/handback.ts src/run/worktree.ts src/run/pick.ts src/lib/config.ts
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/saved-work.sh
. "$(dirname "$0")/lib/saved-work.sh"

echo "== what does not leave the machine"
two; drop_in conf/server.pem "A=1"; run ask-dirty; unset FAKE_DROP
check "a file that is a secret by its name" 'kept secret ".*conf/server\.pem"'
ready_again 1; say_on 1 Up.; run good 1
check "...and it still continues here" '[ "$RC" -eq 0 ]'
two; drop_in src/key.js "const k = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';"; run ask-dirty; unset FAKE_DROP
check "what looks like a key" 'kept secret ".*src/key\.js" && ! comments_of 1 | grep -q ghp_'
two; drop_in .claude/settings.json '{}'; run ask-dirty; unset FAKE_DROP
check "a protected path" 'kept files ".*\.claude/settings\.json"'
two; export FAKE_GH_VISIBILITY=PUBLIC; run ask-dirty
check "a public repository" 'kept public "the repository is public"'
two ALLOW_SAVED_WORK_ON_PUBLIC_REPO=true; run ask-dirty; unset FAKE_GH_VISIBILITY
check "unless it is allowed" '[ -n "$(tip feat-1)" ]'
two; printf '#!/bin/sh\nwhile read -r _ _ ref; do case "$ref" in refs/factory/*) exit 1 ;; esac; done\n' > "$ORIGIN/hooks/pre-receive"; chmod +x "$ORIGIN/hooks/pre-receive"; run ask-dirty
check "an origin that refuses it: handed back all the same" 'kept push_failed "it could not be pushed" && [ ! -e "$ST/saved/1.json" ]'

echo "== only to the repository that GitHub means"
nowhere() { kept other_origin ".origin. does not push to .github.com/me/demo. alone" && [ -z "$(git ls-remote "$W/elsewhere/me/demo.git" "refs/factory/*")" ] && [ -z "$(git ls-remote "$ORIGIN" "refs/factory/*")" ]; }
two; git remote set-url --push origin git@evil.test:me/demo.git; run ask-dirty
check "the same name on another host" 'nowhere && git --git-dir="$W/elsewhere/me/demo.git" rev-parse -q --verify refs/heads/factory/feat-1 >/dev/null'
two; git remote set-url --add --push origin git@github.com:me/demo.git; git remote set-url --add --push origin git@evil.test:me/demo.git; run ask-dirty
check "both at once" nowhere
two; git remote set-url origin "$ORIGIN"; run ask-dirty
check "a folder" nowhere
two; git remote set-url origin git@github-work:me/demo.git; run ask-dirty
check "an alias of the SSH configuration, which could be any host" nowhere
two ALLOW_SAVED_WORK_ON_PUBLIC_REPO=true; git remote set-url origin git@github-work:me/demo.git; run ask-dirty
check "...unless everyone may read it anyway" '[ -n "$(tip feat-1)" ] && [ "$(where)" = "origin " ]'
two; run ask-dirty; S1="$(tip feat-1)"; say_on 1 "Up."; ready_again 1; at B; git remote set-url origin git@github-work:me/demo.git; run good 1
check "nor does a machine with an alias claim shared work" '[ "$RC" -eq 4 ] && grep -q "cannot be claimed from here" <<<"$OUT" && [ "$(tip feat-1)" = "$S1" ] && [ "$(runnable)" = "" ] && [ ! -e "$ST/parked/1" ]'
at A; git remote set-url origin git@github-work:me/demo.git; run good 1
check "also not its own, when the address changed since" '[ "$RC" -eq 6 ] && [ "$(why)" = "refused other_origin" ] && [ "$(labels_of 1)" = factory:needs-info ] && [ "$(tip feat-1)" = "$S1" ] && [ -e "$ST/parked/1/state.env" ]'

finish
