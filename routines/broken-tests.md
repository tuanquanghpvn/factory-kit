---
schedule: daily 6:00
# The gates on the base branch, a second time when they fail: what fails only sometimes is worth knowing
# too. And the runs of GitHub Actions that failed there, without those that an outsider can start: a pull request
# from a fork can have a branch of the same name, and a run for an issue shows its title.
collect: |
  dir="$(mktemp -d)"; trap 'rm -rf "$dir"' EXIT
  code=0; factory-gates full > "$dir/first" 2>&1 || code=$?
  if [ "$code" -eq 2 ]; then tail -n 1 "$dir/first" >&2; exit 4; fi
  if [ "$code" -ne 0 ]; then
    echo "== The gates fail on $BASE_BRANCH, on this machine:"; tail -n 200 "$dir/first"
    if factory-gates full > "$dir/again" 2>&1; then echo "== A second run on the same commit passed: something fails only sometimes."
    else echo "== The second run on the same commit:"; tail -n 60 "$dir/again"; fi
  fi
  for event in push schedule workflow_dispatch; do
    gh run list --branch "$BASE_BRANCH" --event "$event" --status failure --created ">=${SINCE%T*}" --limit 10 \
      --json workflowName,displayTitle,createdAt,url --jq '.[] | "\(.createdAt)  \(.workflowName)  \(.displayTitle)  \(.url)"' 2> /dev/null || true
  done | sort -r | head -n 10 > "$dir/ci"
  if [ -s "$dir/ci" ]; then echo "== Failed runs on GitHub Actions since ${SINCE%T*}:"; cat "$dir/ci"; fi
  factory-steward --evidence "$SINCE" > "$dir/steward" 2> /dev/null || true
  if [ -s "$dir/steward" ]; then echo "== Checks that failed on pull requests, though not because of them:"; cat "$dir/steward"; fi
max_open_issues: 2
max_cost: 1
kind: bug
needs:
  - tests: a test gate that the factory can run (/factory:init sets it)
setup: true
---
A check that fails on the base branch, or fails only sometimes.

Find out which test or check fails and what it says about the code. Propose one bug for each cause, not for
each test. For something that fails only sometimes, name what it depends on (time, order, network, a shared
file). Leave out what failed for a reason outside the repository, such as an outage or an expired token, and a
failure on GitHub Actions that a later commit has fixed.

Evidence is the link to the failed run when it failed on GitHub Actions, the name of the test or check, and the lines
of its output that say what is wrong. For something that fails only sometimes, both results on the same commit.
