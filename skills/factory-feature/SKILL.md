---
name: factory-feature
description: Use after superpowers:writing-plans, when the human wants the approved spec and plan built unattended by the local factory. Packages them as a factory-ready GitHub feature issue. Not for bugs (use factory-bug).
allowed-tools: Bash(.factory/bin/factory-feature:*), Bash(ls:*), Bash(git status:*), Bash(git rev-parse:*), Read, Glob
---

# Factory: feature issue

Package the design and plan the human approved in this session as one GitHub issue that
the factory runner can build unattended.

Use this only after the human approved both the design (`superpowers:brainstorming`) and
the plan (`superpowers:writing-plans`). If either is not approved yet, say so and stop.

**Where the commands are:** `.factory/bin/` at the root of the current repository. If `.factory/bin` does not exist, the factory is not installed here: tell the human to run `git clone https://github.com/tuanquanghpvn/factory-template.git .factory && .factory/install.sh` in the repository root, and stop.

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

5. **Report** the issue URL, and that `.factory/bin/factory-run <number>` (or a bare `.factory/bin/factory-run`)
   will pick it up. Do not start implementing in this session.
