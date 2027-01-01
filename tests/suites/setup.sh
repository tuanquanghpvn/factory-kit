#!/usr/bin/env bash
# weight: 90
# covers: src/commands/init.ts src/lib/labels.ts src/lib/kit.ts src/lib/config.ts src/lib/io.ts src/lib/files.ts src/lib/main.ts src/boot.cjs src/package.json defaults.conf bin/factory bin/factory-init tests/release/** docs/** skills/** .claude-plugin/** .github/** README.md CHANGELOG.md CONTRIBUTING.md SECURITY.md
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
# The types gate passes only when lint runs beside it.
printf '%s\n' 'GATES_PARALLEL=true' "GATE_CMD_TYPES='for i in \$(seq 100); do [ -e \"$W/lint-ran\" ] && exit 0; sleep 0.1; done; exit 1'" "GATE_CMD_LINT='touch \"$W/lint-ran\"'" > "$W/par.conf"
cat "$W/par.conf" >> "$ST/config.conf"; "${B}factory-gates" full > "$W/gates.txt" 2>&1
check "GATES_PARALLEL: types, lint and tests at the same time, each shown whole, the same verdict line" 'grep -q "^FACTORY_GATES: level=full status=GREEN passed=3 failed=0 failing=none skipped=build" "$W/gates.txt" && [ "$(grep -c "^=== gate: " "$W/gates.txt")" = 4 ] && grep -q "^PASS  test" "$W/gates.txt"'
rm -f "$W/lint-ran"; sed -i.bak '/^GATES_PARALLEL=/d; /^GATE_CMD_TYPES=/d; /^GATE_CMD_LINT=/d' "$ST/config.conf"
"${B}factory-init" >/dev/null 2>&1
check "re-running is safe: config kept" 'grep -q "^TEST_FILES_CMD" "$ST/config.conf"'
run good
check "run works; the log names data and worktree folders" '[ "$RC" -eq 0 ] && grep -qF "data: $ST" <<<"$OUT" && grep -qF "worktrees: $WTD" <<<"$OUT"'
check "repository still clean after a run" '[ -z "$(git status --porcelain)" ]'

echo "== repository identity: one key per repository, one checkout per machine"
setup
REPO_REAL="$(pwd -P)"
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

echo "== labels with the names of an older version"
# named LABEL... : the repository has these and the labels that never had another name. ticked : a check of the loop -> STATE.
named() { printf 'factory:%s\n' ready-to-implement in-progress needs-info changes-requested feature bug "$@" > "$FAKE_GH_DIR/label-names"; }
names_now() { sed 's/^factory://' "$FAKE_GH_DIR/label-names" | grep -E 'review' | sort | paste -sd " " -; }
ticked() { "${B}factory-watch" tick >/dev/null 2>&1; STATE="$(jq -r '.repos[0].state' "$FACTORY_HUB_DIR/watch/last-tick.json")"; }
older() { setup; echo WATCH=true >> "$ST/config.conf"; named "$@"; gh issue edit 1 --remove-label factory:ready-to-implement --add-label factory:awaiting-review; }
pr_labels() { jq -r --argjson n "$1" 'map(select(.number == $n))[0].labels | map(.name) | join(",")' "$FAKE_GH_DIR/prs.json"; }
closed_pr() { add_pr 205 me false "" factory:review-requested; jq 'map(.state = "CLOSED")' "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"; }

older awaiting-review review-requested; add_pr 205 me false ""; run good --dry-run
check "a dry run renames nothing" '[ "$(names_now)" = "awaiting-review review-requested" ] && [ ! -e "$ST/labels-named" ]'
ticked
check "a check of the loop renames both, and what has one keeps it" '[ "$(names_now)" = "ai-review human-review" ] && [ "$(labels_of 1)" = factory:human-review ]'
check "no review starts because of it" '[ "$STATE" = idle ] && [ -z "$(ls "$ST/reviews" | grep watch-pr)" ]'
: > "$FAKE_GH_DIR/calls.log"; ticked
check "the next check does not ask again" '[ "$STATE" = idle ] && ! grep -q "^gh label" "$FAKE_GH_DIR/calls.log"'

