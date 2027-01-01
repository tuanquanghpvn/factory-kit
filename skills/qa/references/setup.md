# QA: the setup, once for each project

QA needs a skill that says how to use DEV, the limits for this machine, and a test account of its own. Draft all of
it from what the repository has, and let the human decide. `factory-qa --check-setup` prints what is missing, and
where the files are. With `/factory:qa setup` go through what is there, and change only what the human wants.

## Steps

1. **Read first.** Addresses of DEV, how people sign in, API routes, table and log names, existing skills such as
   `.claude/skills/verify*`, `CLAUDE.md`. Never open `.env` files or credentials. Say in a few lines what you found.

2. **Ask for the rest, one question at a time:** what data the tests need, which operations cost money or take
   long, the 3 to 5 main flows that must work before every release, and **what must never be done on DEV**.

3. **The test account.** QA never uses the account of a person. Without one, show the steps to make it **in this
   project** (the sign-up page, or the command of its identity service), and let the human do them. It is not an admin, and its
   password is used nowhere else: the model reads it while it tests. The human then makes the file
   `accounts_file` of `--check-setup` themselves:

   ```bash
   (umask 077; ${EDITOR:-nano} "<accounts_file>")
   ```

   with one line for each value, such as `QA_USER=...` and `QA_PASSWORD=...`. Names begin with `QA_`. **Never ask for a value in the
   conversation, and never read that file.** A product without sign-in needs none.

4. **The limits**, for `config.conf` in the data folder (`.data` in `factory-status --paths`), never in the repository:

   | Setting | What |
   |---|---|
   | `QA_HOSTS` | The hosts of DEV, with a space between them: `"dev.example.com api.dev.example.com"`. `*.dev.example.com` for all below it. Also the host of the sign-in page. **Never one of production** |
   | `QA_TOOLS` | What the agent may use, as narrow as it goes: `"Bash(curl:*) mcp__playwright"` |
   | `QA_CHECK_CMD` | A command that gives 0 when DEV can be used: `'curl -fsS https://api.dev.example.com/health'` |
   | `QA_AWS_PROFILE` | Only when logs or tables are needed, with `Bash(aws:*)` in `QA_TOOLS` |

   - **The browser:** look which browser tool the human has. When it has a list of allowed hosts of its own
     (`--allowed-origins` of the Playwright server), set that to the same hosts: a link or redirect can lead a browser
     where the kit cannot see it. A browser with the sign-ins of a person is not for this: use one with an empty profile.
   - **AWS:** a profile that can only read. Show `aws sts get-caller-identity --profile NAME` and ask what its role
     may do. One that can deploy or write is refused: say which policy a reading one needs, and let the human make it.

5. **The skill.** Copy `<kit>/templates/verify-dev-skill.md` (`<kit>` is `.kit` in `factory-status --paths`) to
   `.claude/skills/verify-dev/SKILL.md` and fill it in, with one real example each. Keep the heading `## Main flows` with its
   list: the script reads it. Take out parts that do not apply, and keep `## Costly operations` only when there are
   some. No secrets and no personal data in it.

6. **Show everything, then write it** on the human's yes: the skill and the settings.

7. **Try it.** `factory-qa --check-setup` must end with 0. Show `QA_CHECK_CMD` and, on a yes, run it once. The first
   `--run` shows whether the sign-in works: suggest to begin with one small pull request, `/factory:qa N`.

8. **Say what is left:** the human commits `.claude/skills/verify-dev/SKILL.md` in a pull request. Until it is merged, QA
   uses the one in this checkout. Every other machine needs its own settings and accounts.
