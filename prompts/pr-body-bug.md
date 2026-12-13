Closes #{{ISSUE}}{{ORIGIN_LINE}}

> Draft opened by the local factory. A human reviews it and decides; the factory never merges.

## Bug

{{TITLE}}. Done when: {{DONE_WHEN}}

## Root cause ({{ROOTCAUSE_STATUS}})

{{ROOTCAUSE}}

## Evidence (produced by the runner, not by the agent)

```text
{{REPRO_LINE}}
{{GATES_LINE}}
{{PROOF_LINE}}
FACTORY_VERIFY: verdict=accepted (fresh session, round {{ROUND}} of {{MAX_ROUNDS}})
```

- Regression tests (added before the fix, locked while fixing): {{LOCKED_TESTS}}
- Fix diff: {{DIFF_STATS}}
- Run `{{RUN_ID}}`, logs on the machine that ran it: `{{RUN_DIR}}`

{{TEST_CHANGES}}

## Verifier findings

{{VERIFY_FINDINGS}}

## Fixer's summary (the author's own account: weigh it accordingly)

{{IMPL_SUMMARY}}

<!-- factory-pr:v1 impl_base={{IMPL_BASE}} base_sha={{BASE_SHA}} locked_tests={{LOCKED_CSV}} -->
