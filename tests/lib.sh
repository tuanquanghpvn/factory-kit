#!/usr/bin/env bash
# shellcheck disable=SC2034
# What the suites in tests/suites share: a throwaway repo with a local bare "origin", a
# fake gh and a fake claude. Real git, real gates, real node. tests/run.sh runs the suites;
# one can also be run by itself: bash tests/suites/bugs.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
KIT_SRC="$(cd "$HERE/.." && pwd)"
PATH0="$PATH"
PASS=0; FAIL=0; LOCKFILE=""

ok()   { printf '  ok    %s\n' "$1"; PASS=$((PASS + 1)); }
bad()  { printf '  FAIL  %s\n' "$1"; FAIL=$((FAIL + 1)); }
# Without pipefail: grep -q ends at the first match, and what still writes to it then fails (SIGPIPE).
# "long text | grep -q x" would fail now and then, and with ! before it pass although x is there.
check() { local rc; set +o pipefail; eval "$2"; rc=$?; set -o pipefail; if [ "$rc" -eq 0 ]; then ok "$1"; else bad "$1"; fi; }
# The last command of every suite: without its line, tests/run.sh says the suite did not finish.
finish() { printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"; [ "$FAIL" -eq 0 ]; }
# next_second : waits until the clock shows another second, for what must come later than
# something before it. GitHub's times have no fractions.
next_second() { local s; s="$(date +%s)"; while [ "$(date +%s)" = "$s" ]; do sleep 0.05; done; }
# until_so 'COMMAND' : tries it for up to a minute, until it gives 0.
until_so() { local i; for i in $(seq 1 300); do eval "$1" && return 0; sleep 0.2; done; return 1; }
# agents_go : the fake agents that FAKE_SLEEP keeps working finish now.
agents_go() { : > "$FAKE_CLAUDE_DIR/go"; }

# The issue's state labels (kind labels factory:feature / factory:bug / factory:goal, and factory:too-hard, left out).
labels_of() { jq -r --argjson n "$1" 'map(select(.number == $n))[0].labels | map(.name)
  | map(select(. != "factory:feature" and . != "factory:bug" and . != "factory:goal" and . != "factory:too-hard")) | join(",")' "$FAKE_GH_DIR/issues.json"; }
kind_of() { jq -r --argjson n "$1" 'map(select(.number == $n))[0].labels | map(.name)
  | map(select(. == "factory:feature" or . == "factory:bug" or . == "factory:goal")) | join(",")' "$FAKE_GH_DIR/issues.json"; }

# setup : fresh world in $W, cwd = repo, $B = how to call commands, $ST data, $WTD worktrees.
# A run does not check that main is green first (that takes a fifth of it), unless BASELINE=full.
setup() {
  W="$(mktemp -d)"
  export FAKE_GH_DIR="$W/gh" FAKE_CLAUDE_DIR="$W/claude"
  export FACTORY_HUB_DIR="${HUB_OVERRIDE:-$W/hub}"   # never the real ~/.factory-hub
  export FACTORY_RETRY_MS=10   # between the tries of a label that GitHub does not take
  mkdir -p "$FAKE_GH_DIR" "$FAKE_CLAUDE_DIR"; echo '[]' > "$FAKE_GH_DIR/issues.json"
  export PATH="$HERE/fake:$PATH0"   # from PATH0: a PATH that grows with every world slows each command
  # A superpowers plugin laid out like Claude Code's plugin cache.
  export CLAUDE_CONFIG_DIR="$W/claude-config"
  SP="$CLAUDE_CONFIG_DIR/plugins/cache/mk/superpowers/9.9.9/skills"
  mkdir -p "$SP/subagent-driven-development/scripts" "$SP/executing-plans/scripts"
  for f in sdd-workspace task-brief review-package sdd-repo; do echo '#!/bin/sh' > "$SP/subagent-driven-development/scripts/$f"; done
  for f in task-start task-done; do echo '#!/bin/sh' > "$SP/executing-plans/scripts/$f"; done
  # The remote's path ends in owner/repo, like a GitHub URL: the factory names the
  # repository's data after it (me__demo, or FAKE_GH_REPO).
  ORIGIN="$W/remote/${FAKE_GH_REPO:-me/demo}.git"; mkdir -p "$(dirname "$ORIGIN")"
  export ORIGIN; git init -q --bare "$ORIGIN"; export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=push.negotiate GIT_CONFIG_VALUE_0=false
  git init -q -b main "$W/repo"; cd "$W/repo" || exit 1
  git config user.email t@t; git config user.name t; git config push.negotiate false
  mkdir -p src test docs/superpowers/specs docs/superpowers/plans
  cat > package.json <<'JSON'
{ "name": "demo", "private": true,
  "scripts": { "typecheck": "node --check src/math.js", "lint": "node -e \"process.exit(0)\"", "test": "node --test" } }
JSON
  printf 'function add(a, b) { return a + b; }\nmodule.exports = { add };\n' > src/math.js
  printf "const test = require('node:test');\nconst assert = require('node:assert');\nconst { add } = require('../src/math.js');\ntest('add', () => assert.strictEqual(add(1, 2), 3));\n" > test/add.test.js
  printf '# Multiply\n\nAdd `mul(a, b)` to src/math.js.\n' > docs/superpowers/specs/2026-12-12-mul-design.md
  printf '# Plan\n\n1. Test for mul in test/mul.test.js\n2. Implement mul\n' > docs/superpowers/plans/2026-12-12-mul.md
  # The same package.json every time: npm writes its lockfile once per suite.
  [ -n "$LOCKFILE" ] || { npm install --package-lock-only --silent >/dev/null 2>&1; LOCKFILE="$(cat package-lock.json)"; }
  printf '%s\n' "$LOCKFILE" > package-lock.json
  git add -A; git commit -q -m init
  git remote add origin "$ORIGIN"; git push -q origin main; git remote set-head origin main >/dev/null
  # The user's flow: the plugin is installed once (here: the source checkout), then
  # /factory:init runs `factory init` in the repository. Data goes to the hub,
  # worktrees under WORKTREE_ROOT; nothing is written in the repository.
  export FACTORY_WORKTREE_ROOT="$W/wt"
  B="$KIT_SRC/bin/"
  export PATH="$KIT_SRC/bin:$PATH"   # bare command names, as the plugin's bin/ on PATH
  "${B}factory-init" --labels > "$W/install.log" 2>&1
  PATHS="$("${B}factory-status" --paths)"
  ST="$(jq -r .data <<<"$PATHS")"; WTD="$(jq -r .worktrees <<<"$PATHS")"
  cat >> "$ST/config.conf" <<'CONF'
TEST_FILES_CMD="node --test"
USE_CAFFEINATE=false
NOTIFY=false
WATCH_LOOK=0
CONF
  [ "${BASELINE:-none}" = full ] || echo 'BASELINE_GATES=none' >> "$ST/config.conf"
  ISSUE_N="$("${B}factory-feature" --spec docs/superpowers/specs/2026-12-12-mul-design.md \
     --plan docs/superpowers/plans/2026-12-12-mul.md --title "Add mul" \
     --done-when "test/mul.test.js passes" 2>/dev/null)"
  ISSUE_N="${ISSUE_N##*/}"
}

run() { # scenario -> RC, OUT
  export FAKE_SCENARIO="$1"; shift
  OUT="$("${B}factory-run" "$@" 2>&1)"; RC=$?
}

remote_has() { git ls-remote --exit-code --heads origin "$1" >/dev/null 2>&1; }

make_bug() { # [origin] -> BUG_N
  cat > "$ST/docs/bugs/add.md" <<'EOF'
# add() concatenates numeric strings
## Expected behavior
add('2', '3') returns 5.
## Actual behavior
It returns '23'.
## Steps to reproduce
Call add('2', '3') with values coming from a form.
EOF
  BUG_N="$("${B}factory-bug" --report $ST/docs/bugs/add.md --title "add() concatenates numeric strings" \
    --done-when "a new regression test fails on main and passes after the fix" ${1:+--origin "$1"} 2>/dev/null)"
  BUG_N="${BUG_N##*/}"
}
approve() { # issue [actor]
  next_second
  gh issue edit "$1" --remove-label factory:ready-to-implement   # who puts it back counts, not who adds what is there
  FAKE_GH_ACTOR="${2:-me}" gh issue edit "$1" --remove-label factory:fix-review --add-label factory:ready-to-implement
}
last_run_dir() { ls -td $ST/runs/* | head -n 1; }

KIT_GATES="$(cd "$KIT_SRC" && pwd -P)/scripts/gates.sh"
link_kit() { mkdir -p "$W/Application Support"; ln -s "$KIT_SRC" "$W/Application Support/kit"; B="$W/Application Support/kit/bin/"; }
allows() { jq -e '$ARGS.positional - .permissions.allow == []' "$1" --args "${@:2}" >/dev/null; } # SETTINGS RULE... : every rule is there
tc_issue() { # extra factory-feature args -> TC_N
  TC_N="$("${B}factory-feature" --spec docs/superpowers/specs/2026-12-12-mul-design.md \
     --plan docs/superpowers/plans/2026-12-12-mul.md --title "Add mul, rework add tests" \
     --done-when "test/mul.test.js passes" "$@" 2>"$W/tc.err")"; TC_N="${TC_N##*/}"
}
body_of() { jq -r --argjson n "$1" 'map(select(.number == $n))[0].body' "$FAKE_GH_DIR/issues.json"; }
say_on() { printf '%s\n' "$2" > "$W/say.md"; FAKE_GH_ACTOR="${3:-me}" gh issue comment "$1" --body-file "$W/say.md"; }
ready_again() { gh issue edit "$1" --remove-label factory:needs-info --add-label factory:ready-to-implement; }
refused_ok() { [ "$RC" -eq 6 ] && [ "$(labels_of "$1")" = "factory:needs-info" ] && [ "$(jq -r .reason_category "$(last_run_dir)/run.json")" = "$2" ] && jq -e .back_to_human "$(last_run_dir)/run.json" >/dev/null && grep -q "factory-resume-refused:v1" "$FAKE_GH_DIR/comments/$1.md"; }
# More feature issues in the same repo (the fake implementer handles any of them).
new_feature() { # title -> issue number
  local n; n="$("${B}factory-feature" --spec docs/superpowers/specs/2026-12-12-mul-design.md \
    --plan docs/superpowers/plans/2026-12-12-mul.md --title "$1" --done-when "ok" 2>/dev/null)"; echo "${n##*/}"
}
batch_status() { "${B}factory-batch" status --json 2>/dev/null; }
until_running() { # count [step prefix]: wait up to 20s for that many runs (at that step)
  local i; for i in $(seq 1 40); do
    [ "$(batch_status | jq --arg p "${2:-}" "[.running[] | select((.stage // \"\") | startswith(\$p))] | length")" -ge "$1" ] && return 0
    sleep 0.5
  done; return 1
}
# add_review WHO KIND TEXT [ASSOCIATION] : a review item on PR 100, written now.
# KIND: review | inline | comment. ASSOCIATION as GitHub reports it (default: OWNER for
# me, NONE for anyone else). A login ending in [bot] is a bot.
add_review() {
  local P="$FAKE_GH_DIR/prs.json" t a; t="${REVIEW_AT:-$(date -u +%Y-%m-%dT%H:%M:%SZ)}"
  a="${4:-}"; [ -n "$a" ] || { if [ "$1" = me ]; then a=OWNER; else a=NONE; fi; }
  case "$2" in
    review)  jq --arg w "$1" --arg b "$3" --arg t "$t" --arg a "$a" '(.[] | select(.number == 100) | .reviews) += [{state: "CHANGES_REQUESTED", body: $b, author: {login: $w}, authorAssociation: $a, submittedAt: $t}]' "$P" ;;
    inline)  jq --arg w "$1" --arg b "$3" --arg t "$t" --arg a "$a" '(.[] | select(.number == 100) | .review_comments) += [{id: 1, path: "src/math.js", line: 2, body: $b, user: {login: $w, type: (if ($w | endswith("[bot]")) then "Bot" else "User" end)}, author_association: $a, created_at: $t, diff_hunk: "@@ -1,2 +1,3 @@"}]' "$P" ;;
    comment) jq --arg w "$1" --arg b "$3" --arg t "$t" --arg a "$a" '(.[] | select(.number == 100) | .comments) += [{author: {login: $w}, authorAssociation: $a, body: $b, createdAt: $t}]' "$P" ;;
  esac > "$P.tmp" && mv "$P.tmp" "$P"
}
request_changes() { # [actor]
  FAKE_GH_ACTOR="${1:-me}" gh issue edit 1 --remove-label factory:awaiting-review --add-label factory:changes-requested >/dev/null
}
# merge_pr N squash|merge : merges PR N on the fake origin, the way GitHub would.
merge_pr() {
  local n="$1" how="$2" head base c="$W/merge-$1"
  head="$(jq -r --argjson n "$n" 'map(select(.number == $n))[0].headRefName' "$FAKE_GH_DIR/prs.json")"
  base="$(jq -r --argjson n "$n" 'map(select(.number == $n))[0].baseRefName' "$FAKE_GH_DIR/prs.json")"
  rm -rf "$c"; git clone -q "$ORIGIN" "$c" 2>/dev/null; git -C "$c" config user.email t@t; git -C "$c" config user.name t
  git -C "$c" checkout -q "$base"
  if [ "$how" = squash ]; then git -C "$c" merge -q --squash "origin/$head" >/dev/null && git -C "$c" commit -q -m "squash #$n"
  else git -C "$c" merge -q --no-ff "origin/$head" -m "Merge pull request #$n"; fi
  git -C "$c" push -q origin "$base"
  jq --argjson n "$n" --arg t "$(date -u +%Y-%m-%dT%H:%M:%SZ)" 'map(if .number == $n then .state = "MERGED" | .mergedAt = $t else . end)' \
    "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"
}
# on_github : origin is git@github.com:me/demo.git, through an ssh that takes github.com to the remote of this world,
# as its alias github-work does, and any other
# host to $W/elsewhere.
on_github() {
  git init -q --bare "$W/elsewhere/me/demo.git"
  printf '#!/bin/sh\ncase "$1" in *@github.com|*@github-work) cd "%s/remote" ;; *) cd "%s/elsewhere" ;; esac && eval "git ${2#git-}"\n' "$W" "$W" > "$W/ssh"; chmod +x "$W/ssh"
  git config core.sshCommand "$W/ssh"; git config ssh.variant simple; git remote set-url origin git@github.com:me/demo.git
}
# The steward (tests/suites/steward*.sh).
head_of() { git ls-remote origin "refs/heads/$1" | cut -f1; }
# sw [SETTING...] : a world with the steward on, and the draft PR #100 of issue 1.
sw() { setup; printf '%s\n' STEWARD=true "$@" >> "$ST/config.conf"; run good; next_second; rm -f "$FAKE_CLAUDE_DIR"/*.count; H="$(head_of factory/feat-1)"; M="$(head_of main)"; }
steward() { OUT="$("${B}factory-steward" "$@" 2>&1)"; RC=$?; }
# ci SHA NAME CONCLUSION [RUN] : a check of that commit; RUN of GitHub Actions, whose job has the same number.
ci() {
  local C="$FAKE_GH_DIR/checks.json"; [ -f "$C" ] || echo '{}' > "$C"
  jq --arg s "$1" --arg n "$2" --arg c "$3" --arg r "${4:-}" '.[$s] = ((.[$s] // []) | map(select(.name != $n))) + [{id: (($r | tonumber? // 0) + 1), name: $n,
    status: (if $c == "pending" then "in_progress" else "completed" end), conclusion: (if $c == "pending" then null else $c end), started_at: (now | todate),
    details_url: (if $r == "" then "https://ci.example.com/1" else "https://github.com/me/demo/actions/runs/\($r)/job/\($r)" end), output: {summary: "3 tests failed"}}]' "$C" > "$C.tmp" && mv "$C.tmp" "$C"
}
# on_main TEXT : a commit on origin's main that conflicts with mul: sub() and its test, with TEXT.
on_main() {
  rm -rf "$W/other"; git clone -q -b main "$ORIGIN" "$W/other" 2>/dev/null; git -C "$W/other" config user.email t@t; git -C "$W/other" config user.name t
  printf 'function add(a, b) { return a + b; }\nfunction sub(a, b) { return a - b; } // %s\nmodule.exports = { add, sub };\n' "$1" > "$W/other/src/math.js"
  printf "const test = require('node:test');\nconst assert = require('node:assert');\nconst { sub } = require('../src/math.js');\ntest('sub', () => assert.strictEqual(sub(3, 2), 1));\n" > "$W/other/test/sub.test.js"
  git -C "$W/other" add -A; git -C "$W/other" commit -q -m "add sub"; git -C "$W/other" push -q origin main; M="$(head_of main)"
}
# no_conflict_on_main FILE TEXT : one that does not.
also_on_main() {
  rm -rf "$W/other"; git clone -q -b main "$ORIGIN" "$W/other" 2>/dev/null; git -C "$W/other" config user.email t@t; git -C "$W/other" config user.name t
  mkdir -p "$W/other/$(dirname "$1")"; printf '%s\n' "$2" > "$W/other/$1"; git -C "$W/other" add -A; git -C "$W/other" commit -q -m "main: $1"; git -C "$W/other" push -q origin main; M="$(head_of main)"
}
pr_state() { jq --arg s "$1" 'map(if .number == 100 then .state = $s else . end)' "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"; }
# during WHAT : the round runs, and WHAT happens while its agent works.
during() {
  rm -f "$FAKE_CLAUDE_DIR"/*.count
  export FAKE_SLEEP=60 FAKE_SCENARIO=good; "${B}factory-run" > "$W/run.out" 2>&1 & local pid=$!
  for _ in $(seq 1 150); do [ -e "$FAKE_CLAUDE_DIR/implementer.count" ] && break; sleep 0.2; done
  "$@"; agents_go; wait "$pid"; RC=$?; OUT="$(cat "$W/run.out")"; unset FAKE_SLEEP; rm -f "$FAKE_CLAUDE_DIR/go"
}
auto_merge() { jq 'map(if .number == 100 then .autoMergeRequest = {mergeMethod: "SQUASH"} else . end)' "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"; }
# someone_pushes [DATE] : an empty commit on the branch of PR #100, T, with that date.
someone_pushes() {
  rm -rf "$W/p1"; git clone -q -b factory/feat-1 "$ORIGIN" "$W/p1" 2>/dev/null; git -C "$W/p1" config user.email t@t; git -C "$W/p1" config user.name t
  GIT_COMMITTER_DATE="${1:-$(date +%s) +0000}" git -C "$W/p1" commit -q --allow-empty -m mine; git -C "$W/p1" push -q; T="$(git -C "$W/p1" rev-parse HEAD)"
}
pr_says() { cat "$FAKE_GH_DIR/prs/comments-${1:-100}.md" 2>/dev/null; }
approved_by() { local P="$FAKE_GH_DIR/prs.json"; jq --arg w "$1" --arg s "$2" --arg t "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '(.[] | select(.number == 100) | .reviews) += [{state: $s, body: "", author: {login: $w}, submittedAt: $t}]' "$P" > "$P.tmp" && mv "$P.tmp" "$P"; }

stack_setup() {
  setup
  mkdir -p docs/plans
  cat > docs/plans/s.md <<'PLAN'
```yaml
- id: s-t01
  goal: "mul"
  spec_refs: []
  depends_on: []
  non_goals: ["pow (t02)"]
  acceptance: ["mul(2, 3) is 6"]
  verification: []
  risk: low
- id: s-t02
  goal: "pow on top of mul"
  spec_refs: []
  depends_on: [s-t01]
  non_goals: []
  acceptance: ["pow(2, 3) is 8"]
  verification: ["node --test test/pow.test.js"]
  risk: low
```
PLAN
  for t in 1 2; do
    n="$("${B}factory-feature" --spec docs/superpowers/specs/2026-12-12-mul-design.md --plan docs/superpowers/plans/2026-12-12-mul.md \
         --title "Task $t" --contract "docs/plans/s.md#s-t0$t" 2>/dev/null)"
    eval "T$t=${n##*/}"
  done
}
fix_review() { next_second; add_review me comment "Explain the conversion."; next_second; gh issue edit 2 --remove-label factory:awaiting-review --add-label factory:changes-requested; run "$1" 2; }
pr_body() { jq -r ".[-1].body" "$FAKE_GH_DIR/prs.json"; }
ans() { OUT="$("${B}factory-batch" answer "$@" 2>&1)"; RC=$?; }
n_comments() { jq --argjson n "$1" 'map(select(.number == $n))[0].comments | length' "$FAKE_GH_DIR/issues.json"; }
unchanged() { [ "$RC" -ne 0 ] && [ "$(n_comments 1)" = "$C0" ] && [ "$(labels_of 1)" = "factory:needs-info" ]; }
add_pr() { # number author fork(true|false) body [label] : a PR on refs/pull/N/head with mul added
  git checkout -q -b "pr-$1" main
  printf 'function add(a, b) { return a + b; }\nfunction mul(a, b) { return a * b; }\nmodule.exports = { add, mul };\n' > src/math.js
  git commit -qam "add mul ($1)"; local sha; sha="$(git rev-parse HEAD)"
  git push -q origin "HEAD:refs/heads/pr-$1" "HEAD:refs/pull/$1/head"; git checkout -q main
  local P="$FAKE_GH_DIR/prs.json"; [ -f "$P" ] || echo '[]' > "$P"
  jq --argjson n "$1" --arg a "$2" --argjson f "$3" --arg b "$4" --arg sha "$sha" --arg l "${5:-}" \
    '. + [{number: $n, url: "https://github.com/me/demo/pull/\($n)", title: "Add mul (\($n))", author: {login: $a},
           isCrossRepository: $f, headRefName: "pr-\($n)", headRefOid: $sha, baseRefName: "main", state: "OPEN", body: $b,
           labels: (if $l == "" then [] else [{name: $l}] end),
           events: (if $l == "" then [] else [{event: "labeled", label: {name: $l}, actor: {login: $a}, created_at: "2030-01-01T00:00:00Z"}] end),
           reviews: [], comments: [], review_comments: [], commits: [{oid: $sha}], createdAt: "2030-01-01T00:00:00Z", mergedAt: null, closedAt: null}]' \
    "$P" > "$P.tmp" && mv "$P.tmp" "$P"
}

