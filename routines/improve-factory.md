---
schedule: monthly monday 6:00
# How the factory did here: outcomes, reasons for hand-backs, failed checks, what people corrected.
collect: |
  factory-history stats --json
max_open_issues: 1
max_cost: 1
kind: feature
needs:
  - history: at least 10 runs of the factory in this repository
---
What would make the factory do better work in this repository.

Look at the numbers for what costs people time: work that was handed back and why, checks that fail again and again,
corrections after a pull request was opened. Propose a change only for a pattern that several runs show, with the
numbers: a setting, a sentence for a principles document, a check that is missing, or work to stop sending. The
transcripts are not here: say that `/factory:improve` in Claude Code looks into them and applies what a person approves.
Leave out what a run cost.

Evidence is the numbers, over how many runs and which time, and the issues or runs behind them when the numbers name them.
