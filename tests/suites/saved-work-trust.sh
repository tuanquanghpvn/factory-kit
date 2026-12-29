#!/usr/bin/env bash
# weight: 110
# covers: src/lib/saved*.ts src/lib/ignored.ts src/lib/same-name.ts src/lib/parked.ts tests/suites/lib/saved-work.sh src/run/handback.ts src/run/worktree.ts src/run/pick.ts
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/saved-work.sh
. "$(dirname "$0")/lib/saved-work.sh"

echo "== what comes from origin is not trusted"
# forge EDIT : work on origin that somebody who can push made from the real one.
forge() {
  local t="$W/forge" c; rm -rf "$t"; git clone -q -b main "$ORIGIN" "$t"
  ( cd "$t" && git config user.email x@x && git config user.name x && git fetch -q origin "$REF/feat-1:s" && git checkout -q s && eval "$1" && git add -Af && git commit -qm "factory: saved work of #1 (run x)" && git push -q origin "HEAD:$REF/feat-1" ) || bad "forge: $1"
  FORGED="$(git -C "$t" rev-parse HEAD)"
}
j() { jq "$1" state.json > s.tmp && mv s.tmp state.json; }
name_it() { say_on 1 "<!-- factory-saved:v1 $FORGED -->"; }   # as if the factory had said so: its form is checked too
two; run ask-dirty; say_on 1 "Up."; ready_again 1; at B
forge 'echo "evil()" >> work/src/math.js'; run good 1
check "work that no comment of the factory names" 'refused "not what the last comment of the factory" && ! git cat-file -e "$FORGED" 2>/dev/null'
say_on 1 "<!-- factory-saved:v1 $FORGED -->" stranger; ready_again 1; run good 1
check "a stranger cannot name it" 'refused "not what the last comment of the factory"'
export W
while IFS='|' read -r what words how <&3; do
  two; run ask-dirty; say_on 1 "Up."; ready_again 1; at B
  forge "$how"; name_it; run good 1
  check "$what" 'refused "$words"'
done 3<<'LIST'
a value that a shell would run|no valid PARKED_REASON|j '.state.PARKED_REASON = "$(touch " + env.W + "/pwned)"'
a branch name that is an option|no valid SAVED_BASE|j '.state.SAVED_BASE = "--upload-pack=x"'
a value nobody asked for|a key that does not belong|j '.state.PATH = "/tmp"'
another issue|of another issue|j '.issue = 7'
another commit|do not belong together|j '.state.SAVED_IMPL_BASE = ("0" * 40)'
a base that is not on origin|is not on|j '.state.SAVED_BASE_SHA = .state.PARKED_SHA | .state.SAVED_IMPL_BASE = .state.PARKED_SHA'
a file with another name|does not belong there|echo x > extra.sh
a link in place of a text|does not belong there|rm question.md; ln -s /etc/hosts question.md
settings that Claude Code would load|protected path|mkdir -p work/.claude; echo "{}" > work/.claude/settings.json
the same in other letters|protected path|mkdir -p work/.Claude; echo "{}" > work/.Claude/settings.json
the folder of the runner|the folder of the runner|ln -s "$W" work/.factory-context
a link that leaves the repository|leaves the repository|ln -s ../../../hub work/src/out
links that leave it together|leaves the repository|mkdir -p work/a/b; ln -s ../.. work/a/b/up; ln -s a/b/up/../x work/d
LIST

finish
