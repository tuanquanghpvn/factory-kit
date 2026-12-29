## What and why

<!-- What this changes, and the problem it solves. Link the issue: Fixes #123 -->

## Checklist

- [ ] `bash tests/run.sh --changed` passes, with tests for the change; suites that it names as not run: <!-- none, or their names -->
- [ ] `tsc`, shellcheck and `claude plugin validate --strict .` pass
- [ ] Docs updated, and a line under `## Unreleased` in CHANGELOG.md if users notice it
- [ ] No guarantee gets weaker (never merge, `ALLOWED_AUTHORS`, read-only tools, nothing written into the served repository), or the change says so here
