{{OVERVIEW}}

## At a glance

{{AT_A_GLANCE}}

## What happens next

1. The factory picks this issue up while it is labelled `factory:ready-to-implement`.
2. It implements the plan in its own worktree, runs the gates, proves the new tests fail
   without the change, and has a fresh session verify the diff.
3. It opens a draft PR. Review it: merge, or comment and add
   `factory:changes-requested` to have the factory address the comments.

---

## For the factory

> Read by the factory, not meant for people. The spec, plan, task contract and test list
> below are pinned by a hash: editing them makes the runner refuse this issue. The
> settings in the handoff block drive the run. The text above is a copy for reading;
> editing it changes nothing the factory builds (edits must come from someone in
> ALLOWED_AUTHORS).

<details><summary>Handoff, task contract, spec, plan and test changes</summary>

{{HANDOFF}}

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

</details>
