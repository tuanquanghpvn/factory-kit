# Plans and task contracts

A plan in this folder describes one workstream: the problem, the goal, what is in and
out of scope, the decisions already made, and the order of work. Its tasks are **task
contracts**: a fenced `yaml` list, one entry per task, that the factory builds into one
pull request each. `/factory:new` writes them with you; `factory plan validate` checks
them.

The format is the one of [software-factory](https://github.com/PaddyMc/software-factory),
so a plan works in either factory. Eight keys are required:

| Key | What it holds |
|---|---|
| `id` | Workstream-prefixed and unique across plans, like `export-t01` |
| `goal` | One observable deliverable |
| `spec_refs` | The parts of the spec this task implements (`docs/spec/x.md#section`) |
| `depends_on` | Task ids that must be built first; the factory runs a task once they are |
| `non_goals` | What this task must not do; a reviewer treats such edits as findings |
| `acceptance` | Observable conditions that prove it is done; the verifier checks each one, and the tester tries it in the running app where there is one, so say what a user does and sees |
| `verification` | Commands that show it; the runner runs each one itself and needs exit 0 |
| `risk` | `low`, `medium` or `high` |

Three more are optional: `scope` (the paths the task should touch), `invariants`
(what must stay true) and `edge_cases` (inputs the tests must cover). Other keys are
reported and ignored.

In a plan, the list sits in a fenced block that opens with three backticks and `yaml`
(shown here with tildes, so that this README holds no contract):

~~~yaml
- id: export-t01
  goal: "CSV export of the reports table"
  spec_refs: ["docs/specs/export.md#csv"]
  depends_on: []
  non_goals: ["Excel export", "Changing the report queries"]
  acceptance:
    - "GET /reports.csv returns text/csv with a header row"
    - "An empty report exports only the header"
  verification: ["npm test -- test/export.test.ts"]
  risk: low
~~~

Rules the validator applies: every required key is present; lists hold non-empty strings;
ids are unique and dependencies exist without cycles; no placeholder (`TODO`, `TBD`,
`<SOMETHING>`); and no verification command reaches outside the worktree (`sudo`, `gh`,
`git push`, `curl`, `ssh`, ...): those steps are done by hand.

Status never lives here: it is on the GitHub issues and pull requests.
