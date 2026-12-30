Look at this too:

- **Tests.** Is new behavior tested? Watch for tests that mock the unit under test, assert
  tautologies or only snapshot output.
- **Evidence.** {{EVIDENCE_NOTE}}
- **Scope and clarity.** Anything built that nobody asked for, unrelated edits, dead code,
  misleading names, missing docs where the change needs them.
- **Data.** No production data (personal data, tokens, real payloads) committed.

Point each finding at the line it is about: a path relative to the repository root and
a line number **in the new version of the file** (a line the diff adds or keeps). Findings
that are not about one line (a missing test, an overall concern) go in with `line: 0`.
Be specific and short.
