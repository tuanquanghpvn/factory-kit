# Feature issue

Take the human's description through design and plan with superpowers, then package the
approved design and plan as one GitHub issue that the factory builds unattended.

## Contents

- Steps
- 0. Design and plan with superpowers
- 1-6. From the approved plan to the issue

## Steps

Copy into the task list:

```
- [ ] 0. Design and plan with superpowers (skip if both are already approved)
- [ ] 1. Find the spec and the plan
- [ ] 2. Trace removals; estimate the size; propose a split if it is too large
- [ ] 3. Draft title, done_when, gate, execution
- [ ] 4. Human approves the draft
- [ ] 5. Create the issue (or the issues of a split)
- [ ] 6. Report the issues and the next step
```


0. **Design and plan with superpowers.** Skip this step if the human gave paths to a spec
   and a plan they approved, or both were approved earlier in this session.
   - Invoke `superpowers:brainstorming` with the human's description as the idea. Follow it
     fully: its questions, the design sections, the human's approval, the spec file. It
     ends by invoking `superpowers:writing-plans`; follow that too.
   - **Where the two files go:** save the spec in `docs.specs` and the plan in `docs.plans`
     from `factory-status --paths` (the data folder, out of git), with the names the
     superpowers skills would use, and **do not commit them**, even where the skills say
     to: the issue carries both, and the factory commits them in its PR (`SPEC_IN_PR`).
     If the human asks to keep them in the repository instead, save them where the skills
     say and leave committing to the human.
   - At the **Execution Handoff** of `writing-plans`, ask the human to review the plan and
     choose **Subagent-driven** or **Native**, as the skill says, but **do not invoke the
     execution sub-skill and do not implement anything here**: the factory implements, on
     the machine that builds. Remember the choice as `execution` (`subagent-driven` or
     `native`) and continue with step 1.
   - **Removing something** (a function, endpoint, feature, integration)? Before the
     design is approved, trace what it leaves unused (step 2, "Removals") so the spec says
     whether that goes too or stays for later. Settling it here saves a re-plan.
   - If the human stops before approving the design or the plan, stop too: no issue
     without both approvals.

1. **Find the two files.** Use the paths the human gave, if any (relative to the current
   folder, which may be a linked worktree). Otherwise look, newest first, in `docs.specs`
   and `docs.plans` from `factory-status --paths`, then in `docs/superpowers/specs/` and
   `docs/superpowers/plans/`. Show both paths.

2. **Trace removals, then estimate the size, before anything is built.** A run that grows
   past a limit, or that leaves code the verifier calls dead, is handed back only after the
   agent has done the work, so catch both here.
   - **Removals.** If the plan removes code, find what only that code used, transitively:
     files and modules, exports, DI or container bindings, routes, jobs, npm (or other)
     dependencies, config keys, parameter-store or environment secrets, infrastructure,
     docs, and the tests of all of these. Use Grep for each name; a thing still used
     elsewhere stays. Show the chain as a short list and ask the human, for the chain as a
     whole or per part:
     - **Remove it in this issue:** add it to the spec and plan (as a task the human
       approves), and its tests to `--test-change`;
     - **Leave it for later:** add an "Out of scope" line to the spec naming what stays
       unused, and offer to create a follow-up issue now with `--hold`.
     The factory never removes code the spec does not name, and its verifier does not hold
     that against a run, so anything not decided here simply stays.
   - Read the limits: `MAX_CHANGED_LINES` (code), `MAX_TEST_LINES` (tests),
     `MAX_DELETED_LINES` (files deleted whole) and `PROTECTED_GLOBS` from `config.conf` in
     the data folder (an uncommented line wins), else from the kit's `defaults.conf`. In
     files that are added or changed, lines are counted as added plus removed, code and
     tests apart; a file deleted whole counts only toward `MAX_DELETED_LINES` (its current
     length). Lockfiles and snapshots are not counted.
   - Go through the plan task by task. For each, list the files it creates, changes or
     deletes, and a rough number of lines: code, tests, and deleted whole. Use the plan's
     own code blocks where it has them, and the current size of the files it changes or
     deletes. Add up.
   - Show the estimate as a small table (task, files, code lines, test lines, deleted
     lines).
   - **A protected path** in the plan: the run would hand it back. Say so; that part needs
     the human, or the plan must avoid it.
   - **Over about 80% of any limit:** propose a split along task boundaries. Each part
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
   - `execution`: the method the human chose at the Execution Handoff of `writing-plans`
     (`subagent-driven` or `native`). If they did not choose, ask.
   - `--no-test` only when the plan changes no behavior.
   - **Tests that may change.** Existing test files are locked: a run may only add tests
     (`TESTS_ARE_LOAD_BEARING`). When the plan removes or changes behavior that existing
     tests pin (deleting an API, changing a default, renaming an export), find those test
     files with Grep (the removed or renamed names, the changed values) and propose, for
     each, one `--test-change "<path>: <reason>"`. The reason says how far the change may
     go ("delete: covers only the removed `getUserV1`", "update the expected default from
     10 to 20"). List only files that must change; a test that merely imports a module
     that stays does not belong. None needed: say so in one line. The human approves this
     list with the rest; it is pinned by the issue's hash, and every other existing test
     stays locked.
   - For a split: one set of fields per part.

4. **Wait for approval** of that draft. Apply any edits the human makes.

5. **Create the issue.** The script fills in `<kit>/templates/issue-feature.md` (or the
   override in the data folder's `templates/`); preview the body with `--dry-run` if the human
   wants to see it.
   ```bash
   factory-feature --spec <spec> --plan <plan> --title "<title>" \
     --done-when "<done_when>" --gate <gate> --execution <execution> [--no-test] \
     [--test-change "<path>: <reason>" ...] [--hold]
   ```
   Add `--hold` if the human wants the issue created but not queued yet.

   For a split, create the parts in order. Part 1 is queued; create the later parts with
   `--hold`, because each one builds on the merged code of the parts before it (the
   factory branches from the base branch). The human queues part k+1 after merging part
   k, by adding the `factory:ready-to-implement` label to its issue.

6. **Report** the issue URL (for a split: every part, in order, and which one is queued),
   and that `/factory:run` (on this machine or another one with the factory installed)
   will pick it up. Do not start implementing in this session.
