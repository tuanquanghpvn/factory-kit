# The tester: how to start and use the app

Before its verifier the factory can have a fresh Claude session use the running app and try
each acceptance criterion. It needs a start command, a skill that says how to use the app, and
what the tester may use. Draft all three from what the repository has, try them once, and let
the human decide.

## Steps

1. **Current state.** Look for `.claude/skills/verify/SKILL.md`. If it is there, read it and ask
   whether it is meant for this: the tester is on for
   every run once that file is on the base branch, whoever wrote it, and `TESTER=off` in
   `config.conf` in the data folder turns it off on this machine.

2. **The start command.** Read `package.json` scripts, `Makefile`, `Procfile`, compose files,
   README. Propose `APP_START_CMD`, and `APP_READY_CMD` when there is a health page:
   - It starts the app **on this machine, for development**, stays in the foreground and
     listens on `$PORT`. An app with a fixed port needs a flag or a variable for it
     (`vite --port "$PORT" --strictPort`).
   - **Never a deploy**, nothing that reaches a shared or production system, and no command
     whose effect you do not know. Read what a script does before you propose it. If the app
     only runs against a shared system, leave the start command out and say why.
   - It has to work in a fresh copy of the repository: no `.env`, no database there. If it
     needs them, propose a small script that makes local ones, for the human to write or
     approve.
   - A command-line tool, a library or serverless handlers need none.

3. **The skill.** Copy `<kit>/templates/verify-skill.md` (`<kit>` is `.kit` in
   `factory-status --paths`) to `.claude/skills/verify/SKILL.md` and fill it in: how to use
   the app with one real example each, test data and local accounts, what never to do. Ask the
   human for what the repository does not say, above all **what must never be done**. No
   secrets and no personal data in it.

4. **What the tester may use.** By itself it only reads files. Propose `TESTER_TOOLS` for
   what the skill needs, as narrow as it goes: `Bash(curl:*)` for an API, the project's own
   command for a tool, a browser tool that the human has (`mcp__playwright`). The human
   decides. It goes in `config.conf` in the data folder, never in the repository.

5. **Show it, then write it** on the human's yes: the two settings in
   `.factory/config.conf` (without that file, in `config.conf` in the data folder), the
   skill, `TESTER_TOOLS`.

6. **Try it once.** Show the start command again, say that it runs now on this machine, and run
   `factory-app -- <one example of the skill>`, such as
   `factory-app -- bash -c 'curl -fsS "http://localhost:$PORT/"'`. Without a start command, run one
   example of the skill. It does not get ready: show what it printed, correct the settings or
   the skill with the human, and try again. Do not change the app.

7. **Say what is left:** the human commits `.claude/skills/verify/SKILL.md` and
   `.factory/config.conf` in a pull request. The tester is on once that is merged and this
   checkout is up to date. Every other machine that builds needs its own `TESTER_TOOLS`.
   With a tool that takes pictures, say that they stay on this machine, and that `PR_PICTURES=true` in the hub shows them in the
   pull requests of a private repository. Set it only when they ask: pictures can show private data.
