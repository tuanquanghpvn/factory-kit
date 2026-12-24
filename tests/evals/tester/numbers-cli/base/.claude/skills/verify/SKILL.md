---
name: verify
description: How to use the numbers tool to see whether a change works.
---

A command-line tool; nothing has to run for it. Run it from the root of the repository, one command at a time:

- `node cli.js sum data/numbers.txt` prints the sum.
- `data/` has example files: `numbers.txt`, and `empty.txt` without a number.
- To see the exit code, write `; echo "exit $?"` after the command.