older awaiting-review review-requested human-review ai-review; closed_pr; ticked
check "old and new both exist: the issue and the closed pull request get the new one" '[ "$(labels_of 1)" = factory:human-review ] && [ "$(pr_labels 205)" = factory:ai-review ]'
check "and the old labels are gone" '[ "$(names_now)" = "ai-review human-review" ] && [ "$(grep -c "^gh label delete" "$FAKE_GH_DIR/calls.log")" = 2 ]'

older awaiting-review review-requested; N2="$(new_feature "Second")"; echo "^label edit factory:review-requested" > "$FAKE_GH_DIR/refuse"; echo 1 > "$FAKE_GH_DIR/refuse-times"; ticked
check "GitHub refuses one name: nothing starts, and the check says why" '[ "$(names_now)" = "human-review review-requested" ] && grep -q "^could not start: .*new names of the labels" <<<"$STATE" && [ "$(labels_of "$N2")" = factory:ready-to-implement ] && [ ! -e "$ST/labels-named" ]'
gh issue edit "$N2" --remove-label factory:ready-to-implement; ticked
check "the next check finishes it" '[ "$(names_now)" = "ai-review human-review" ] && [ "$STATE" = idle ] && [ -e "$ST/labels-named" ]'
older awaiting-review review-requested human-review ai-review; echo "^issue edit 1 --remove-label" > "$FAKE_GH_DIR/refuse"; echo 1 > "$FAKE_GH_DIR/refuse-times"; ticked
check "GitHub refuses in the middle of a move: the old label stays" 'grep -q "awaiting-review" <<<"$(names_now)" && [ "$(labels_of 1)" = factory:awaiting-review,factory:human-review ]'
ticked; check "and the next check moves the rest" '[ "$(names_now)" = "ai-review human-review" ] && [ "$(labels_of 1)" = factory:human-review ]'

older awaiting-review review-requested; gh issue edit 1 --remove-label factory:awaiting-review --add-label factory:ready-to-implement; echo "^label" > "$FAKE_GH_DIR/refuse"; run good
check "a run that cannot rename says so in one line, and claims nothing" '[ "$RC" -eq 1 ] && [ "$(grep -c "new names" <<<"$OUT")" = 1 ] && [ "$(labels_of 1)" = factory:ready-to-implement ]'
b start --all; check "nor does a batch start" 'no "new names" && [ ! -e "$ST/batch/current" ]'
rm "$FAKE_GH_DIR/refuse"; run good
check "a run renames them before it reads the queue" '[ "$RC" -eq 0 ] && [ "$(names_now)" = "ai-review human-review" ] && [ "$(labels_of 1)" = factory:human-review ]'
older awaiting-review review-requested; b add 1
check "so does a batch command" '[ "$(names_now)" = "ai-review human-review" ]'

setup; echo WATCH=true >> "$ST/config.conf"; named; : > "$FAKE_GH_DIR/calls.log"; ticked
check "a repository with neither name: nothing is changed" '[ -z "$(names_now)" ] && ! grep -qE "^gh label (edit|create|delete)" "$FAKE_GH_DIR/calls.log"'

