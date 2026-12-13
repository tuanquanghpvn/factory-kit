Closes #{{ISSUE}}

> Draft opened by the local factory. A human reviews it and decides; the factory never merges.

## Done when

{{DONE_WHEN}}

## Evidence (produced by the runner, not by the agent)

```text
{{GATES_LINE}}
{{PROOF_LINE}}
FACTORY_VERIFY: verdict=accepted (fresh session, round {{ROUND}} of {{MAX_ROUNDS}})
```

- Diff: {{DIFF_STATS}}
- {{SPEC_NOTE}}
- Run `{{RUN_ID}}`, logs on the machine that ran it: `{{RUN_DIR}}`

{{TEST_CHANGES}}

## Verifier findings

{{VERIFY_FINDINGS}}

## Implementer's summary (the author's own account: weigh it accordingly)

<!-- Rulings the implementer made where the plan was silent are listed in it. -->

{{IMPL_SUMMARY}}

<!-- factory-pr:v1 impl_base={{IMPL_BASE}} base_sha={{BASE_SHA}} locked_tests={{LOCKED_CSV}} -->
