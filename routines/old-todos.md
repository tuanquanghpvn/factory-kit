---
schedule: monthly monday 6:00
# Notes in the code that are older than half a year, with their age.
collect: |
  old=$(( $(date +%s) - 180 * 86400 ))
  git grep -nIw -e TODO -e FIXME -e HACK | head -n 300 | while IFS=: read -r file line text; do
    time="$(git blame --porcelain -L "$line,$line" -- "$file" 2> /dev/null | sed -n 's/^committer-time //p')"
    if [ -n "$time" ] && [ "$time" -lt "$old" ]; then echo "$(( ($(date +%s) - time) / 86400 )) days  $file:$line:$text"; fi
  done | sort -rn | head -n 100
max_open_issues: 2
max_cost: 1
kind: feature
---
Notes in the code that nobody came back to.

Take those that still matter: a case that is not handled, a workaround whose reason is gone. Say what happens today
because of it. One proposal for what belongs together. A note that no longer applies is worth a proposal only together
with others like it.

Evidence is each note with its file, line and age, and the code that shows it still matters.