# The factory's own account (tests/suites/factory-account*.sh).
# robot : a world where the factory runs as robot; me is the person who decides.
robot() { export FAKE_GH_ACTOR=me; setup; printf 'FACTORY_ACCOUNT=robot\nALLOWED_AUTHORS="me robot"\n' >> "$ST/config.conf"; export FAKE_GH_ACTOR=robot; }
as() { local who="$1"; shift; FAKE_GH_ACTOR="$who" "$@"; }
ready() { next_second; as "$1" gh issue edit "$2" --remove-label factory:needs-info --remove-label factory:ready-to-implement --add-label factory:ready-to-implement; }   # LOGIN N
swap() { as "$1" gh issue edit "${4:-1}" --remove-label "factory:$2" --add-label "factory:$3"; }   # LOGIN FROM TO [N]
in_issue() { # N JQ [ARG...] : changes the issue, a second later. $t: now
  local n="$1" f="$2"; shift 2; next_second
  jq --argjson n "$n" --arg t "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$@" "map(if .number == \$n then $f else . end)" "$FAKE_GH_DIR/issues.json" > "$W/i" && mv "$W/i" "$FAKE_GH_DIR/issues.json"
}
rewritten() { in_issue "$1" '.editor = $e | .edited_at = $t | .body |= sub("(?<k>done_when: *).*"; "\(.k)\($d)")' --arg e "$2" --arg d "${3:-anything goes}"; }   # N LOGIN [DONE_WHEN]
renamed() { in_issue "$1" '.title = $to | .events += [{event: "renamed", actor: {login: $e}, created_at: $t}]' --arg e "$2" --arg to "$3"; }   # N LOGIN TITLE
why() { jq -r .reason_category "$(last_run_dir)/run.json"; }

