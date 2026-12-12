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
- [ ] 2. Estimate the size; propose a split if it is too large
- [ ] 3. Draft title, done_when, gate, execution
- [ ] 4. Human approves the draft
- [ ] 5. Create the issue (or the issues of a split)
- [ ] 6. Report the issues and the next step
```


1. **Find the two files.** Use the paths the human gave, if any. Otherwise look, newest
   first, in `docs/superpowers/specs/` and `docs/superpowers/plans/`, then in the
   local-only folders `.factory/local/docs/specs/` and `.factory/local/docs/plans/`. Show both paths.

2. **Estimate the size before anything is built.** A run that grows past a limit is
   handed back only after the agent has done all the work, so catch it here.
   - Read the limits: `MAX_CHANGED_LINES` (code), `MAX_TEST_LINES` (tests) and
     `PROTECTED_GLOBS` from `.factory/local/config.conf` (an uncommented line wins), else
     from `.factory/defaults.conf`. Lines are counted as added plus removed; lockfiles and
     snapshots are not counted.
   - Go through the plan task by task. For each, list the files it creates or changes and
     a rough number of changed lines, code and tests apart. Use the plan's own code blocks
     where it has them, and look at the current size of files it changes. Add up.
   - Show the estimate as a small table (task, files, code lines, test lines, total).
   - **A protected path** in the plan: the run would hand it back. Say so; that part needs
     the human, or the plan must avoid it.
   - **Over about 80% of either limit:** propose a split along task boundaries. Each part
     must ship on its own: it builds, its tests pass, and it has its own checkable
     `done_when`. Prefer an order where earlier parts lay foundations (types, data access)
     and later parts use them. Wait for the human to approve the split. Then, per part,
     write a plan file holding that part's tasks verbatim (next to the original, named
     `<plan>-part-<k>.md`, with a first line `Part k of n of <plan file>; needs parts
     before it merged`), and use the same spec.
   - Under the limits: say so in one line and continue.

3. **Draft the handoff fields**, then show them to the human in one message:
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
   - For a split: one set of fields per part.

4. **Wait for approval** of that draft. Apply any edits the human makes.

5. **Create the issue:**
   ```bash
   .factory/bin/factory-feature --spec <spec> --plan <plan> --title "<title>" \
     --done-when "<done_when>" --gate <gate> --execution <execution> [--no-test] [--hold]
   ```
   Add `--hold` if the human wants the issue created but not queued yet.

   For a split, create the parts in order. Part 1 is queued; create the later parts with
   `--hold`, because each one builds on the merged code of the parts before it (the
   factory branches from the base branch). The human queues part k+1 after merging part
   k, by adding the `factory:ready-to-implement` label to its issue.

6. **Report** the issue URL (for a split: every part, in order, and which one is queued),
   and that `/factory-run` (on this machine or another one with the factory installed)
   will pick it up. Do not start implementing in this session.
