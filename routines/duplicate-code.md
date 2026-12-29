---
schedule: monthly monday 6:00
# Where eight or more lines are the same as somewhere else, spaces aside.
collect: |
  git ls-files | grep -vE "$TEST_FILE_REGEX" | grep -E '\.' | grep -vE '(^|/)\.|\.(md|mdx|rst|txt|json|ya?ml|toml|lock|sum|svg|png|jpe?g|gif|ico|pdf|woff2?|snap)$|\.min\.' |
    head -n 5000 | tr '\n' '\0' | xargs -0 awk '
    FNR == 1 { n = 0; copied = 0 }
    { l = $0; gsub(/[ \t\r]+/, "", l); if (length(l) < 4) next
      n++; line[n % 8] = l; at[n % 8] = FNR
      if (n < 8) next
      key = ""; for (i = 1; i <= 8; i++) key = key line[(n + i) % 8] "\n"
      if (length(key) < 200) { copied = 0; next }
      start = FILENAME ":" at[(n + 1) % 8]
      if (key in first) { if (!copied) print start " starts like " first[key]; copied = 1 } else { first[key] = start; copied = 0 } }' | head -n 100
max_open_issues: 2
max_cost: 1
kind: feature
---
The same code in several places.

Read both places. Propose to share it only when the two mean the same thing and have to change together: when a fix in
one was forgotten in the other, that is the best evidence. Leave out what only looks alike, generated code, and
copies that the repository keeps apart on purpose.

Evidence is both places with their lines, and the commit that changed one and forgot the other when there is one.
