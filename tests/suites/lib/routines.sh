# shellcheck shell=bash disable=SC2016,SC2034,SC2154
# What the suites routines and routines-triage share.
# routine NAME [KIND] [MORE] : a routine of the repository whose evidence is $W/evidence.
routine() {
  mkdir -p .factory/routines
  printf -- '---\nschedule: daily 6:00\ncollect: cat "$EVIDENCE"\nkind: %s\nmax_open_issues: 2\nmax_cost: 0.75\n%b---\nLook at the sums.\n' "${2:-bug}" "${3:-}" > ".factory/routines/$1.md"
}
# world : a repository with the routine "sums" and something to find.
world() { setup; C="$FAKE_CLAUDE_DIR"; export EVIDENCE="$W/evidence" FAKE_SCENARIO=good; echo "add('2', '3') gives 23" > "$EVIDENCE"; routine sums; found "$(bug_of add-strings "add() joins strings")"; }
bug_of() { jq -n --arg k "$1" --arg t "$2" --argjson s "${3:-false}" '{key: $k, title: $t, overview: "Sums are wrong.", expected: "Returns 5.", actual: "Returns 23.", steps: "Call it.", evidence: "src/math.js:1", done_when: "a test shows it", security: $s}'; }
# big_bug N : one whose parts have N characters of three bytes each.
big_bug() { bug_of big Big | jq --argjson n "$1" '("あ" * $n) as $t | . + {expected: $t, actual: $t, steps: $t, evidence: $t, scope: $t}'; }
feature_of() { jq -n --arg k "$1" --arg t "$2" '{key: $k, title: $t, overview: "Less code.", problem: "p", proposal: "q", evidence: "e", security: false}'; }
found() { jq -s . <<<"$*" > "$C/routine-reply"; }
rt() { OUT="$("${B}factory-routines" "$@" 2>&1 </dev/null)"; RC=$?; }
issues_of() { jq -r 'map(select([.labels[].name] | index("factory:proposed"))) | length' "$FAKE_GH_DIR/issues.json"; }
last_look() { cat "$(ls -td "$ST"/routines/runs/*/ | head -n 1)run.json"; }
outcome() { last_look | jq -r .outcome; }
fates() { last_look | jq -r '.proposals | map(.fate) | join(",")'; }
asked() { cat "$C/routine.count" 2>/dev/null || echo 0; }
