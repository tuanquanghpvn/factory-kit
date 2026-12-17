# Security policy

The factory runs Claude Code agents with a shell on your machine, on instructions that come
from GitHub issues. Its guardrails are described in [docs/security.md](docs/security.md),
with their limits.

## Supported versions

Only the latest release (the newest `factory--v*` tag) gets fixes. Update with
`claude plugin update factory@factory-kit`.

## Reporting a vulnerability

Please **do not open a public issue**. Report it privately with GitHub's
[Report a vulnerability](https://github.com/tuanquanghpvn/factory-kit/security/advisories/new)
form (the Security tab of this repository). Include the factory version (`factory status`
prints it), what an attacker controls (an issue, a comment, a label, a file in the served
repository, ...), and the steps or the run log that show it. Remove secrets and private
code from logs first: run logs can contain both.

This is maintained on a best-effort basis. You will get an answer as soon as possible, and
credit in the release notes if you want it.

## In scope

Ways to make the factory do what its guarantees say it does not, for example:

- running work from an issue, comment or label that someone outside `ALLOWED_AUTHORS`
  wrote, edited or applied;
- getting an agent past the allowlist or `hooks/guard.sh`: pushing, merging, using `gh`,
  reaching the network, writing outside its worktree, editing protected paths or locked
  tests;
- running a spec or plan other than the one approved (the hash pin);
- an independent reviewer turned on by a file in the served repository, or one that changes the
  code, the branch or GitHub;
- secrets reaching GitHub past the scrubber in a way the patterns should have caught;
- the factory writing into the served repository or its `.git`.

## Out of scope

Weaknesses in Claude Code, superpowers, Codex, GitHub or the tools the agents run, unless the
factory makes them worse; what a reviewer script of your own does, since it runs with your
rights; and what the docs already list as a limit (for example, the
scrubber works by patterns and is a safety net, not a guarantee).
