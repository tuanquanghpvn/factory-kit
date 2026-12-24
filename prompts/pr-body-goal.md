Closes #{{ISSUE}}

{{SUMMARY_REGION}}

{{GOAL_RESULT}}

{{TEST_CHANGES}}

<details><summary>Evidence, as the runner recorded it when it opened this PR</summary>

```text
{{GATES_LINE}}
{{MEASURE_LINE}}
FACTORY_VERIFY: verdict=accepted (fresh session, round {{ROUND}} of {{MAX_ROUNDS}})
```

- What measures it (locked during the work; approved: {{MEASUREMENT_STATUS}}): {{LOCKED_FILES}}
- Diff: {{DIFF_STATS}}
- Run `{{RUN_ID}}`, logs on the machine that ran it: `{{RUN_DIR}}`

</details>

<details><summary>The verifier's report</summary>

{{VERIFY_FINDINGS}}

</details>

<details><summary>The implementer's notes (the author's own account: weigh it accordingly)</summary>

{{IMPL_SUMMARY}}

</details>

<sub>Draft opened by the local factory. A human reviews it and decides; the factory never merges.</sub>

<!-- factory-pr:v1 impl_base={{IMPL_BASE}} base_sha={{BASE_SHA}} trunk={{TRUNK}} stacked_on={{STACKED_ON}} locked_tests={{LOCKED_CSV}} -->