echo "== the terminal command finds the installed plugin"
setup
mkdir -p "$CLAUDE_CONFIG_DIR/plugins"
jq -n --arg p "$KIT_SRC" '{version: 2, plugins: {"factory@factory-kit": [{scope: "user", installPath: $p, version: "2.0.0"}]}}' > "$CLAUDE_CONFIG_DIR/plugins/installed_plugins.json"
TC="$("$FACTORY_HUB_DIR/bin/factory" status --paths 2>&1)"
check "factory <command> runs the installed plugin's factory-<command>" '[ "$(jq -r .kit <<<"$TC")" = "$(cd "$KIT_SRC" && pwd -P)" ]'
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
check "exactly eleven skills, named for /factory:<name>" '[ "$(ls "$SK" | LC_ALL=C sort | tr "\n" " ")" = "code-review desk explain improve init loop new qa routines run status " ]'
for d in "$SK"/*/; do
  n="$(basename "$d")"; f="$d/SKILL.md"
  fm="$(awk 'NR == 1 && $0 != "---" { exit 1 } NR > 1 && $0 == "---" { exit } NR > 1 { print }' "$f")"
  desc="$(sed -n 's/^description: //p' <<<"$fm")"
  check "$n: frontmatter on line 1, name matches folder (a-z, 0-9, -, max 64)" '[ -n "$fm" ] && [ "$(sed -n "s/^name: //p" <<<"$fm")" = "$n" ] && grep -Eq "^[a-z0-9-]{1,64}$" <<<"$n"'
  check "$n: description says what and when, under 1024 characters, no angle brackets" '[ -n "$desc" ] && [ "${#desc}" -le 1024 ] && grep -q "Use " <<<"$desc" && ! grep -q "[<>]" <<<"$desc"'
  check "$n: SKILL.md under 500 lines" '[ "$(wc -l < "$f")" -lt 500 ]'
  missing=""; for l in $(grep -o "](\([a-z0-9/-]*\.md\))" "$f" | sed "s/^](//; s/)$//" | sort -u); do [ -f "$d/$l" ] || missing="$missing $l"; done
  check "$n: every linked file exists" '[ -z "$missing" ]'
  unlinked=""; for g in "$d"*.md "$d"references/*.md; do [ -f "$g" ] || continue; b="${g#"$d"}"; [ "$b" = SKILL.md ] && continue; grep -q "](references/${b#references/})" "$f" || unlinked="$unlinked $b"; done
  check "$n: every supporting file is in references/ and linked from SKILL.md" '[ -z "$unlinked" ]'
  nested=""; for g in "$d"references/*.md; do [ -f "$g" ] || continue; b="$(basename "$g")"; [ "$(head -n 1 "$g")" = "---" ] && nested="$nested $b"; [ "$(wc -l < "$g")" -le 100 ] || grep -q "^## Contents" "$g" || nested="$nested $b(no contents)"; done
  check "$n: supporting files are plain markdown; long ones start with contents" '[ -z "$nested" ]'
done
check "run, loop, code-review, improve and init are only started by the human; new and status may be suggested" 'for n in run loop code-review improve init; do grep -qx "disable-model-invocation: true" "$SK/$n/SKILL.md" || exit 1; done && ! grep -q "disable-model-invocation" "$SK/new/SKILL.md" "$SK/status/SKILL.md"'
check "explain may be suggested, makes one local page and may not publish it" '! grep -q "disable-model-invocation" "$SK/explain/SKILL.md" && grep -q "Publish nothing" "$SK/explain/SKILL.md" && grep -q "factory-explain N --page FILE" "$SK/explain/SKILL.md" && ! sed -n "s/^allowed-tools: //p" "$SK/explain/SKILL.md" | grep -qE "comment|edit|gist|push|Bash\(gh \*|Artifact"'
CR="$SK/code-review/SKILL.md"; CRA="$(sed -n 's/^allowed-tools: //p' "$CR")"
check "code-review: prepares, reviews with the built-in /code-review at high effort, Codex beside it" 'grep -q "factory-code-review N --prepare" "$CR" && grep -q "factory-code-review --codex" "$CR" && grep -q "high N" "$CR" && grep -q " Skill" <<<"$CRA"'
check "code-review: posting is not allowed ahead of time, so Claude Code asks the human each time" '! grep -q "post" <<<"$CRA" && ! grep -q "Bash(factory-code-review \*)" <<<"$CRA" && ! grep -qw "Write" <<<"$CRA" && ! grep -q "gh " <<<"$CRA"'
check "code-review: every finding is explained and the human chooses; the label only when asked; else discard" 'grep -q -- "--post-review" "$CR" && grep -q -- "--changes-requested" "$CR" && grep -q -- "--discard" "$CR" && grep -q "AskUserQuestion" <<<"$CRA" && grep -qi "never post" "$CR"'
check "code-review: Codex failing never stops the review" 'grep -q "status=failed" "$CR" && grep -qi "go on with Claude" "$CR"'
check "skills call the scripts by name (the plugin puts bin/ on PATH), never .factory/bin" '! grep -rq "\.factory/bin/factory-" "$SK" && grep -q "factory-feature --spec" "$SK/new/references/feature.md" && grep -q "factory-batch start" "$SK/run/references/run.md" && grep -q "factory-status --check" "$SK/run/SKILL.md"'
check "skills name each other as /factory:<name>" '! grep -rqE "(^|[^a-zA-Z])/factory-(new|run|stats|status|review|code-review|improve|setup)\b" "$SK"'
check "no skill names a command that no longer exists (/factory:stats, /factory:review)" '! grep -rqE "/factory:(stats|review)([^a-z-]|$)" "$SK" "$KIT_SRC/bin" "$KIT_SRC/defaults.conf"'
check "run only runs: no progress or stop in it; status only reads" '! grep -qiE "^\| *.(progress|stop)" "$SK/run/SKILL.md" && ! grep -q "factory-batch stop" "$SK/run/references/run.md" "$SK/status/SKILL.md" && grep -q "factory-loop status" "$SK/status/SKILL.md" && ! grep -q "factory-stats" "$SK/status/SKILL.md" && grep -q "factory-stats" "$SK/improve/SKILL.md"'
check "every skill names /factory:init, none the old /factory:setup" '! grep -rq "factory:setup" "$SK" && grep -q "/factory:init" "$SK/run/SKILL.md"'
check "run: waits for questions, answers only with the human's words" 'grep -q "factory-batch wait --question" "$SK/run/references/run.md" && grep -q "factory-batch answer" "$SK/run/references/questions.md" && grep -qi "never answer" "$SK/run/references/questions.md"'
check "loop start makes the checks and keeps listening, in this session" 'grep -q "factory-loop run" "$SK/loop/SKILL.md" && grep -q "factory-loop wait --news" "$SK/loop/SKILL.md" && grep -q "^## Monitor" "$SK/loop/SKILL.md" && grep -q "factory-batch answer" "$SK/loop/SKILL.md"'
check "status shows questions and stays read-only" 'grep -q "factory-batch questions" "$SK/status/SKILL.md" && ! grep -q "factory-batch answer" "$SK/status/SKILL.md"'
check "words go through a quoted heredoc, and the skills say what to do when it would end early" '(for f in run/references/questions.md loop/SKILL.md; do grep -q "file - <<'"'ANSWER'"'" "$SK/$f" && grep -q "another end word" "$SK/$f" || exit 1; done)'
check "loop: start and stop through factory-loop; run points to it for everything ready" 'grep -q "factory-loop start" "$SK/loop/SKILL.md" && grep -q "factory-loop stop --now" "$SK/loop/SKILL.md" && grep -q "/factory:loop start" "$SK/run/SKILL.md"'

echo "== SPEC_IN_PR=false + REMOTE_CLAIM=false: only the code change leaves the machine"
setup
printf 'SPEC_IN_PR=false\nREMOTE_CLAIM=false\n' >> $ST/config.conf
run good
git fetch -q origin
check "draft PR opened" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = "factory:human-review" ]'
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
check "the parts that prompts share are put in" 'grep -q "do not merge, rebase or change branches" "$FAKE_CLAUDE_DIR/implementer-1.prompt" && ! grep -q "{{" "$FAKE_CLAUDE_DIR/implementer-1.prompt" "$FAKE_CLAUDE_DIR/verifier-1.prompt"'
check "every part that a prompt names exists, and every part is used" '[ "$(grep -rhoE "^\{\{> [a-z-]+\}\}$" "$KIT_SRC/prompts" | tr -d "{}> " | sort -u)" = "$(cd "$KIT_SRC/prompts/partials" && ls | sed "s/\.md$//" | sort)" ]'

echo "== guard: approved spec/plan context is read-only"
setup
CTX_RC="$(printf '%s' "{\"tool_name\":\"Write\",\"tool_input\":{\"file_path\":\"$PWD/.factory-context/spec.md\"}}" | FACTORY_RUN=1 FACTORY_WORKTREE="$PWD" FACTORY_BASE_SHA="$(git rev-parse HEAD)" bash "$KIT_SRC/hooks/guard.sh" >/dev/null 2>&1; echo $?)"
check "blocks writes to .factory-context" '[ "$CTX_RC" = 2 ]'

echo "== guard: git merge, not git merge-base"
guard_cmd() { jq -n -c --arg c "$1" '{tool_name: "Bash", tool_input: {command: $c}}' | FACTORY_RUN=1 bash "$KIT_SRC/hooks/guard.sh" >/dev/null 2>&1; }   # COMMAND
check "git merge-base only reads: allowed" 'guard_cmd "git merge-base HEAD origin/main" && guard_cmd "git diff \$(git merge-base HEAD main)"'
check "a merge stays blocked, also behind a merge-base" 'for c in "git merge" "git merge x" "git  merge --abort" "git merge-base a b && git merge x" "git merge-basement x" "git merge-file a b c"; do guard_cmd "$c"; [ $? -eq 2 ] || { echo "$c"; false; } || break; done'

echo "== the tests themselves"
setup
mkdir "$W/bin"; cat > "$W/bin/mkdir" <<'SH'
#!/usr/bin/env bash
# As the mkdir of uutils, but every time: who comes second is told that it made the folder.
case "$1" in -*) exec /bin/mkdir "$@" ;; esac
[ ! -e "$1" ] || exit 1
sleep 0.5; /bin/mkdir "$1" 2>/dev/null || [ -d "$1" ]
SH
chmod +x "$W/bin/mkdir"; P0="$PATH"; PATH="$W/bin:$PATH"; PIDS=""; LOST=0
for i in 1 2 3 4 5 6; do gh issue edit 1 --add-label "at-once-$i" 2>/dev/null & PIDS="$PIDS $!"; done
for p in $PIDS; do wait "$p" || LOST=$((LOST + 1)); done; PATH="$P0"
check "calls of the fake gh at the same time: none fails, none is lost" '[ "$LOST" -eq 0 ] && [ "$(labels_of 1 | tr "," "\n" | grep -c "^at-once-")" = 6 ] && [ ! -e "$FAKE_GH_DIR/.lock" ]'
long_text() { echo match; head -c 3000000 /dev/zero | tr "\0" x; }
check "a match early in a long text is a match" 'long_text 2>/dev/null | grep -q match'
check "...and also where it must not be there" '! { ! long_text 2>/dev/null | grep -q match; }'
# suite_of LINE : runs a suite of that one line in a copy of the tests -> RC, OUT, WHERE (its SUITE_TMP).
suite_of() { K="$(mktemp -d "$W/kit.XXXXXX")"; cp -R "$KIT_SRC/tests" "$K"; printf '%s\n' '. "$(dirname "$0")/../lib.sh"' "mkdir -p \"\$SUITE_TMP/world\"; echo \"\$SUITE_TMP\" > \"$K/where\"" "$1" finish > "$K/tests/suites/one.sh"; OUT="$(bash "$K/tests/run.sh" one 2>&1)"; RC=$?; WHERE="$(cat "$K/where")"; }
suite_of 'ok fine'; check "a suite that passed leaves nothing behind" '[ "$RC" -eq 0 ] && [ -n "$WHERE" ] && [ ! -e "$WHERE" ]'
suite_of 'bad broken'; check "one that failed keeps its worlds, and says where" '[ "$RC" -eq 1 ] && [ -d "$WHERE/world" ] && grep -qF "$WHERE" <<<"$OUT"'; [ -z "$WHERE" ] || rm -rf "$WHERE"
mkdir "$W/gone-gh"; echo 1 > "$W/gone-gh/.lock"; (sleep 1; rm -rf "$W/gone-gh") & FAKE_GH_DIR="$W/gone-gh" perl -e 'alarm 20; exec @ARGV' bash "$HERE/fake/gh" auth status >/dev/null 2>&1; RC=$?
check "the fake gh does not wait for a lock in a world that is gone" '[ "$RC" -eq 1 ]'
# changed_kit : a repository with the kit's sources and tests, whose origin/main is its only commit.
changed_kit() { K="$(mktemp -d "$W/kit.XXXXXX")"; cp -R "$KIT_SRC/src" "$KIT_SRC/tests" "$KIT_SRC/defaults.conf" "$K"
  git -C "$K" init -q -b main; git -C "$K" config user.email t@t; git -C "$K" config user.name t; keep_kit; git -C "$K" update-ref refs/remotes/origin/main HEAD; }
keep_kit() { git -C "$K" add -A; git -C "$K" commit -q -m kit; }
changed() { OUT="$(bash "$K/tests/run.sh" --changed "$@" --list 2>&1)"; RC=$?; }
names() { [ "$RC" -eq 0 ] && grep -qx routines <<<"$OUT" && grep -qx unit <<<"$OUT" && grep -qx smoke <<<"$OUT" && ! grep -qx pictures <<<"$OUT"; }
changed_kit; changed; check "run.sh --changed: nothing changed, nothing runs" '[ "$RC" -eq 0 ] && [ "$OUT" = "nothing changed since origin/main" ]'
echo "// x" >> "$K/src/routines/due.ts"; changed; check "a file that is not committed yet" names
keep_kit; changed; check "one that is" names
changed_kit; echo "// x" > "$K/src/routines/a new one.ts"; changed; check "one that git does not know yet" names
changed_kit; git -C "$K" rm -q src/routines/due.ts; changed; check "one that is gone" names
changed_kit; git -C "$K" mv src/routines/due.ts src/due.ts; changed; check "one that moved counts at its old place too" names
changed_kit; mkdir "$K/docs"; echo x > "$K/docs/a.md"; changed; check "only docs: no suite that runs the factory" '[ "$OUT" = setup ]'
changed_kit; echo x > "$K/src/orphan.zz"; changed; check "a file that no suite covers is named" 'grep -qx "no suite covers src/orphan.zz" <<<"$OUT"'
changed_kit; echo "# x" >> "$K/tests/lib.sh"; changed; check "shared test code: what was left out is named, and nobody is told to run everything" '[ "$RC" -eq 0 ] && grep -q "^not run, for lack of time: ." <<<"$OUT" && ! grep -q "run everything" <<<"$OUT"'
mkdir "$W/no-diff"; printf '#!/usr/bin/env bash\ncase " $* " in *" diff "*) exit 128 ;; esac\nexec "%s" "$@"\n' "$(command -v git)" > "$W/no-diff/git"; chmod +x "$W/no-diff/git"
changed_kit; P0="$PATH"; PATH="$W/no-diff:$PATH"; changed; PATH="$P0"; check "git cannot say what changed: refused, not taken for no change" '[ "$RC" -eq 2 ] && grep -q "could not tell" <<<"$OUT"'
changed no-such-ref; check "a base that is not there is refused, not taken for no change" '[ "$RC" -eq 2 ] && grep -q "no commit no-such-ref" <<<"$OUT"'
OUT="$(bash "$K/tests/run.sh" --changed --shard 1/2 2>&1)"; RC=$?; check "--changed does not go with --shard" '[ "$RC" -eq 2 ] && grep -q "goes with neither" <<<"$OUT"'
# Two whole runs, with a lock of their own: this suite may be part of a whole run.
K="$(mktemp -d "$W/kit.XXXXXX")"; cp -R "$KIT_SRC/tests" "$K"; rm "$K"/tests/suites/*.sh; export FACTORY_TESTS_LOCK="$K/lock"
printf '%s\n' ": > \"$K/ran\"" 'sleep 20 > /dev/null 2>&1 &' 'echo "1 passed, 0 failed"' > "$K/tests/suites/one.sh"
perl -MFcntl=:flock -e 'open F, ">>", "$ARGV[0]/lock"; flock F, LOCK_EX; open R, ">", "$ARGV[0]/held"; close R; for (1..300) { last if -e "$ARGV[0]/go"; select undef, undef, undef, 0.2 }' "$K" & HOLDER=$!
until_so '[ -e "$K/held" ]'; bash "$K/tests/run.sh" > "$K/out" 2>&1 & SECOND=$!
until_so 'grep -q "another whole run" "$K/out"'; check "a second whole run on the machine waits, and says so" '[ ! -e "$K/ran" ] && kill -0 "$SECOND"'
OUT="$(bash "$K/tests/run.sh" one 2>&1)"; RC=$?; check "a run of named suites does not wait" '[ "$RC" -eq 0 ] && [ -e "$K/ran" ]'; rm -f "$K/ran"
: > "$K/go"; wait "$HOLDER"; wait "$SECOND"; RC=$?; check "it runs when the first has ended" '[ "$RC" -eq 0 ] && [ -e "$K/ran" ]'
OUT="$(bash "$K/tests/run.sh" 2>&1)"; RC=$?; check "what a suite left running does not keep the lock" '[ "$RC" -eq 0 ] && ! grep -q "another whole run" <<<"$OUT"'
unset FACTORY_TESTS_LOCK

finish
