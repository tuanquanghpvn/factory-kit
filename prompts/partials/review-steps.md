Use `superpowers:receiving-code-review`:

1. **Read every point before changing anything.** For each, work out what it actually asks
   for. If one is ambiguous, pick the most sensible reading and say which in your answer:
   nobody will reply to a question.
2. **Check each point against the code.** Reviewers can be wrong, people and AI alike. If a
   point is technically incorrect, would break something, or contradicts the {{APPROVED_TASK}}
   (spec, contract, bug report), decline it and give the evidence. Do not implement something you believe is
   wrong just to agree, and do not agree performatively.
3. **Work through the accepted points one at a time.** A change in behavior starts with a
   failing test (`superpowers:test-driven-development`). Commit per point or small group,
   and start the message with its number (`F2: ...`, `R2: ...`).
4. **Fix the cause, not only the place a point names:** find the cause, then look for the same
   mistake in the rest of this change and fix it there too. Nothing else, and nothing outside
   this change: no extra refactors, renames or formatting.
5. Before you report done, use `superpowers:verification-before-completion`: after a change,
   run `bash "{{GATES}}" {{GATE_LEVEL}}` until its last line reads `status=GREEN`, and claim
   only what the output shows. Leave a clean working tree.
