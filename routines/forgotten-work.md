---
schedule: weekly monday 6:00
# Pull requests, issues and branches that nobody touched for 30 days.
collect: |
  day="$(date -u -d '30 days ago' +%F 2> /dev/null || date -u -v-30d +%F)"
  gh pr list --state open --search "updated:<$day" --limit 30 --json number,title,author,updatedAt,isDraft,url \
    --jq '.[] | "pull request #\(.number), \(if .isDraft then "a draft, " else "" end)last touched \(.updatedAt[:10]): \(.title)  \(.url)"' || exit 1
  gh issue list --state open --search "updated:<$day" --limit 50 --json number,title,updatedAt,labels,url \
    --jq '.[] | "issue #\(.number), last touched \(.updatedAt[:10]), labels [\(.labels | map(.name) | join(", "))]: \(.title)  \(.url)"' || exit 1
  open=" $(gh pr list --state open --limit 200 --json headRefName --jq 'map(.headRefName) | join(" ")') "
  git for-each-ref refs/remotes/origin --no-merged "origin/$BASE_BRANCH" --sort=committerdate --format='%(committerdate:short) %(refname:lstrip=3)' |
    while read -r at branch; do
      if [ "$branch" = HEAD ] || [ "$at" \> "$day" ]; then continue; fi
      case "$open" in *" $branch "*) ;; *) echo "branch $branch, last commit $at, no open pull request" ;; esac
    done | head -n 50
max_open_issues: 2
max_cost: 1
kind: feature
# Anybody can write an issue or a pull request, so what this finds always waits for a person.
outside: true
---
Work that was started or asked for, and then forgotten.

Find what is still worth finishing: a pull request that is nearly done, an issue that the code still has, a branch with
work that is nowhere else. Say what is left to do, and name the pull request, issue or branch. What is no longer worth
it goes together in one proposal that says what to close, and why.

Evidence is the link to each pull request or issue, or the name of the branch, with when it was last touched, and what
the code has of it today, with files and lines.
