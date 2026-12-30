#!/usr/bin/env bash
# weight: 25
# covers: routines/** src/routines/collect.ts src/routines/needs.ts
# shellcheck disable=SC2016,SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

# The commands of the templates that work in any repository, against real files and the fake GitHub.
# evidence NAME : runs its collect command in the repository, as a routine does. OUT, RC, ERR.
evidence() {
  node --input-type=module -e "
    import { parseRoutine } from '$KIT_SRC/src/routines/file.ts'; import fs from 'node:fs';
    console.log(parseRoutine('x', 'kit', 'x', fs.readFileSync('$KIT_SRC/routines/$1.md', 'utf8')).collect)" > "$W/collect.sh"
  OUT="$(BASE_BRANCH=main SINCE=2020-01-01T00:00:00Z TEST_FILE_REGEX='(^|/)tests?/|\.test\.js$' bash "$W/collect.sh" 2> "$W/err")"; RC=$?; ERR="$(cat "$W/err")"
}
nothing() { [ "$RC" -eq 0 ] && [ -z "$OUT" ]; }
old() { GIT_AUTHOR_DATE="2020-01-01T00:00:00Z" GIT_COMMITTER_DATE="2020-01-01T00:00:00Z" git commit -q "$@"; }
save() { git add -A; git commit -qm "$1"; }

echo "== they are valid shell"
setup
for t in "$KIT_SRC"/routines/*.md; do n="$(basename "$t" .md)"; evidence "$n" >/dev/null; check "$n" 'bash -n "$W/collect.sh"'; done

echo "== each says what its evidence is"
for t in "$KIT_SRC"/routines/*.md; do check "$(basename "$t" .md)" 'awk "/^---\$/ { n++; next } n > 1" "$t" | grep -q "^Evidence is "'; done

echo "== broken-tests"
evidence broken-tests; check "green: nothing" 'nothing'
sed -i.bak 's/a + b/a - b/' src/math.js; rm src/math.js.bak; evidence broken-tests
check "red twice: what fails" 'grep -q "The gates fail on main" <<<"$OUT" && grep -q "The second run on the same commit" <<<"$OUT" && grep -q "failing=test" <<<"$OUT"'
printf "const fs = require('node:fs');\nif (!fs.existsSync('$W/ran')) { fs.writeFileSync('$W/ran', ''); throw new Error('flaky'); }\n" > test/flaky.test.js; git checkout -q src; evidence broken-tests
check "red once: it fails only sometimes" 'grep -q "fails only sometimes" <<<"$OUT"'; rm test/flaky.test.js
echo "2026-12-01  CI  Fix  https://x" > "$FAKE_GH_DIR/failed-runs"; evidence broken-tests
check "failed runs on GitHub Actions" 'grep -q "Failed runs on GitHub Actions since 2020-01-01" <<<"$OUT"'; rm "$FAKE_GH_DIR/failed-runs"
by_event() { # the titles that its filter leaves, of one run for each event
  jq -n '["push", "schedule", "workflow_dispatch", "pull_request", "pull_request_target", "issue_comment", "workflow_run"]
    | map({event: ., displayTitle: ("by " + .), createdAt: "t", workflowName: "CI", url: "u"})' |
    jq -r "$(sed -n "s/.*--jq '\(.*\)' > .*/\1/p" "$W/collect.sh")" | sed 's/.*  by \(.*\)  u$/\1/' | tr '\n' ' '
}
check "...but none that an outsider can start: a fork can have a branch of that name" 'grep -q -- "--json event," "$W/collect.sh" && [ "$(by_event)" = "push schedule workflow_dispatch " ]'
echo 'REQUIRED_FULL="types build"' >> "$ST/config.conf"; evidence broken-tests
check "gates that cannot run: said, not evidence" '[ "$RC" -eq 4 ] && [ -z "$OUT" ] && [ -n "$ERR" ]'

echo "== dead-code"
setup; mkdir -p src/a; echo "require('./used.js')" > src/a/main.js; echo x > src/a/used.js; echo "// orphan" > src/a/orphan.js; echo "main" > notes.txt; save files; evidence dead-code
check "the file that no other names, also when it names itself" '[ "$OUT" = src/a/orphan.js ]'

echo "== stale-docs"
printf 'See %b, %b and %b.\n' '\x60src/a/used.js\x60' '\x60src/a/orphan.js\x60' '\x60either/or\x60' > README.md; save docs; evidence stale-docs; check "paths that exist: nothing" 'nothing'
git rm -q src/a/orphan.js; git commit -qm gone; evidence stale-docs
check "a path that a commit removed, not any words with a slash" '[ "$(wc -l <<<"$OUT" | tr -d " ")" = 1 ] && grep -q "^README.md:1 names src/a/orphan.js, removed or renamed in" <<<"$OUT"'

echo "== duplicate-code"
evidence duplicate-code; check "none: nothing" 'nothing'
for i in $(seq 1 12); do echo "  const value_number_$i = compute(input_$i, 'some text');"; done > src/one.js; { echo "// other"; sed 's/^  /	/' src/one.js; } > src/two.js; save copy; evidence duplicate-code
check "one line for one copied part, whatever the spaces" '[ "$OUT" = "src/two.js:2 starts like src/one.js:1" ]'

echo "== missing-tests"
echo "// TODO: new" > src/new.js; save new; evidence missing-tests
check "changed files that no test names" 'grep -q "1 changes in 90 days, no test names it: src/new.js (1 lines)" <<<"$OUT" && ! grep -q "src/math.js\|package.json\|test/" <<<"$OUT"'

echo "== old-todos"
evidence old-todos; check "a new one: nothing" 'nothing'
echo "// FIXME: handle it" > src/old.js; git add -A; old -m old; evidence old-todos
check "an old one, with its age" '[ "$(wc -l <<<"$OUT" | tr -d " ")" = 1 ] && grep -q "^[0-9]* days  src/old.js:1:// FIXME: handle it" <<<"$OUT"'

echo "== forgotten-work"
git push -q origin main; git checkout -q -b left; echo x > x; git add -A; old -m left; git push -q origin left; git checkout -q main; git fetch -q; evidence forgotten-work
check "a branch that nobody finished" 'grep -q "^branch left, last commit 2020-01-01, no open pull request" <<<"$OUT" && ! grep -q "branch main\|branch HEAD" <<<"$OUT"'

echo "== what cannot look says what it needs"
evidence vulnerable-dependencies; check "vulnerable-dependencies without alerts" '[ "$RC" -eq 0 ] || { [ "$RC" -eq 4 ] && grep -q "Dependabot alerts" <<<"$ERR"; }'
evidence bundle-size; check "one that only the repository can fill in" '[ "$RC" -eq 4 ] && grep -q "write here:" <<<"$ERR"'

finish
