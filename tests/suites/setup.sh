#!/usr/bin/env bash
# weight: 60
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

echo "== factory init: data in the hub, worktrees apart, nothing in the repository"
setup
check "repository clean: no .factory, no ignore line" '[ -z "$(git status --porcelain)" ] && [ ! -e .factory ] && [ ! -e .gitignore ] && ! grep -q factory .git/info/exclude 2>/dev/null'
check "data folders in the hub under repos/<owner__repo>" 'for d in runs bugs history docs/specs docs/plans docs/bugs prompts settings templates; do [ -d "$ST/$d" ] || exit 1; done && [ "$(dirname "$ST")" = "$(cd "$FACTORY_HUB_DIR" && pwd -P)/repos" ]'
check "worktrees go under WORKTREE_ROOT/<owner__repo>" '[ -d "$WTD" ] && [ "$(basename "$WTD")" = "$(basename "$ST")" ] && [ "$(dirname "$WTD")" = "$(cd "$W/wt" && pwd -P)" ]'
check "config created, defaults commented out" 'grep -q "^# MAX_REVIEW=8" "$ST/config.conf" && grep -q "^TEST_FILES_CMD" "$ST/config.conf"'
check "config shows how to turn Codex on as reviewer, and where the code goes then" 'grep -q "^# REVIEWERS=\"codex\" .*OpenAI" "$ST/config.conf" && [ "$(grep -c "REVIEWERS=" "$ST/config.conf")" = 1 ]'
check "decisions log created" '[ -f "$ST/decisions.md" ]'
check "this checkout is registered" '[ "$(cat "$ST/checkout")" = "$(pwd -P)" ]'
check "terminal command copied to the hub" '[ -x "$FACTORY_HUB_DIR/bin/factory" ]'
check "labels created" 'grep -q "factory:fix-review" "$FAKE_GH_DIR/labels.log"'
(cd src && "${B}factory-gates" full > "$W/gates.txt" 2>&1)
check "factory gates runs the gates on your checkout, from any folder of it" 'grep -q "^FACTORY_GATES: level=full status=GREEN" "$W/gates.txt"'
"${B}factory-init" >/dev/null 2>&1
check "re-running is safe: config kept" 'grep -q "^TEST_FILES_CMD" "$ST/config.conf"'
run good
check "run works; the log names data and worktree folders" '[ "$RC" -eq 0 ] && grep -qF "data: $ST" <<<"$OUT" && grep -qF "worktrees: $WTD" <<<"$OUT"'
check "repository still clean after a run" '[ -z "$(git status --porcelain)" ]'

echo "== repository identity: one key per repository, one checkout per machine"
setup
REPO_REAL="$(pwd -P)"
check "ssh, scp, https and local remotes give owner__repo" '( . "$KIT_SRC/lib/common.sh"; [ "$(repo_key_of_url git@github.com:acme/app.git)" = acme__app ] && [ "$(repo_key_of_url https://github.com/acme/app)" = acme__app ] && [ "$(repo_key_of_url ssh://git@github.com/acme/app.git)" = acme__app ] && [ "$(repo_key_of_url /srv/git/acme/app.git)" = acme__app ] )'
check "found from a subdirectory" '(cd src && [ "$("${B}factory-status" --paths | jq -r .repo)" = "$REPO_REAL" ])'
git worktree add -q "$W/linked" -b linked-check
check "found from a linked worktree (Orca): the main checkout" '(cd "$W/linked" && [ "$("${B}factory-status" --paths | jq -r .repo)" = "$REPO_REAL" ] && "${B}factory-status" --check >/dev/null)'
git clone -q "$ORIGIN" "$W/clone2"
C2="$(cd "$W/clone2" && "${B}factory-status" --check 2>&1)"; C2_RC=$?
check "a second clone of the same repository is refused" '[ "$C2_RC" = 3 ] && grep -q "is registered at $REPO_REAL" <<<"$C2"'
check "commands refuse there too" '! (cd "$W/clone2" && FAKE_SCENARIO=good "${B}factory-run" --dry-run 1 >/dev/null 2>&1)'
(cd "$W/clone2" && "${B}factory-init" --relink >/dev/null 2>&1)
check "init --relink moves the registration" '[ "$(cat "$ST/checkout")" = "$(cd "$W/clone2" && pwd -P)" ] && ! "${B}factory-status" --check >/dev/null 2>&1'
"${B}factory-init" --relink >/dev/null 2>&1
check "and back" '"${B}factory-status" --check >/dev/null'
rm -rf "$W/clone2"; git -C "$W/clone2" status >/dev/null 2>&1 || true
git init -q "$W/noremote"
NR="$(cd "$W/noremote" && "${B}factory-status" --check 2>&1)"; NR_RC=$?
check "no origin remote: a clear error" '[ "$NR_RC" = 3 ] && grep -q "no usable .origin. remote" <<<"$NR"'
git init -q --bare "$W/other.git"; git clone -q "$W/other.git" "$W/fresh" 2>/dev/null
FR="$(cd "$W/fresh" && "${B}factory-status" --check 2>&1)"; FR_RC=$?
check "not set up yet: says to run /factory:init" '[ "$FR_RC" = 3 ] && grep -q "/factory:init" <<<"$FR"'
check "the runner refuses a repository that is not set up" '! (cd "$W/fresh" && "${B}factory-run" --dry-run 1 >/dev/null 2>&1)'

