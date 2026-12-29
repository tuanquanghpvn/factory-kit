---
schedule: weekly monday 6:00
# Files and folders that the documentation names and a commit has removed.
collect: |
  git ls-files '*.md' '*.mdx' '*.rst' | grep -viE '(^|/)(changelog|history)' | while IFS= read -r doc; do
    grep -noE '`[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)+`' "$doc" | tr -d '`' | while IFS=: read -r line path; do
      if [ -e "$path" ] || [ -e "$(dirname "$doc")/$path" ]; then continue; fi
      gone="$(git log -1 --format='%h of %cs' --diff-filter=DR -- "$path")"
      if [ -n "$gone" ]; then echo "$doc:$line names $path, removed or renamed in $gone"; fi
    done
  done | head -n 200
max_open_issues: 2
max_cost: 1
kind: feature
---
Documentation that says something the code no longer does.

The evidence names paths in the documentation that are gone. Read around each one: what else on that page is out
of date for the same reason? Propose one change for each page or subject, with the sentences that are wrong and
what is true now. Leave out records of the past, such as decision records and notes of a release.

Evidence is each wrong sentence with its file and line, the commit that made it wrong, and the file and line that shows
what is true now.