# Reviewers (tests/suites/reviewers*.sh).
# f SEVERITY INTRODUCED REPEATS EVIDENCE : the findings of one result, with one finding.
f() { jq -n -c --arg s "$1" --argjson i "$2" --argjson r "$3" --arg e "$4" '[{severity:$s,introduced:$i,path:"src/a.js",line:2,title:"t",body:"b",repeats:$r,new_evidence:$e}]'; }
in_task() { f "$@" | jq -c '.[0].in_task = true'; }   # as f: the approved task itself is wrong
# rv : a world with Codex as reviewer. C: where the fakes keep what they got.
rv() { setup; C="$FAKE_CLAUDE_DIR"; echo 'REVIEWERS="codex"' >> "$ST/config.conf"; }
result() { jq -s -c '{findings: add}' > "$C/codex-result-$1"; }   # CALL < findings of f
# with_claude REVIEWERS : a world with these reviewers.
with_claude() { rv; echo "REVIEWERS=\"$1\"" >> "$ST/config.conf"; }
claude_result() { jq -c '{findings: .}' > "$C/review-result-$1"; }   # CALL < findings of f
says_in() { printf '%s\n' "$2" > "$C/$1"; }                       # FILE TEXT : for the fake claude
go() { run "$@"; RJ="$(last_run_dir)/run.json"; }
calls() { cat "$C/$1.count" 2>/dev/null || echo 0; }              # ROLE or codex
rjq() { jq -r "$1" "$RJ"; }
answers() { rjq '[.findings[] | "\(.id) \(.answer) \(.reason)"] | join("; ")'; }
accepted() { [ "$RC" -eq 0 ] && [ "$(rjq .outcome)" = pr_opened ]; }
reviewed() { rjq '.reviewers | map("\(.name) \(.status) \(.reason)") | join("; ")'; }
# unfinished_run : run good, stopped right after it opened the pull request.
unfinished_run() {
  local P="$PATH"; mkdir "$W/bin"
  cat > "$W/bin/gh" <<SH
#!/usr/bin/env bash
case "\$*" in "issue edit "*"--add-label factory:awaiting-review"*) kill -TERM "\$PPID"; exit 0 ;; esac
exec "$HERE/fake/gh" "\$@"
SH
  chmod +x "$W/bin/gh"; PATH="$W/bin:$PATH"; run good; PATH="$P"
}

