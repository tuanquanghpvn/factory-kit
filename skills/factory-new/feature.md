# Feature issue

Package the design and plan the human approved in this session as one GitHub issue that
the factory runner can build unattended.

Use this only after the human approved both the design (`superpowers:brainstorming`) and
the plan (`superpowers:writing-plans`). If either is not approved yet, say so and offer to
continue with the missing superpowers step first.

## Steps

Copy into the task list:

```
- [ ] 1. Find the spec and the plan
- [ ] 2. Draft title, done_when, gate, execution
- [ ] 3. Human approves the draft
- [ ] 4. Create the issue
- [ ] 5. Report the issue and the next step
```


1. **Find the two files.** Use the paths the human gave, if any. Otherwise look, newest
   first, in `docs/superpowers/specs/` and `docs/superpowers/plans/`, then in the
   local-only folders `.factory/local/docs/specs/` and `.factory/local/docs/plans/`. Show both paths.

2. **Draft the handoff fields**, then show them to the human in one message:
   - `title`: short and imperative, what a reviewer sees in the PR list. The PR gets a
     `feat:` prefix automatically.
   - `done_when`: ONE line that a machine or a reader can check. Name the test file or
     the command and the observable result. "Export works" is not checkable;
     "`test/export.test.ts` passes and `GET /reports.csv` returns `text/csv` with a header
     row" is. If you cannot write a checkable one, the plan is not ready: say so.
   - `gate`: `full` by default; `fast` only for docs-only work.
   - `execution`: the method the human chose at the end of `writing-plans`
     (`subagent-driven` or `native`). If they did not choose, ask.
   - `--no-test` only when the plan changes no behavior.
   - Warn if the plan touches a protected path (`PROTECTED_GLOBS` in the factory config)
     or looks larger than `MAX_CHANGED_LINES`: the run would hand it back. Suggest splitting.

3. **Wait for approval** of that draft. Apply any edits the human makes.

4. **Create the issue:**
   ```bash
   .factory/bin/factory-feature --spec <spec> --plan <plan> --title "<title>" \
     --done-when "<done_when>" --gate <gate> --execution <execution> [--no-test] [--hold]
   ```
   Add `--hold` if the human wants the issue created but not queued yet.

5. **Report** the issue URL, and that `/factory-run` (on this machine or another one with
   the factory installed) will pick it up. Do not start implementing in this session.
