---
schedule: monthly monday 6:00
# Files whose name no other file mentions.
collect: |
  list="$(mktemp)"; trap 'rm -f "$list"' EXIT
  git ls-files | grep -vE "$TEST_FILE_REGEX" | grep -E '/' | grep -vE '(^|/)\.|\.(md|txt|json|ya?ml|toml|lock|svg|png|jpe?g|gif|ico|snap|sum)$' > "$list"
  git grep -IoE '[A-Za-z_][A-Za-z0-9_-]{2,}' | awk '
    FNR == NR { stem = $0; sub(/.*\//, "", stem); sub(/\..*/, "", stem); if (length(stem) > 2) files[$0] = stem; stems[stem] = 1; next }
    { at = index($0, ":"); file = substr($0, 1, at - 1); word = substr($0, at + 1)
      if ((word in stems) && !((file, word) in seen)) { seen[file, word] = 1; count[word]++ } }
    END { for (f in files) if (count[files[f]] - ((f, files[f]) in seen) <= 0) print f }' "$list" - | sort | head -n 200
max_open_issues: 2
max_cost: 1
kind: feature
---
Code that nothing uses any more.

The evidence lists files whose name no other file mentions. Many of them are used all the same: an entry point,
something that a framework finds by its place, a script that people run, a public interface. Check that with
the manifest, the build configuration and the documentation. Propose to remove only what nothing reaches, with
how you know, and put what belongs together in one proposal.

Evidence is each file, what you searched for and where, and the commit that removed its last use when the history
shows it.
