---
schedule: monthly monday 6:00
# The middle duration of each workflow on the base branch, when one takes five minutes or more. Without the runs that
# an outsider can start: a pull request from a fork can have a branch of the same name, and names its own jobs.
collect: |
  slow="$(for event in push schedule workflow_dispatch; do
    gh run list --branch "$BASE_BRANCH" --event "$event" --status success --limit 100 --json event,workflowName,startedAt,updatedAt,databaseId --jq '
    group_by(.workflowName) | map({name: "\(.[0].workflowName), on \(.[0].event)", runs: length, last: (map(.databaseId) | max),
      seconds: (map((.updatedAt | fromdate) - (.startedAt | fromdate)) | sort | .[length / 2 | floor])})
    | map(select(.seconds >= 300)) | sort_by(-.seconds) | .[] | "\(.last)\t\(.seconds) s in the middle of \(.runs) runs\t\(.name)"' || exit 1
  done)" || exit 1
  printf '%s' "$slow" | sort -t "$(printf '\t')" -s -k 2,2nr | while IFS="$(printf '\t')" read -r id time name || [ -n "$id" ]; do
    echo "== $name: $time. The jobs of its last run ($id):"
    gh run view "${id//[!0-9]/}" --json jobs,url --jq '"  \(.url)", (.jobs[] | "  \((.completedAt | fromdate) - (.startedAt | fromdate)) s  \(.name)")' < /dev/null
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
