---
description: Turn the approved superpowers spec + plan into a factory-ready GitHub issue
argument-hint: "[spec-path] [plan-path]"
allowed-tools: Bash(factory-issue:*), Bash(.factory/bin/factory-issue:*), Bash(command -v:*), Bash(ls:*), Bash(git status:*), Bash(git rev-parse:*), Read, Glob
---

Package the design and plan the human approved in this session as one GitHub issue that
the factory runner can build unattended.

Use this only after the human approved both the design (`superpowers:brainstorming`) and
the plan (`superpowers:writing-plans`). If either is not approved yet, say so and stop.

**Which command:** use `factory-issue` if `command -v factory-issue` finds it (global
install); otherwise `.factory/bin/factory-issue` (installed in this repo). Same for
`factory-run` below.

1. **Find the two files.** Use `$ARGUMENTS` if given. Otherwise look, newest first, in
   `docs/superpowers/specs/` + `docs/superpowers/plans/`, then in the local-only folders
   `.git/factory/docs/specs/` + `.git/factory/docs/plans/`. Show both paths.

2. **Draft the handoff fields**, then show them to the human in one message:
   - `title`: short and imperative, what a reviewer sees in the PR list.
   - `done_when`: ONE line that a machine or a reader can check. Name the test file or
     the command and the observable result. "Export works" is not checkable;
     "`test/export.test.ts` passes and `GET /reports.csv` returns `text/csv` with a header
     row" is. If you cannot write a checkable one, the plan is not ready: say so.
   - `gate`: `full` by default; `fast` only for docs-only work.
   - `execution`: the method the human chose at the end of `writing-plans`
     (`subagent-driven` or `native`). If they did not choose, ask.
   - `--no-test` only when the plan changes no behavior.
   - Warn if the plan touches a protected path (`PROTECTED_GLOBS` in the factory config)
     or looks larger than `MAX_CHANGED_LINES`: the run would park it. Suggest splitting.

3. **Wait for approval** of that draft. Apply any edits the human makes.

4. **Create the issue:**
   ```bash
   factory-issue --spec <spec> --plan <plan> --title "<title>" \
     --done-when "<done_when>" --gate <gate> --execution <execution> [--no-test] [--hold]
   ```
   Add `--hold` if the human wants the issue created but not queued yet.

5. **Report** the issue URL, and that `factory-run <number>` (or a bare `factory-run`)
   will pick it up. Do not start implementing in this session.