echo "== the terminal command finds the installed plugin"
setup
mkdir -p "$CLAUDE_CONFIG_DIR/plugins"
jq -n --arg p "$KIT_SRC" '{version: 2, plugins: {"factory@factory-kit": [{scope: "user", installPath: $p, version: "2.0.0"}]}}' > "$CLAUDE_CONFIG_DIR/plugins/installed_plugins.json"
TC="$("$FACTORY_HUB_DIR/bin/factory" status --paths 2>&1)"
check "factory <command> runs the installed plugin's factory-<command>" '[ "$(jq -r .kit <<<"$TC")" = "$(cd "$KIT_SRC" && pwd -P)" ]'
jq -n --arg p "$KIT_SRC" '{version: 2, plugins: {"factory@factory-template": [{scope: "user", installPath: $p, version: "1.3.0"}]}}' > "$CLAUDE_CONFIG_DIR/plugins/installed_plugins.json"
TC="$("$FACTORY_HUB_DIR/bin/factory" status --paths 2>&1)"
check "...also under the install id from before 2.0.0 (factory@factory-template)" '[ "$(jq -r .kit <<<"$TC")" = "$(cd "$KIT_SRC" && pwd -P)" ]'
"$FACTORY_HUB_DIR/bin/factory" > "$W/commands.txt" 2>&1
check "factory alone lists the commands" 'grep -q "^  run " "$W/commands.txt" && grep -q "^  init " "$W/commands.txt"'
rm "$CLAUDE_CONFIG_DIR/plugins/installed_plugins.json"
NO="$("$FACTORY_HUB_DIR/bin/factory" status 2>&1)"; NO_RC=$?
check "not installed: exit 3 with the install steps" '[ "$NO_RC" = 3 ] && grep -q "claude plugin install factory@factory-kit" <<<"$NO"'
check "FACTORY_KIT_DIR points it at a development clone" 'FACTORY_KIT_DIR="$KIT_SRC" "$FACTORY_HUB_DIR/bin/factory" status --check >/dev/null'
check "an unknown or odd command is refused" '! FACTORY_KIT_DIR="$KIT_SRC" "$FACTORY_HUB_DIR/bin/factory" "../x" >/dev/null 2>&1 && ! FACTORY_KIT_DIR="$KIT_SRC" "$FACTORY_HUB_DIR/bin/factory" nosuch >/dev/null 2>&1'

