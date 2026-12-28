# Feature issue

Take the human's description through design and plan with superpowers, then package the
approved design and plan as one GitHub issue that the factory builds unattended.

## Contents

- 0. Design and plan with superpowers
- 1. Find the two files
- 2. Find gaps, trace removals, then estimate the size
- 3. Write the task contracts
- 4. Draft the handoff fields
- 5. Wait for approval
- 6. Create the issue
- 7. Report

## Steps

Copy into the task list:

```
- [ ] 0. Design and plan with superpowers (skip if both are already approved)
- [ ] 1. Find the spec and the plan
- [ ] 2. Find gaps in the spec; trace removals; estimate the size; propose a split if it is too large
- [ ] 3. Write the task contract(s) in docs/plans/ and validate them
- [ ] 4. Draft title, gate, execution (done_when comes from the contract)
- [ ] 5. Human approves the contracts and the draft
- [ ] 6. Create the issue (or the issues of a split)
- [ ] 7. Report the issues, the plan to commit, and the next step
```

## 0. Design and plan with superpowers

Skip this step if the human gave paths to a spec and a plan they approved, or both were
approved earlier in this session.

1. Read the `principles` that are `in_checkout` (`factory-status --paths`); skip this when there
   are none. The product document is where the design starts from: for whom, and what the product
   is not. When one is not `on_base` yet, say that the agents get it only once it is merged.
2. Invoke `superpowers:brainstorming` with the human's description as the idea. Follow it
   fully: its questions, the design sections, the human's approval, the spec file. It ends
   by invoking `superpowers:writing-plans`; follow that too.
3. **Save both files out of git:** the spec in `docs.specs` and the plan in `docs.plans` from
   `factory-status --paths`, with the names the superpowers skills would use. **Do not commit
   them**, even where the skills say to: the issue carries both, and the factory commits
   them in its PR (`SPEC_IN_PR`). If the human asks to keep them in the repository instead,
   save them where the skills say and leave committing to the human.
4. At the **Execution Handoff** of `writing-plans`, ask the human to review the plan and
   choose **Subagent-driven** or **Native**, as the skill says. Remember the choice as
   `execution` (`subagent-driven` or `native`) and continue with step 1. **Do not invoke the
   execution sub-skill and do not implement anything here**: the factory implements, on the
   machine that builds.

**A conflict with a principle?** Before the design is approved, and again for the finished plan,
compare it with each of those documents. Quote the sentence and the part of the design that goes
against it, and let the human decide:

- change the design;
- keep it: the approved spec wins. Write in the spec that it is on purpose, and why, so that
  nobody takes it for a mistake later;
- change the principle first, in a pull request of their own. Leave it out of the plan: these
  files are protected, so a run that changes one is handed back.

**Gaps:** before the design is approved, also go through step 2, Gaps, so that the spec decides them.

**Removing something** (a function, endpoint, feature, integration)? Before the design is
approved, trace what it leaves unused (step 2, Removals) so the spec says whether that goes
too or stays for later. Settling it here saves a re-plan.

If the human stops before approving the design or the plan, stop too: no issue without both
approvals.

## 1. Find the two files

Use the paths the human gave, if any (relative to the current folder, which may be a linked
worktree). Otherwise look, newest first, in `docs.specs` and `docs.plans` from
`factory-status --paths`, then in `docs/superpowers/specs/` and `docs/superpowers/plans/`.
Show both paths.

## 2. Find gaps, trace removals, then estimate the size

Do this before anything is built. A run that grows past a limit, or that leaves code the
verifier calls dead, is handed back only after the agent has done the work.

### Gaps

For each value the change produces or accepts: what happens when it is missing, malformed or
unexpected? Ask what the spec does not decide, or write it down as accepted. The answers go into
the spec, and into the plan where they change it, and the human approves the changed text. A gap
that is left can stop the run with a question.

### Removals

If the plan removes code, find what only that code used, transitively: files and modules,
exports, DI or container bindings, routes, jobs, npm (or other) dependencies, config keys,
parameter-store or environment secrets, infrastructure, docs, and the tests of all of these.
Use Grep for each name; a thing still used elsewhere stays. Show the chain as a short list
and ask the human, for the chain as a whole or per part:

