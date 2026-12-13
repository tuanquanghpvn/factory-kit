# Security

The factory runs agents with a shell on your Mac, on instructions that come from GitHub
issues. This page lists what keeps that safe, from the strongest layer to the weakest, and
where the limits are.

## Layers, strongest first

1. **GitHub branch protection and read-only credentials.** Require pull requests on the
   main branch and block force pushes. Production access, if any, uses identities that can
   only read ([read-only tools](read-only-tools.md)). These hold even if every layer below
   fails.
2. **Deterministic checks after every round**, run by the runner, not the agent: protected
   paths, diff size, no edits to existing or locked tests (beyond the files the approved
   issue lists, [hash-pinned](how-it-works.md#existing-tests-that-may-change)), gates, and
   `prove-test.sh`. A
   fresh verifier session reviews the diff without the author's story.
   ([How it works](how-it-works.md#the-work-check-verify-loop))
3. **Unattended permission mode with an allowlist** (`dontAsk`). Agents can edit files,
   commit, run the package manager, tests and read-only git commands. They cannot
   `git push`, use `gh`, `git merge`, `git rebase`, `git worktree` or `git switch`, run
   `curl`, `wget` or `sudo`, or use the web fetch and search tools. The verifier cannot edit
   or commit at all.
4. **A role-aware `PreToolUse` hook** (`hooks/guard.sh`): blocks protected paths, edits to
   existing tests, writes outside the worktree, and per role the investigator's writes to
   product code and the fixer's edits to the locked regression test. The hook is a second
   layer; the checks in 2 are what count.

## The plugin and the agents

- **The factory plugin is off in the agents' sessions.** Each role's settings, passed with
  `--settings`, turn off `factory@factory-template` (and a development copy,
  `factory@inline`). Those settings outrank yours, so an agent never sees the factory's
  skills or its scripts on `PATH`, while superpowers and your other plugins still load.
- **Only the loaded superpowers' helper scripts are allowed.** The working roles may run
  superpowers' helper scripts by absolute path, and only those of the copy Claude Code
  loads ([configuration](configuration.md#permissions-for-superpowers-scripts)): not old
  cached versions, not other plugins' scripts with the same names.
- **The guard hook runs only in the agents' sessions.** It is passed with `--settings` too;
  the plugin declares no hooks, so nothing of the factory runs in your own sessions.
- **The factory's data is out of the agents' reach.** The hub and the other worktrees lie
  outside the claimed worktree, where the guard hook blocks every write.

## Who can make the factory work

- **Only issues by `ALLOWED_AUTHORS` run.** The author and the last editor of the body must
  both be listed (default: your `gh` account). Otherwise the runner refuses and writes
  nothing back.
- **What you approved is what runs.** The spec and plan, or the bug report, are pinned by a
  SHA-256 hash in the issue. Any later edit makes the hash mismatch and the issue is handed
  back.
- **Approvals are checked.** A root cause counts as approved only if someone in
  `ALLOWED_AUTHORS` put `factory:ready-to-implement` back after the investigation. Only
  their comments reach the fixer.
- **Review requests are checked the same way.** `factory:changes-requested` counts only
  when someone in `ALLOWED_AUTHORS` applied it. By default every reviewer's PR comments
  then reach the agent (`REVIEW_COMMENTS_FROM=everyone`), so on a private repository
  your collaborators can steer a revision you start. On a public repository, where anyone
  can comment, only collaborators' comments are used. Set `REVIEW_COMMENTS_FROM=allowed`
  to take only your own. A review comment cannot change the rules: an item asking to break
  one is declined, and the runner checks the result as strictly as the first run.
- **The factory never merges.** The result is always a draft PR.

## What leaves your machine

- Issues, labels, comments, the branch and the draft PR, plus optionally the claim commit
  and the feature's spec and plan ([what reaches GitHub](configuration.md#what-reaches-github)).
- Everything the runner posts is scrubbed of AWS keys, GitHub, Slack and API tokens, JWTs,
  bearer tokens, private keys, `password=...` values and emails. The filter works by
  patterns: a safety net, not a guarantee. For truly sensitive data, rely on narrow
  credentials and a private repository.
- With read-only tools configured, the runner refuses to start on a public repository
  unless `ALLOW_TOOLS_ON_PUBLIC_REPO=true`.
- Logs, transcripts and the hub stay on your machine. `factory history share` writes a
  copy only when you ask, numbers and categories only unless you add `--with-text`.

## Limits

- Agents can still run `node` and the package manager, which can reach the network (for
  example `npm install`). The allowlist limits what they are told they may do; it is not a
  sandbox. Run the factory only on repositories and issues you trust.
- Text in issues, comments and logs is treated as data, and the prompts say so, but prompt
  instructions are not a security boundary. The author checks are.
- Each bug takes at least three Claude sessions (investigate, fix, verify), all on your
  Claude plan's usage. Background sessions in parallel use it proportionally faster.