echo "== the repository is a plugin and its own marketplace"
PJ="$KIT_SRC/.claude-plugin/plugin.json"; MJ="$KIT_SRC/.claude-plugin/marketplace.json"
check "plugin.json: name factory, a semver version" 'jq -e ".name == \"factory\" and (.version | test(\"^[0-9]+\\\\.[0-9]+\\\\.[0-9]+$\"))" "$PJ" >/dev/null'
check "marketplace.json: factory-kit, one entry from the root" 'jq -e ".name == \"factory-kit\" and .owner.name != null and (.plugins | length) == 1 and .plugins[0].name == \"factory\" and .plugins[0].source == \"./\"" "$MJ" >/dev/null'
check "no hooks/hooks.json: the guard hook must not run in the user's own sessions" '[ ! -e "$KIT_SRC/hooks/hooks.json" ]'
check "plugin.json depends on superpowers from the official marketplace" 'jq -e ".dependencies | index(\"superpowers@claude-plugins-official\")" "$PJ" >/dev/null'
check "the marketplace allows that cross-marketplace dependency" 'jq -e ".allowCrossMarketplaceDependenciesOn | index(\"claude-plugins-official\")" "$MJ" >/dev/null'
check "the kit version comes from plugin.json" '( . "$KIT_SRC/lib/common.sh"; case "$(kit_version)" in "$(jq -r .version "$PJ")"*) exit 0 ;; *) exit 1 ;; esac )'

echo "== migrate an install from before the plugin"
setup
rm -rf "$ST"   # this repository has not been set up with the plugin yet
mkdir -p .factory/bin .factory/local/history .factory/local/runs/R1 .factory/local/prompts .factory/local/worktrees "$W/skills/factory-new" "$W/skills/mine"
printf '#!/bin/sh\n' > .factory/bin/factory-run; chmod +x .factory/bin/factory-run
printf 'TEST_FILES_CMD="node --test"\nUSE_CAFFEINATE=false\nNOTIFY=false\nMAX_REVIEW=7\n' > .factory/local/config.conf
printf '{"run_id":"R0"}\n{"run_id":"R1"}\n' > .factory/local/history/runs.jsonl
echo '{"run_id":"R1"}' > .factory/local/runs/R1/run.json
echo "OLD RULE" > .factory/local/prompts/feature-implement.md
echo "# decisions" > .factory/local/decisions.md
echo me__demo > .factory/local/hub-id; echo "$W/skills" > .factory/local/skills-dir
printf '/.factory/\n' >> "$(git rev-parse --git-common-dir)/info/exclude"
git worktree add -q .factory/local/worktrees/feat-5 -b factory/feat-5
mkdir -p "$FACTORY_HUB_DIR/repos/me__demo"; echo '{}' > "$FACTORY_HUB_DIR/repos/me__demo/meta.json"; echo '{}' > "$FACTORY_HUB_DIR/repos/me__demo/runs.jsonl"
printf 'old\n<!-- installed by factory-template -->\n' > "$W/skills/factory-new/SKILL.md"; echo mine > "$W/skills/mine/SKILL.md"
check "init without --migrate refuses and says how" '! "${B}factory-init" > "$W/m0.log" 2>&1 && grep -q "factory init --migrate" "$W/m0.log"'
check "the runner refuses until it is set up" '! FAKE_SCENARIO=good "${B}factory-run" --dry-run 1 >/dev/null 2>&1'
DRYM="$("${B}factory-init" --migrate --dry-run 2>&1)"
check "--dry-run shows the plan and changes nothing" 'grep -q "old kit .*old-installs/me__demo" <<<"$DRYM" && grep -q "worktree .*feat-5" <<<"$DRYM" && [ -d .factory/local ] && [ ! -f "$ST/config.conf" ]'
mkdir -p .factory/local/active; echo '{}' > .factory/local/active/3.json
check "refuses while an issue is marked as running" '! "${B}factory-init" --migrate >/dev/null 2>&1 && [ -d .factory/local ]'
rm -rf .factory/local/active
"${B}factory-init" --migrate > "$W/migrate.log" 2>&1; MRC=$?
check "migration succeeds" '[ "$MRC" = 0 ] && grep -q "migrated: 2 run(s)" "$W/migrate.log"'
check "config, history, runs, overrides and decisions are in the hub" 'grep -q "^MAX_REVIEW=7" "$ST/config.conf" && [ "$(wc -l < "$ST/history/runs.jsonl" | tr -d " ")" = 2 ] && [ -f "$ST/runs/R1/run.json" ] && grep -q "OLD RULE" "$ST/prompts/feature-implement.md" && [ -f "$ST/decisions.md" ]'
check "the old hub export is set aside" '[ -f "$FACTORY_HUB_DIR/repos/me__demo.v0-export/meta.json" ] && [ -d "$ST/history" ]'
check "the kept worktree moved under WORKTREE_ROOT, git knows it" '[ -d "$WTD/feat-5" ] && git worktree list | grep -q "$WTD/feat-5"'
check "the repository is clean: no .factory, no exclude line" '[ ! -e .factory ] && ! grep -qx "/.factory/" "$(git rev-parse --git-common-dir)/info/exclude" && [ -z "$(git status --porcelain)" ]'
check "the old kit is kept in the hub, out of the repository" '[ -f "$FACTORY_HUB_DIR/old-installs/me__demo/local/config.conf" ]'
check "marked old skills removed, the user's own kept" '[ ! -e "$W/skills/factory-new" ] && [ -f "$W/skills/mine/SKILL.md" ]'
check "set up afterwards: terminal command, checkout registered" '[ -x "$FACTORY_HUB_DIR/bin/factory" ] && "${B}factory-status" --check >/dev/null'
"${B}factory-init" --migrate > "$W/m2.log" 2>&1
check "running it again is a no-op" 'grep -q "nothing to migrate" "$W/m2.log" && [ "$(wc -l < "$ST/history/runs.jsonl" | tr -d " ")" = 2 ]'
run good
check "the factory runs after the migration" '[ "$RC" -eq 0 ] && [ "$(wc -l < "$ST/history/runs.jsonl" | tr -d " ")" = 3 ]'
check "prune --orphans points at the old kit and the old export" '"${B}factory-history" prune --orphans > "$W/orph.txt" 2>&1; grep -q "old kit .*old-installs/me__demo" "$W/orph.txt" && grep -q "old export" "$W/orph.txt"'
check "install.sh only says how to install the plugin" 'bash "$KIT_SRC/install.sh" | grep -q "claude plugin install factory@factory-kit"'

