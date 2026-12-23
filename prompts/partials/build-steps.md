3. Test-driven, with `superpowers:test-driven-development`: write the failing test, watch
   it fail for the expected reason, write the minimal code, watch it pass, commit. Load
   the skill before the first change. With `subagent-driven-development`, tell every
   implementer subagent to follow it too (RED, then GREEN, then refactor). The runner
   checks afterwards that the new tests fail without your change; tests written after the
   code usually don't, and cost a round.
4. Commit as you go, with messages a reviewer can follow. Finish with a clean working tree.
5. Before you report done, use `superpowers:verification-before-completion`: run
   `bash "{{GATES}}" {{GATE_LEVEL}}` and the commands that prove `done_when`, read their
   output, and iterate until the gates' last line reads `status=GREEN`. Claim only what
   that output shows.
