---
schedule: monthly monday 6:00
# The middle duration of each workflow on the base branch, when one takes five minutes or more.
collect: |
  slow="$(gh run list --branch "$BASE_BRANCH" --status success --limit 100 --json workflowName,startedAt,updatedAt,databaseId --jq '
    group_by(.workflowName) | map({name: .[0].workflowName, runs: length, last: (map(.databaseId) | max),
      seconds: (map((.updatedAt | fromdate) - (.startedAt | fromdate)) | sort | .[length / 2 | floor])})
    | map(select(.seconds >= 300)) | sort_by(-.seconds) | .[] | "\(.last)\t\(.seconds) s in the middle of \(.runs) runs\t\(.name)"')" || exit 1
  printf '%s' "$slow" | while IFS="$(printf '\t')" read -r id time name || [ -n "$id" ]; do
    echo "== $name: $time. The jobs of its last run ($id):"
    gh run view "$id" --json jobs,url --jq '"  \(.url)", (.jobs[] | "  \((.completedAt | fromdate) - (.startedAt | fromdate)) s  \(.name)")' < /dev/null
  done
max_open_issues: 1
max_cost: 1
kind: feature
needs:
  - ci: GitHub Actions workflows
---
Checks on GitHub Actions that make people wait.

Read the workflow files with the evidence, and find what the time goes to: work done twice, a cache that is
missing, jobs that wait for each other for no reason, tests that could run in parts. Propose the one change that
takes the most off the slowest workflow on the base branch, with its duration now. It must not change which checks
run, or what they check.

Evidence is the link to the run that was measured, the duration of the workflow and of its slowest jobs, and the lines
of the workflow file that the time goes to.
