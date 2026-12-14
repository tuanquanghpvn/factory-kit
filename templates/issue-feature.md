> Created by `/factory:new` from a design and a plan the human approved (superpowers
> `brainstorming` and `writing-plans`). Editing the spec or plan below invalidates the
> hash; the runner will then refuse this issue.

{{HANDOFF}}

## Summary

| | |
|---|---|
| **Done when** | {{DONE_WHEN}} |
| **Gate** | `{{GATE}}` |
| **Execution** | `{{EXECUTION}}` |
| **Needs a new test** | {{REQUIRES_TEST}} |
| **Base branch** | `{{BASE_BRANCH}}` |

{{CONTRACT}}

## Spec

<details><summary><code>{{SPEC_PATH}}</code></summary>

{{SPEC}}

</details>

## Plan

<details><summary><code>{{PLAN_PATH}}</code></summary>

{{PLAN}}

</details>

{{TESTS}}

## What happens next

1. The factory picks this issue up while it is labelled `factory:ready-to-implement`.
2. It implements the plan in its own worktree, runs the gates, proves the new tests fail
   without the change, and has a fresh session verify the diff.
3. It opens a draft PR. Review it: merge, or comment and add
   `factory:changes-requested` to have the factory address the comments.
