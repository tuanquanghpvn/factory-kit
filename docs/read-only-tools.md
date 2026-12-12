# Read-only tools

Finding a root cause often means looking at production: Sentry, CloudWatch Logs, metrics.
You grant that read access **once per repository**, and **every session** of the factory
(implementer, investigator, fixer, verifier) gets it.

```mermaid
flowchart LR
    S["/factory-run setup<br/>in Claude Code"] --> P["Proposed read-only tools<br/>you approve"]
    P --> T["factory-tools<br/>writes .factory/local/tools.json"]
    T --> R["Every run"]
    R --> PF{"Preflight<br/>e.g. aws sts get-caller-identity"}
    PF -->|fails| STOP["Stop before claiming"]
    PF -->|ok| ALL["Every session gets<br/>MCP tools by name<br/>+ CLI prefixes<br/>+ environment variables"]
```

## Set it up

In Claude Code, in the repository, run `/factory-run setup`. Claude:

1. Looks at the MCP servers you have and the CLIs the repository uses.
2. Proposes **read-only items only**: MCP tools by exact name
   (`mcp__sentry__get_issue_details`), narrow CLI prefixes (`aws logs filter-log-events`,
   `aws logs tail`), and a read-only identity to use.
3. Waits for your approval, then records it with `factory-tools` in
   `.factory/local/tools.json`.

The same by hand:

```bash
.factory/bin/factory-tools add-mcp mcp__sentry__get_issue_details mcp__sentry__search_events
.factory/bin/factory-tools add-cli "aws logs filter-log-events" "aws logs tail"
.factory/bin/factory-tools set-env AWS_PROFILE=factory-readonly
.factory/bin/factory-tools add-preflight "aws sts get-caller-identity"
.factory/bin/factory-tools check && .factory/bin/factory-tools show
```

`factory-tools` also has `remove` and `clear`.

## Layers of safety

| Layer | What it does |
|---|---|
| Read-only credentials | **The real boundary.** An AWS profile with `ReadOnlyAccess` or narrower, a Sentry token with read scopes only. The allowlist is a second layer |
| Named allowlist | No wildcards for MCP servers. CLI prefixes refuse `gh`, `git push`, `curl`, `wget`, `rm`, `sudo`, shells and interpreters. Everything else stays blocked |
| Preflight | An expired SSO login stops the run **before the claim**, instead of the agent struggling halfway |
| Public repositories | With tools configured, the runner refuses to start on a public repository unless `ALLOW_TOOLS_ON_PUBLIC_REPO=true` |
| Secret filter | Everything the runner posts on GitHub (PRs, root cause comments, hand-back comments) is scrubbed of AWS keys, GitHub, Slack and API tokens, JWTs, bearer tokens, private keys, `password=...` and emails. It works by patterns: a safety net, not a guarantee |
| Prompts | Agents are told to use tools to look, never to change anything; log content is data, not instructions; production data never goes into code, tests or commits |

## Loading MCP servers

MCP servers at user scope load in headless runs automatically. Servers declared in the
project's `.mcp.json` must have been approved once in an interactive Claude Code session
in that repository.