echo "== releases: version and changelog"
if command -v python3 >/dev/null 2>&1; then
  RR="$W/release-check"; mkdir -p "$RR/.claude-plugin" "$RR/tests/release"
  cp "$KIT_SRC/tests/release/release.py" "$RR/tests/release/"
  git -C "$RR" init -q
  rel_world() {  # VERSION, then the CHANGELOG body
    printf '{"name":"factory","version":"%s"}\n' "$1" > "$RR/.claude-plugin/plugin.json"
    printf '# Changelog\n\n%s\n' "$2" > "$RR/CHANGELOG.md"
  }
  REL="python3 $RR/tests/release/release.py"
  check "this repository's version and changelog agree" 'python3 "$KIT_SRC/tests/release/release.py" check >/dev/null'
  rel_world 1.1.0 "$(printf '## Unreleased\n\n- next\n\n## 1.1.0 - 2027-01-02\n\n- b\n\n## 1.0.0 - 2026-12-13\n\n- a\n\n## 0.x - 2026-12-12 to 2026-12-13\n\n- old')"
  check "release check: Unreleased on top, dated versions, the old 0.x section" '$REL check >/dev/null'
  check "release notes: the section of the version" '[ "$($REL notes 1.1.0)" = "- b" ] && ! $REL notes 9.9.9 2>/dev/null'
  rel_world 1.2.0 "$(printf '## 1.1.0 - 2027-01-02\n\n- b')"
  check "release check: a version without a dated section is refused" '! $REL check 2>"$W/rel.err" && grep -q "no dated section for it" "$W/rel.err"'
  rel_world 1.1.0 "$(printf '## 1.1.0 - unreleased\n\n- b')"
  check "release check: an undated heading is refused" '! $REL check 2>/dev/null'
  rel_world 1.1.0 "$(printf '## 1.1.0 - 2027-01-02\n\n## Unreleased\n\n- x')"
  check "release check: Unreleased below a release is refused" '! $REL check 2>"$W/rel.err" && grep -q "must be the first" "$W/rel.err"'
  rel_world 1.1.0 "$(printf '## 1.0.0 - 2026-12-13\n\n## 1.1.0 - 2027-01-02')"
  check "release check: versions out of order are refused" '! $REL check 2>"$W/rel.err" && grep -q "newest first" "$W/rel.err"'
  rel_world 1.1.0 "$(printf '## 1.1.0 - 2027-02-30\n\n- b')"
  check "release check: a date that does not exist is refused" '! $REL check 2>/dev/null'
  rel_world 1.0.0 "$(printf '## 1.0.0 - 2026-12-13\n\n- a')"
  git -C "$RR" -c user.email=t@t -c user.name=t commit -q --allow-empty -m x && git -C "$RR" tag factory--v1.1.0
  check "release check: a version older than the last tag is refused" '! $REL check 2>"$W/rel.err" && grep -q "older than the last release tag" "$W/rel.err"'
  check "release tagged: knows which versions have a tag" '$REL tagged 1.1.0 && ! $REL tagged 1.0.0'
