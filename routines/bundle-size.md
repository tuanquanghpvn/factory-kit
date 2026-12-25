---
schedule: weekly monday 6:00
collect: |
  echo "write here: build it, then print the size of each file that users download, the largest first" >&2
  exit 4
max_open_issues: 1
max_cost: 1
kind: feature
needs:
  - collect: a command that builds and prints the sizes of what users download
setup: true
---
What users download has grown.

Compare the sizes with what is in the files: a dependency that is large for what it gives, something that is
there twice, code that only few pages need. Propose the one change that takes the most off the largest file, or
off what the first page needs, with the sizes now. It must not change what the product does, or the browsers it supports.