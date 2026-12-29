---
schedule: weekly monday 6:00
# The files that changed most in 90 days and that no test names.
collect: |
  git log --since='90 days ago' --name-only --format= | grep -E '\.' | grep -vE "$TEST_FILE_REGEX" |
    grep -vE '(^|/)\.|\.(md|mdx|rst|txt|json|ya?ml|toml|lock|sum|svg|png|jpe?g|gif|ico|css|scss|html|snap)$' | sort | uniq -c | sort -rn | head -n 60 |
  while read -r changes file; do
    if [ ! -f "$file" ]; then continue; fi
    name="$(basename "$file")"; name="${name%%.*}"
    if git grep -lwF -e "$name" | grep -qE "$TEST_FILE_REGEX"; then continue; fi
    echo "$changes changes in 90 days, no test names it: $file ($(wc -l < "$file" | tr -d ' ') lines)"
  done
max_open_issues: 2
max_cost: 1
kind: feature
needs:
  - tests: a test gate that the factory can run (/factory:init sets it)
---
Code that changes often and has no test.

The evidence lists files that no test names. Some are covered through others: look for that first. Then propose tests
for the behavior that would hurt most when it breaks, and say which cases, in the way this repository writes its
tests. Not one proposal for each file, and no test for the sake of a number.

Evidence is each file with how often it changed, the commits that fixed something in it, and what you searched for to
know that no test covers it.
