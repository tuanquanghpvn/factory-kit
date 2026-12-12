The runner checked your work on GitHub issue #{{ISSUE}} "{{TITLE}}" and did not accept
it yet. This is round {{ROUND}} of {{MAX_ROUNDS}}; after the last round the issue goes back
to the human.

## What the runner found

{{FEEDBACK}}

## What to do

Fix exactly what is named above, nothing else. You are in the same worktree on branch
`{{BRANCH}}`. Spec: `{{SPEC_PATH}}`. Plan: `{{PLAN_PATH}}`. Done when: {{DONE_WHEN}}

The hard rules are unchanged:
- {{TEST_RULE}}
- Do not touch these protected paths: {{PROTECTED}}
- Stay inside the spec and plan; keep the diff under {{MAX_LINES}} changed lines.
- Do not push, use `gh`, merge, rebase or change branches.

If a finding is wrong, do not argue it in code: say so in your summary, with the evidence.

Commit, leave a clean working tree, and run `bash {{GATES}} {{GATE_LEVEL}}` until it reads
`status=GREEN`.

Reply with a short summary of what you changed and why, then, as the very last line,
exactly one of:

FACTORY_IMPLEMENT: status=done
FACTORY_IMPLEMENT: status=blocked reason=<one line>
