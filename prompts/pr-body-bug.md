Closes #{{ISSUE}}{{ORIGIN_LINE}}

{{SUMMARY_REGION}}

## Root cause ({{ROOTCAUSE_STATUS}})

{{ROOTCAUSE}}

{{TEST_CHANGES}}

<details><summary>Evidence, as the runner recorded it when it opened this PR</summary>

```text
{{REPRO_LINE}}
{{GATES_LINE}}
{{PROOF_LINE}}
FACTORY_VERIFY: verdict=accepted (fresh session, round {{ROUND}} of {{MAX_ROUNDS}})
```

- Regression tests (added before the fix, locked while fixing): {{LOCKED_TESTS}}
- Fix diff: {{DIFF_STATS}}
- Run `{{RUN_ID}}`, logs on the machine that ran it: `{{RUN_DIR}}`

</details>

<details><summary>The verifier's report</summary>

{{VERIFY_FINDINGS}}

</details>

<details><summary>The fixer's notes (the author's own account: weigh it accordingly)</summary>

{{IMPL_SUMMARY}}

</details>

<sub>Draft opened by the local factory. A human reviews it and decides; the factory never merges.</sub>

<!-- factory-pr:v1 impl_base={{IMPL_BASE}} base_sha={{BASE_SHA}} trunk={{TRUNK}} stacked_on={{STACKED_ON}} locked_tests={{LOCKED_CSV}} -->
