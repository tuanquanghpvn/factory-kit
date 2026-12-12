# Read-only tools for every session (once per repository)

Every factory session in this repository (feature implementer, bug investigator, bug
fixer, verifier) can be given read access to MCP tools and CLI commands. Decide with the
human exactly which ones. This is done once; change it later the same way.


1. **Current state.** Run `.factory/bin/factory-tools show`. Check visibility with
   `gh repo view --json visibility`. On a PUBLIC repository warn the human: what the
   runner posts on GitHub could include production data (it is scrubbed, but by
   patterns), and the runner refuses to start with tools configured unless they set
   `ALLOW_TOOLS_ON_PUBLIC_REPO=true`.

2. **Inventory.**
   - MCP servers whose tools you can see in this session, and which of them this repo
     actually uses (error tracking, logs, metrics, tickets).
   - CLIs the repo relies on: read `README`, `CLAUDE.md`, scripts, infrastructure folders,
     CI files; check each with `command -v`.

3. **Propose read-only items only**, each with one line on why it helps debugging:
   - **MCP tools by exact name** (`mcp__<server>__<tool>`), only ones that read: get,
     list, search, find, describe, query. Never tools that create, update, delete,
     resolve, assign, comment or trigger anything.
   - **CLI command prefixes** that only read, as narrow as practical, for example
     `aws logs filter-log-events`, `aws logs tail`, `aws cloudwatch get-metric-data`,
     `aws ecs describe-services`, `kubectl get`, `kubectl describe`, `kubectl logs`.
   - **Never** commands that print secrets or change state: `aws secretsmanager`,
     `aws ssm get-parameter`, `kubectl get secret`, `kubectl exec`, anything with
     `put`, `create`, `delete`, `update`, `apply`, `scale`, `restart`.
   - **Credentials.** Read-only is enforced by the identity, not by this list. Recommend a
     read-only identity: an AWS profile with `ReadOnlyAccess` or narrower (for example
     `CloudWatchLogsReadOnlyAccess`), a Sentry token with read scopes only. Set it as
     session environment (`AWS_PROFILE=...`) and add a preflight such as
     `aws sts get-caller-identity`, so an expired login stops the run before it starts.
   - **Loading.** MCP servers at user scope load in headless runs automatically. Servers
     from the project's `.mcp.json` must have been approved once in an interactive
     Claude Code session in this repository.

4. **Show the whole proposal in one message and wait for approval.** Apply the human's
   edits.

5. **Record it:**
   ```bash
   .factory/bin/factory-tools add-mcp mcp__sentry__get_issue_details mcp__sentry__search_events
   .factory/bin/factory-tools add-cli "aws logs filter-log-events" "aws logs tail"
   .factory/bin/factory-tools set-env AWS_PROFILE=factory-readonly
   .factory/bin/factory-tools add-preflight "aws sts get-caller-identity"
   .factory/bin/factory-tools check
   .factory/bin/factory-tools show
   ```
   Report the final list, and that every factory session in this repository now has it.