- **Remove it in this issue:** add it to the spec and plan (as a task the human approves),
  and its tests to `--test-change`.
- **Leave it for later:** add an "Out of scope" line to the spec naming what stays unused,
  and offer to create a follow-up issue now with `--hold`.

The factory never removes code the spec does not name, and its verifier does not hold that
against a run, so anything not decided here simply stays.

### Size

1. Read the limits: `MAX_CHANGED_LINES` (code), `MAX_TEST_LINES` (tests),
   `MAX_DELETED_LINES` (files deleted whole) and `PROTECTED_GLOBS`. The first of these files
   with an uncommented line wins: `config.conf` in the data folder, the hub's `config.conf`,
   the repository's `.factory/config.conf`, the kit's `defaults.conf`. `PROTECTED_GLOBS` in the
   repository's file adds to the kit's. The documents in `principles` are protected too.
2. Go through the plan task by task. For each, list the files it creates, changes or
   deletes, and a rough number of lines: code, tests, and deleted whole. Use the plan's own
   code blocks where it has them, and the current size of the files it changes or deletes.
   In files that are added or changed, count lines added plus removed, code and tests apart.
   A file deleted whole counts only toward `MAX_DELETED_LINES` (its current length).
   Lockfiles and snapshots are not counted.
3. Show the estimate as a small table (task, files, code lines, test lines, deleted lines).

Then:

- **A protected path in the plan:** the run would hand it back. Say so; that part needs the
  human, or the plan must avoid it.
- **Over about 80% of any limit:** propose a split along task boundaries. Each part must ship
  on its own: it builds, its tests pass, and it has its own checkable `done_when`. Prefer an
  order where earlier parts lay foundations (types, data access) and later parts use them.
  Wait for the human to approve the split. Then, per part, write a plan file holding that
  part's tasks verbatim, next to the original, named `<plan>-part-<k>.md`, with the first
  line `Part k of n of <plan file>; needs parts before it merged`. All parts use the same spec.
- **Under the limits:** say so in one line and continue.

## 3. Write the task contracts

Every issue the factory builds carries a task contract: a short, checkable agreement the
runner and the verifier hold the work to, and that a reviewer reads in the PR. The format is
described in `docs/plans/README.md` (written by `/factory:init`; if it is missing, read
`<kit>/templates/plans-readme.md`).

**Where:** one plan document per workstream in the repository, at
`docs/plans/<workstream>.md` (the `CONTRACT_GLOBS` of the config). Reuse an existing one when
this work continues its workstream; otherwise write a new one with:

- **Plan at a Glance:** Problem, Goal, In scope, Out of scope, Approach, First task;
- **Locked decisions:** a table of the choices made in the design;
- **Execution plan:** milestones and their tasks;
- **Task Contracts:** a fenced `yaml` list.

**One contract per issue**, so one per part of a split:

| Key | What to write |
|---|---|
| `id` | The workstream's short name and a two-digit number (`csv-export-t01`), unique across plans |
| `goal` | The one observable deliverable of this issue |
| `spec_refs` | The spec path and heading anchors the issue implements |
| `depends_on` | For a split, the id of the part before (part 1: `[]`); also any task of an earlier workstream that must be merged first |
| `non_goals` | What this issue must not do, from the spec's out-of-scope items and the other parts' work ("Excel export (t02)") |
| `acceptance` | Observable conditions, one per line, each one a reviewer or a test can check. Where a user can see it, write what they do and what they then see ("An empty name shows 'Name is required' and nothing is saved"), not how the code does it: the factory's tester tries each one in the running app. These replace `done_when` unless the human wants a shorter one |
| `verification` | Commands that only read or test and prove the acceptance, such as the new test file (`npm test -- test/export.test.ts`, `go test ./internal/export/`). The runner runs each one itself after the gates. Nothing that reaches outside the worktree (`gh`, `git push`, `curl`, `sudo`): such steps are done by hand |
| `risk` | `low`, `medium` or `high` |
| `scope`, `invariants`, `edge_cases` | Optional, when they help; `scope` is the paths from the size estimate |