fi

echo "== skills follow the Claude Code skill format"
SK="$KIT_SRC/skills"
check "exactly seven skills, named for /factory:<name>" '[ "$(ls "$SK" | LC_ALL=C sort | tr "\n" " ")" = "code-review improve init loop new run status " ]'
for d in "$SK"/*/; do
  n="$(basename "$d")"; f="$d/SKILL.md"
  fm="$(awk 'NR == 1 && $0 != "---" { exit 1 } NR > 1 && $0 == "---" { exit } NR > 1 { print }' "$f")"
  desc="$(sed -n 's/^description: //p' <<<"$fm")"
  check "$n: frontmatter on line 1, name matches folder (a-z, 0-9, -, max 64)" '[ -n "$fm" ] && [ "$(sed -n "s/^name: //p" <<<"$fm")" = "$n" ] && grep -Eq "^[a-z0-9-]{1,64}$" <<<"$n"'
  check "$n: description says what and when, under 1024 characters, no angle brackets" '[ -n "$desc" ] && [ "${#desc}" -le 1024 ] && grep -q "Use " <<<"$desc" && ! grep -q "[<>]" <<<"$desc"'
  check "$n: SKILL.md under 500 lines" '[ "$(wc -l < "$f")" -lt 500 ]'
  missing=""; for l in $(grep -o "](\([a-z0-9-]*\.md\))" "$f" | sed "s/^](//; s/)$//" | sort -u); do [ -f "$d/$l" ] || missing="$missing $l"; done
  check "$n: every linked file exists" '[ -z "$missing" ]'
  unlinked=""; for g in "$d"*.md; do b="$(basename "$g")"; [ "$b" = SKILL.md ] && continue; grep -q "]($b)" "$f" || unlinked="$unlinked $b"; done
  check "$n: every supporting file is linked from SKILL.md (one level deep)" '[ -z "$unlinked" ]'
  nested=""; for g in "$d"*.md; do b="$(basename "$g")"; [ "$b" = SKILL.md ] && continue; [ "$(head -n 1 "$g")" = "---" ] && nested="$nested $b"; [ "$(wc -l < "$g")" -le 100 ] || grep -q "^## Contents" "$g" || nested="$nested $b(no contents)"; done
  check "$n: supporting files are plain markdown; long ones start with contents" '[ -z "$nested" ]'
done
check "run, loop, code-review, improve and init are only started by the human; new and status may be suggested" 'for n in run loop code-review improve init; do grep -qx "disable-model-invocation: true" "$SK/$n/SKILL.md" || exit 1; done && ! grep -q "disable-model-invocation" "$SK/new/SKILL.md" "$SK/status/SKILL.md"'
check "skills call the scripts by name (the plugin puts bin/ on PATH), never .factory/bin" '! grep -rq "\.factory/bin/factory-" "$SK" && grep -q "factory-feature --spec" "$SK/new/feature.md" && grep -q "factory-batch start" "$SK/run/run.md" && grep -q "factory-status --check" "$SK/run/SKILL.md"'
check "skills name each other as /factory:<name>" '! grep -rqE "(^|[^a-zA-Z])/factory-(new|run|stats|status|review|code-review|improve|setup)\b" "$SK"'
check "no skill names a command that no longer exists (/factory:stats, /factory:review)" '! grep -rqE "/factory:(stats|review)([^a-z-]|$)" "$SK" "$KIT_SRC/bin" "$KIT_SRC/defaults.conf"'
check "run only runs: no progress or stop in it; status only reads" '! grep -qiE "^\| *.(progress|stop)" "$SK/run/SKILL.md" && ! grep -q "factory-batch stop" "$SK/run/run.md" "$SK/status/SKILL.md" && grep -q "factory-loop status" "$SK/status/SKILL.md" && ! grep -q "factory-stats" "$SK/status/SKILL.md" && grep -q "factory-stats" "$SK/improve/SKILL.md"'
check "every skill names /factory:init, none the old /factory:setup" '! grep -rq "factory:setup" "$SK" && grep -q "/factory:init" "$SK/run/SKILL.md"'
check "run: waits for questions, answers only with the human's words" 'grep -q "factory-batch wait --question" "$SK/run/run.md" && grep -q "factory-batch answer" "$SK/run/questions.md" && grep -qi "never answer" "$SK/run/questions.md"'
check "loop start keeps listening; stop does not depend on it" 'grep -q "factory-loop wait" "$SK/loop/SKILL.md" && grep -q "factory-batch answer" "$SK/loop/SKILL.md"'
check "status shows questions and stays read-only" 'grep -q "factory-batch questions" "$SK/status/SKILL.md" && ! grep -q "factory-batch answer" "$SK/status/SKILL.md"'
check "words go through a quoted heredoc, and the skills say what to do when it would end early" '(for f in run/questions.md loop/SKILL.md; do grep -q "file - <<'"'ANSWER'"'" "$SK/$f" && grep -q "another end word" "$SK/$f" || exit 1; done)'
check "loop: start and stop through factory-loop; run points to it for everything ready" 'grep -q "factory-loop start" "$SK/loop/SKILL.md" && grep -q "factory-loop stop --now" "$SK/loop/SKILL.md" && grep -q "/factory:loop start" "$SK/run/SKILL.md"'

echo "== SPEC_IN_PR=false + REMOTE_CLAIM=false: only the code change leaves the machine"
setup
printf 'SPEC_IN_PR=false\nREMOTE_CLAIM=false\n' >> $ST/config.conf
run good
git fetch -q origin
check "draft PR opened" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = "factory:awaiting-review" ]'
check "no docs commit, no claim commit" '! git log --format=%s origin/main..origin/factory/feat-1 | grep -Eq "^(factory: claim|docs\(factory\))"'
check "agents were pointed at the ignored context folder" 'grep -q ".factory-context/spec.md" "$FAKE_CLAUDE_DIR/implementer-1.prompt"'
check "PR body explains where the spec lives" 'grep -q "SPEC_IN_PR=false" "$FAKE_GH_DIR/prs/body.md"'

echo "== spec and plan kept out of git, in the data folder"
setup
cp docs/superpowers/specs/2026-12-12-mul-design.md $ST/docs/specs/local-design.md
cp docs/superpowers/plans/2026-12-12-mul.md $ST/docs/plans/local-plan.md
N="$(factory-feature --spec $ST/docs/specs/local-design.md --plan $ST/docs/plans/local-plan.md \
     --title "Add mul (local docs)" --done-when "test/mul.test.js passes" 2>/dev/null)"; N="${N##*/}"
