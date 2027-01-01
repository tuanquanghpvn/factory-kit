# shellcheck shell=bash disable=SC2034,SC2016,SC2154
# What the suites qa, qa-continue, qa-failed and qa-setup share: a world with a DEV that QA is set up for.
SECRET='p@ss/w+rd-77'
# qw [SETTING...] : DEV is up while $W/dev-up is there.
qw() {
  setup; C="$FAKE_CLAUDE_DIR"; export FAKE_SCENARIO=good; touch "$W/dev-up"
  echo '{"published_at": "2026-12-20T00:00:00Z"}' > "$FAKE_GH_DIR/release.json"
  printf '%s\n' 'QA_HOSTS="dev.example.com"' 'QA_TOOLS="Bash(curl:*) mcp__pw"' "QA_CHECK_CMD=\"test -e '$W/dev-up' || { echo no answer; false; }\"" "$@" >> "$ST/config.conf"
  (umask 077; printf 'QA_USER=agent@example.com\nQA_PASSWORD=%s\n' "$SECRET" > "$ST/qa.env")
  mkdir -p .claude/skills/verify-dev; printf -- '---\nname: verify-dev\n---\n# DEV\n\n## Main flows\n\n1. Sign in\n2. Add two numbers\n' > .claude/skills/verify-dev/SKILL.md
  git add -A; git commit -q -m "how to use DEV"; git push -q origin main
}
# merged N AUTHOR FILE [BODY [BRANCH]] : a pull request that changed FILE, merged on December N-1700 as one commit.
merged() {
  local P="$FAKE_GH_DIR/prs.json" sha; [ -f "$P" ] || echo '[]' > "$P"
  echo "// #$1" >> "$3"; git add -A; git commit -q -m "change $3 (#$1)"; git push -q origin main; sha="$(git rev-parse HEAD)"
  jq --argjson n "$1" --arg a "$2" --arg b "${4:-Changes it.}" --arg h "${5:-b$1}" --arg f "$3" --arg sha "$sha" --arg t "2026-12-$(($1 - 1700))T00:00:00Z" \
    '. + [{number: $n, url: "https://github.com/me/demo/pull/\($n)", title: "Change \($f)", author: {login: $a}, isCrossRepository: false, headRefName: $h, headRefOid: $sha, baseRefName: "main",
      state: "MERGED", body: $b, labels: [], events: [], reviews: [], comments: [], review_comments: [], createdAt: $t, mergedAt: $t, mergeCommit: {oid: $sha}}]' "$P" > "$P.tmp" && mv "$P.tmp" "$P"
}
# qa ARG... : RC, the log in ERR and the rest in OUT (--run prints both to the same place).
qa() { "${B}factory-qa" "$@" > "$W/qa.out" 2> "$W/qa.err"; RC=$?; ERR="$(cat "$W/qa.err" "$W/qa.out")"; OUT="$(grep -v '^\[factory\]' "$W/qa.out")"; }
prepare() { qa --prepare "$@"; ID="$(jq -r '.session // ""' <<<"$OUT")"; Q="$ST/qa/$ID"; }
took() { jq -r '[.pull_requests[].number] | join(",")' <<<"$OUT"; }
# plan [JQ] : a plan with one criterion for each pull request, or its approved and carried ones too, changed by JQ.
plan() {
  jq '{prs: [.inputs[] | {number, criteria: ((.approved | map({text: ., source: "approved", how: "api"})) + [{text: "It works.", source: "derived", how: "browser"}]
    + [.carried[] | .from as $f | .criteria[] | {text, source: "carried", from: $f, how: "api"}])}]} | '"${1:-.}" "$Q/session.json" > "$Q/plan.json"
}
post() { echo "$1" > "$Q/approved.json"; qa --post "$ID"; }
qa_label() { jq -r --argjson n "$1" 'map(select(.number == $n))[0].labels | map(.name) | join(",")' "$FAKE_GH_DIR/prs.json"; }
result() { jq -r .outcome "$Q/results/$1/result.json"; }
calls() { cat "$C/$1.count" 2>/dev/null || echo 0; }
BROKEN='{"criteria":[{"number":1,"result":"fail","steps":["Open https://dev.example.com/","Add 2 and 3"],"expected":"5","actual":"23 <b>@someone</b>","often":"2 of 2 tries"}]}'
NOT='{"criteria":[{"number":1,"result":"could_not_check","reason":"There is no phone."}]}'
GONE='{"criteria":[{"number":1,"result":"not_on_dev","reason":"No button is there."}]}'