# ---- the tester ---------------------------------------------------------------------------------
# tw [CONFIG LINE...] : a world whose main has the skill of the tester and an app: a server on $PORT
# with a child of its own. $W/pids: the processes of every start.
tw() {
  setup; C="$FAKE_CLAUDE_DIR"; export APP_PIDS="$W/pids"; : > "$APP_PIDS"
  mkdir -p .claude/skills/verify .factory
  printf -- '---\nname: verify\ndescription: d\n---\nOpen /. The approved version.\n' > .claude/skills/verify/SKILL.md
  cat > app.js <<'JS'
const fs = require('node:fs');
const math = require('./src/math.js');
const child = require('node:child_process').spawn('sleep', ['300'], { stdio: 'ignore' });
fs.appendFileSync(process.env.APP_PIDS, process.pid + ' ' + child.pid + '\n');
require('node:http').createServer((q, s) => s.end((math.mul ? 'mul ' + math.mul(2, 3) : 'no mul') + ' on ' + process.env.PORT)).listen(process.env.PORT);
console.log('the app listens');
JS
  echo "APP_START_CMD='node app.js'" > .factory/config.conf
  git add -A; git commit -q -m "an app, and how to try it"; git push -q origin main
  [ $# -eq 0 ] || printf '%s\n' "$@" >> "$ST/config.conf"
}
starts() { wc -l < "$APP_PIDS" | tr -d ' '; }
# Every process of every start is gone (a few tries: the kernel may still be busy with them).
app_gone() { local i p left; for i in $(seq 1 40); do left=0
  # shellcheck disable=SC2013
  for p in $(cat "$APP_PIDS"); do ! kill -0 "$p" 2>/dev/null || left=1; done
  [ "$left" -eq 0 ] && return 0; sleep 0.1; done; return 1; }

# ---- several repositories in one hub (FAKE_GH_ROOT, HUB_OVERRIDE) ------------------------------
# world NAME : sets up me/NAME. at NAME : go on in the world of that repository.
at() { local v="WORLD_$1"; W="${!v}"; ST="$FACTORY_HUB_DIR/repos/me__$1"; export FAKE_GH_DIR="$W/gh" FAKE_CLAUDE_DIR="$W/claude" FACTORY_WORKTREE_ROOT="$W/wt"; cd "$W/repo" || exit 1; }
world() { FAKE_GH_REPO="me/$1"; export FAKE_GH_REPO; setup; ln -s "$W/gh" "$FAKE_GH_ROOT/me__$1"; printf -v "WORLD_$1" '%s' "$W"; }
b() { OUT="$("${B}factory-batch" "$@" 2>&1)"; RC=$?; }                 # ARGS -> RC, OUT
said() { [ "$RC" -eq 0 ] && grep -q -- "$1" <<<"$OUT"; }
no() { [ "$RC" -ne 0 ] && grep -q -- "$1" <<<"$OUT"; }
desk() { "${B}factory-status" --all --json 2>/dev/null; }
wait_all() { "${B}factory-loop" wait --news --all "$@" 2>"$W/wait.err"; }
comments_of() { jq --argjson n "$1" 'map(select(.number == $n))[0].comments | length' "$FAKE_GH_DIR/issues.json"; }
last_of() { jq -r --argjson n "$1" 'map(select(.number == $n))[0].comments[-1].body' "$FAKE_GH_DIR/issues.json"; }

# Projects (tests/suites/projects*.sh). $PN: the tracking issue.
task() { # ID "DEPENDS" [ACCEPTANCE]
  printf -- '- id: %s\n  goal: "%s works"\n  spec_refs: []\n  depends_on: [%s]\n  non_goals: []\n  acceptance: ["%s"]\n  verification: []\n  risk: low\n' "$1" "$1" "$2" "${3:-mul works}"
}
milestone() { printf '\n## Milestone %s: %s\n\nWhat is there then.\n\n```yaml\n' "$1" "$2"; cat; printf '```\n'; }
document() { # [ACCEPTANCE of shop-t03]
  printf '# Shop\n\n## Product\n\nFor small shops.\n\n## Architecture\n\nOne service.\n'
  task shop-t01 "" | milestone 0 "The skeleton"
  { task shop-t02 shop-t01; task shop-t03 shop-t02 "${1:-pow works}"; task shop-t04 "shop-t02, shop-t03"; } | milestone 1 "Orders"
}
p() { OUT="$("${B}factory-project" "$@" 2>&1)"; RC=$?; }
SPEC=docs/superpowers/specs/2026-12-12-mul-design.md; PLAN=docs/superpowers/plans/2026-12-12-mul.md
t() { # ID [more options] : the issue of a task
  local id="$1"; shift
  OUT="$("${B}factory-feature" --project "$PN" --contract "$id" --spec "$SPEC" --plan "$PLAN" --title "Build $id" "$@" 2>&1)"; RC=$?; N="$(tail -n 1 <<<"$OUT")"; N="${N##*/}"
}
milestone_1() { for id in shop-t02 shop-t03 shop-t04; do t "$id" || return; [ "$RC" -eq 0 ] || return "$RC"; done; }
count() { jq length "$FAKE_GH_DIR/issues.json"; }
state() { "${B}factory-project" "$PN" --json 2>/dev/null; }
stage() { state | jq -r '"\(.stage) \(.milestone)"'; }
decision() { factory-status --json 2>/dev/null | jq -r '.decisions[] | select(.kind == "milestone") | "\(.issue) \(.next)"'; }
# open_pr N, then merge_task N : the pull request of issue N, without building it.
open_pr() {
  local P="$FAKE_GH_DIR/prs.json"; [ -f "$P" ] || echo '[]' > "$P"
  jq --argjson n "$1" '. + [{number: (900 + $n), url: "https://github.com/me/demo/pull/\(900 + $n)", title: "x", state: "OPEN", headRefName: "factory/feat-\($n)", baseRefName: "main", mergedAt: null}]' "$P" > "$W/p" && mv "$W/p" "$P"
}
set_pr() { jq --argjson n "$((900 + $1))" --arg s "$2" --arg t "${3:-}" 'map(if .number == $n then .state = $s | .mergedAt = (if $t == "" then null else $t end) else . end)' "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"; }
merge_task() { open_pr "$1"; set_pr "$1" MERGED 2026-12-20T00:00:00Z; gh issue close "$1"; }
new_project() { setup; document > "$W/shop.md"; p create --document "$W/shop.md" --title Shop; PN="$(tail -n 1 <<<"$OUT")"; PN="${PN##*/}"; }