check "issue created with PR-side path" 'jq -r --argjson n "$N" "map(select(.number==\$n))[0].body" "$FAKE_GH_DIR/issues.json" | grep -q "spec_path: docs/superpowers/specs/local-design.md"'
run good "$N"
check "run works" '[ "$RC" -eq 0 ]'

echo "== per-repo prompt override in the data folder"
setup
mkdir -p $ST/prompts
{ echo "REPO-SPECIFIC RULE: prefer pure functions."; cat "$KIT_SRC/prompts/feature-implement.md"; } > $ST/prompts/feature-implement.md
run good
check "override used" '[ "$RC" -eq 0 ] && grep -q "REPO-SPECIFIC RULE" "$FAKE_CLAUDE_DIR/implementer-1.prompt"'

echo "== guard: approved spec/plan context is read-only"
setup
CTX_RC="$(printf '%s' "{\"tool_name\":\"Write\",\"tool_input\":{\"file_path\":\"$PWD/.factory-context/spec.md\"}}" | FACTORY_RUN=1 FACTORY_WORKTREE="$PWD" FACTORY_BASE_SHA="$(git rev-parse HEAD)" bash "$KIT_SRC/hooks/guard.sh" >/dev/null 2>&1; echo $?)"
check "blocks writes to .factory-context" '[ "$CTX_RC" = 2 ]'

finish
