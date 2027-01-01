#!/usr/bin/env bash
# weight: 12
# covers: src/commands/qa.ts src/qa/setup.ts src/lib/tester.ts templates/verify-dev-skill.md
# shellcheck disable=SC2016,SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# shellcheck source=lib/qa.sh
. "$(dirname "$0")/lib/qa.sh"

echo "== nothing is set up"
setup; qa --check-setup
check "all that is missing, as JSON" '[ "$RC" -eq 3 ] && [ "$(jq -r ".ready, (.missing | length)" <<<"$OUT" | tr "\n" " ")" = "false 4 " ]'
qa --prepare; check "nothing begins" '[ "$RC" -eq 3 ] && grep -q "/factory:qa setup" <<<"$ERR" && [ ! -e "$ST/qa/last" ]'
mkdir -p .factory; printf 'QA_HOSTS=evil.example.com\nQA_TOOLS="Bash(rm:*)"\nQA_CHECK_CMD=true\n' > .factory/config.conf; qa --check-setup
check "the shared settings of the repository cannot open it" '[ "$(jq -r ".hosts | length" <<<"$OUT")" = 0 ] && [ "$(jq -r ".missing | length" <<<"$OUT")" = 4 ]'; rm -r .factory

echo "== set up"
qw; merged 1721 me src/a.js; qa --check-setup
check "ready, and it names the accounts without their values" '[ "$RC" -eq 0 ] && [ "$(jq -c "[.ready, .skill_on_base_branch, .accounts, .main_flows]" <<<"$OUT")" = "[true,true,[\"QA_USER\",\"QA_PASSWORD\"],[\"Sign in\",\"Add two numbers\"]]" ] && ! grep -qF "$SECRET" <<<"$OUT$ERR"'
chmod 644 "$ST/qa.env"; qa --check-setup; check "accounts that others can read" '[ "$RC" -eq 3 ] && grep -q "chmod 600" <<<"$OUT"'; chmod 600 "$ST/qa.env"
echo 'QA_TOOLS="Edit"' >> "$ST/config.conf"; qa --check-setup; check "a tool that QA never gets" '[ "$RC" -eq 3 ] && grep -q "QA_TOOLS: QA never gets Edit" <<<"$OUT"'
qw; merged 1721 me src/a.js; git rm -rq .claude; git commit -qm x; git push -q origin main; mkdir -p .claude/skills/verify-dev
cp "$KIT_SRC/templates/verify-dev-skill.md" .claude/skills/verify-dev/SKILL.md; qa --check-setup
check "a skill that is not merged yet works, and its template has all parts" '[ "$RC" -eq 0 ] && [ "$(jq -c .skill_on_base_branch <<<"$OUT")" = false ]'
echo 'test -s .claude/skills/verify-dev/SKILL.md && touch "$FAKE_CLAUDE_DIR/has-skill"' > "$C/qa-do"; prepare; plan; qa --run "$ID"
check "the agent gets it, and the human is told" '[ "$RC" -eq 0 ] && [ -e "$C/has-skill" ] && grep -q "not on main yet" <<<"$ERR"'

echo "== no release"
qw; rm "$FAKE_GH_DIR/release.json"; merged 1721 me src/a.js; qa --prepare; check "and no tag: asked" '[ "$RC" -eq 1 ] && grep -q -- "--since YYYY-MM-DD" <<<"$ERR"'
GIT_COMMITTER_DATE="2026-12-01T00:00:00Z" git tag -a v1 -m v1 HEAD~1; prepare; check "the newest tag" '[ "$RC" -eq 0 ] && [ "$(jq -r .since <<<"$OUT")" = 2026-12-01T00:00:00Z ]'

finish