**Validate:** `factory-plan validate docs/plans/<workstream>.md`. Fix every error (missing
key, placeholder, unknown dependency, refused command) before showing it. The contracts are
part of what the human approves in step 5.

## 4. Draft the handoff fields

Show them to the human in one message; for a split, one set of fields per part.

- `title`: short and imperative, what a reviewer sees in the PR list. The PR gets a `feat:`
  prefix automatically.
- `overview`: 2-4 plain English sentences on what the issue is and why, for a reader who has
  not seen the spec. It is printed as written at the top of the issue. Leave out done_when,
  scope and tests ("At a glance" shows those). It may not hold a factory marker comment.
- `done_when`: by default the contract's acceptance criteria (leave `--done-when` out). Give a
  shorter ONE line only if the human wants it; it must still name the test file or command
  and the observable result. If the acceptance criteria are not checkable, the plan is not
  ready: say so.
- `gate`: `full` by default; `fast` only for docs-only work.
- `execution`: the method the human chose at the Execution Handoff of `writing-plans`
  (`subagent-driven` or `native`). If they did not choose, ask.
- `--no-test`: only when the plan changes no behavior.
- `--test-change`: the existing tests that may change, below.

### Existing tests that may change

Existing test files are locked: a run may only add tests (`TESTS_ARE_LOAD_BEARING`). When the
plan removes or changes behavior that existing tests pin (deleting an API, changing a
default, renaming an export), find those test files with Grep (the removed or renamed names,
the changed values) and propose one `--test-change "<path>: <reason>"` for each.

- The reason says how far the change may go, on one line without backticks: "delete: covers only the removed getUserV1",
  "update the expected default from 10 to 20".
- List only files that must change. A test that merely imports a module that stays does not
  belong.
- The same goes for files that decide the checks: an existing `package.json` script,
  `tsconfig.json`, lint and test configuration. When the plan changes one, propose a
  `--test-change` line for it too; a new dependency needs none. A plan that adds a new
  configuration file to a folder that already exists would be handed back: the human adds that
  file first.
- None needed: say so in one line.

The human approves this list with the rest; it is pinned by the issue's hash, and every
other existing test stays locked.

## 5. Wait for approval

The human approves the contracts and that draft. Apply any edits they make (and validate
again after editing a contract).

## 6. Create the issue

The script fills in `<kit>/templates/issue-feature.md` (or the override in the data folder's
`templates/`); preview the body with `--dry-run` if the human wants to see it.

```bash
factory-feature --spec <spec> --plan <plan> --title "<title>" \
  --contract docs/plans/<workstream>.md#<id> --gate <gate> --execution <execution> \
  --overview "$(cat <<'OVERVIEW'
<overview>
OVERVIEW
)" [--done-when "<done_when>"] [--no-test] [--test-change "<path>: <reason>" ...] [--hold]
```

The heredoc is single-quoted so backticks and `$` in the overview reach the issue unchanged.
The other values are in double quotes, where the shell would run what is in backticks: write
the title, `done_when` and the reasons without backticks, `$` and double quotes.
The issue carries the contract, pinned by its hash with the spec and plan: the factory builds
from the issue, so it does not wait for the plan document to be committed. Add `--hold` if
the human wants the issue created but not queued yet.

**For a split**, create the parts in order, all queued (no `--hold`): each part's contract
depends on the part before, and the factory works out the order. A part waits until the part
before has a pull request, then builds on top of it (a stacked PR that shows only its own
changes); `factory restack` moves it onto the trunk once the part before merges. The human
reviews and merges from the bottom of the stack up. If the repository sets `STACKING=false`, a
part waits for the merge instead. Use `--hold` only when the human wants to decide later
whether a part runs at all.

## 7. Report

- The issue URL. For a split: every part, in order, and that they will be built one on top of
  the other, as stacked PRs to merge from the bottom up.
- That `/factory:run` (on this machine or another one with the factory installed) picks it up.
- The plan document: it is the team's view of the workstream, so suggest committing
  `docs/plans/<workstream>.md` in a small pull request of its own ("docs: plan
  <workstream>"), which the team can review while the factory builds. Give the commands; run
  them only if the human asks.

Do not start implementing in this session.
