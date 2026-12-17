# Issues and task contracts

What a factory issue looks like, how a task contract makes "done" checkable, and how an issue
allows changes to existing tests. `/factory:new` writes all of it with you; read this page to
understand an issue or to change its layout. What the labels mean is in
[how it works](how-it-works.md#issue-lifecycle-labels).

## Contents

- [The issue: templates](#the-issue-templates)
- [Task contracts](#task-contracts)
- [Existing tests that may change](#existing-tests-that-may-change)

## The issue: templates

Factory issues look the same every time, because the scripts fill in templates that are
part of the kit:

| Template | Used for |
|---|---|
| `templates/issue-feature.md` | Feature issues: summary (done when, gate, execution, base branch), the [task contract](#task-contracts) if any, the spec and plan in collapsed sections, the [tests that may change](#existing-tests-that-may-change) if any, what happens next |
| `templates/issue-bug.md` | Bug issues: summary (done when, gate, origin), the bug report, the tests that may change if any, what happens next |
| `templates/bug-report.md` | The bug report `/factory:new` fills in: Expected behavior, Actual behavior, Steps to reproduce (required), Evidence, Scope, Notes |

The templates decide the layout; the parts the runner reads do not come from them. The
placeholders `{{HANDOFF}}` (the machine-readable block with the content hash), `{{SPEC}}`
and `{{PLAN}}` or `{{BUG_REPORT}}` (the documents between their markers) must each appear
once on a line of their own, and a template may not contain a factory marker of its own.
Every other placeholder (`{{DONE_WHEN}}`, `{{GATE}}`, ...) is optional; a template without
`{{TESTS}}` gets the tests section at the end of the issue when there is one, and one
without `{{CONTRACT}}` gets the task contract there too. To change the
layout for one repository, see [per-repository
overrides](configuration.md#per-repository-overrides).

In the bug report template, a section whose guidance comment starts with `required:` must
be filled in, or `factory-bug` refuses the report. The guidance comments are dropped when
the report goes into the issue.

## Task contracts

A task contract is a short, checkable agreement about one issue: what it delivers, what it
must not do, how to tell that it is done, and how risky it is. `/factory:new` writes one
per issue with you, after the plan, in a plan document of the repository
(`docs/plans/<workstream>.md`, `CONTRACT_GLOBS`). The format is
[software-factory's](https://github.com/PaddyMc/software-factory), so a plan works in
either factory:

```yaml
- id: export-t01
  goal: "CSV export of the reports table"
  spec_refs: ["docs/specs/export.md#csv"]
  depends_on: []
  non_goals: ["Excel export"]
  acceptance:
    - "GET /reports.csv returns text/csv with a header row"
  verification: ["npm test -- test/export.test.ts"]
  risk: low
```

Eight keys are required; `scope`, `invariants` and `edge_cases` are optional; any other key
is reported and ignored. `factory plan validate` checks them: the keys, unique ids,
dependencies that exist and do not loop, no placeholder (`TODO`, `<NAME>`), and no
verification command that reaches outside the worktree (`gh`, `git push`, `curl`, `ssh`,
`sudo`...). The YAML read is a small safe subset (strings, lists, `>` and `|` blocks);
anything else is an error with its line.

`factory-feature --contract docs/plans/x.md#x-t01` puts the contract in the issue, pinned
by the same hash as the spec and plan, and records `task_id` and `depends_on` in the
handoff block. Without `--done-when`, the acceptance criteria are `done_when`. The factory
builds from the issue, so the plan document can be committed (and reviewed by the team)
on its own schedule.

What a contract changes in a run:

| Key | Used by |
|---|---|
| `goal`, `acceptance`, `non_goals`, `scope`, `invariants`, `edge_cases` | The implementer and the verifier, as binding input. The verifier checks each acceptance criterion by number; an unmet one rejects, and work in a non-goal is a scope finding |
| `verification` | The runner: after green gates, it runs each command in the worktree itself and needs exit 0 (`CONTRACT_VERIFY:`). A failing command is fed back like red gates |
| `non_goals` | The PR's **Out of scope** |
| `risk`, the whole contract | The PR's **How it was checked**, and the contract folded in the PR |
| `depends_on` | The order of work: the issue waits until the tasks it depends on have a pull request, and builds on top of an open one ([stacked PRs](running.md#dependent-tasks-and-stacked-pull-requests)) |

## Existing tests that may change

With `TESTS_ARE_LOAD_BEARING=true` (the default) a run may add tests but never modify,
rename or delete an existing test file, because agents like to change assertions to match
wrong code. Some approved work has to change tests, though: deleting an unused API means
deleting its tests, and changing a default means changing the expected value. For those,
the issue lists the files, and you approve the list with the spec or bug report:

```markdown
## Tests that may change

<!-- factory-tests:begin -->
- `src/api/legacy.test.ts`: delete, covers only the removed legacy API
- `test/config.test.ts`: the expected default page size goes from 10 to 20
<!-- factory-tests:end -->
```

- **`/factory:new` proposes the list.** While drafting the handoff fields it searches for
  the tests that pin what the plan removes or changes, and suggests one entry per file
  with the reason, which says how far the change may go. It passes them to
  `factory-feature` / `factory-bug` as `--test-change "<path>: <reason>"`, which refuses a
  path that is not an existing test file on the base branch.
- **The content hash covers the list.** Editing it on GitHub afterwards makes the runner
  refuse the issue, like an edit to the spec.
- **Only those files open up, only for the stages that change code.** The hook lets the
  implementer and the fixer edit them, and the checks accept their modification, rename or
  deletion. Every other existing test stays locked. The investigator never gets the list,
  and a bug's regression test stays locked during the fix.
- **The agents are told the reasons.** The implementer may change each file only as far as
  its reason requires. The verifier checks each changed file against its reason: weakening
  or deleting checks of behavior that still exists is an `[important]` finding.
- **The PR shows what changed.** "Existing tests changed (approved in #N)" lists each file
  with modified, deleted or renamed, and the reason. `run.json` keeps the list
  (`tests_may_change`) and the changes (`tests_changed`).

Without such a list, an agent that finds that an existing test has to change stops and
asks, with the line ready to copy. Your [answer](running.md#when-an-issue-needs-you-answering)
can allow that file for the implementer and the fixer, with the same checks. Or change the
tests first by hand (a small commit on the base branch), and the factory does the rest.
