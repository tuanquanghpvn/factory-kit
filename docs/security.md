# Security

The factory runs agents with a shell on your Mac, on instructions that come from GitHub
issues. This page lists what keeps that safe, from the strongest layer to the weakest, and
where the limits are.

## Layers, strongest first

1. **GitHub branch protection and read-only credentials.** Require pull requests on the
   main branch and block force pushes. Production access, if any, uses identities that can
   only read ([read-only tools](configuration.md#read-only-tools)). These hold even if every layer below
   fails.
2. **Deterministic checks after every round**, run by the runner, not the agent: protected
   paths, diff size, no edits to existing or locked tests (beyond the files the approved
   issue lists, [hash-pinned](running.md#issues-and-task-contracts), or an
   [answer](#who-can-make-the-factory-work) of yours allows), no change to what decides the checks
   (configuration, `package.json` scripts) without the same permission, gates, and
   `prove-test.sh`. A
   fresh verifier session reviews the diff without the author's story. [Independent
   reviewers](#independent-reviewers) are an addition to both, never a replacement.
   ([How it works](../README.md#how-it-works))
3. **Unattended permission mode with an allowlist** (`dontAsk`). Agents can edit files,
   commit, run the package manager, tests and read-only git commands. They cannot
   `git push`, use `gh`, `git merge`, `git rebase`, `git worktree` or `git switch`, run
   `curl`, `wget` or `sudo`, or use the web fetch and search tools. The verifier cannot edit
   or commit at all. [Auto mode](#auto-mode) replaces the allowlist for the agents that write
   code, when you turn it on.
   With [each run in a container](#each-run-in-a-container) a border that does not depend on the agent's
   tools comes on top.
4. **A role-aware `PreToolUse` hook** (`hooks/guard.sh`): blocks protected paths, edits to
   existing tests, writes outside the worktree, and per role the investigator's writes to
   product code and the fixer's edits to the locked regression test. The hook is a second
   layer; the checks in 2 are what count.
   It also allows one thing that a list of commands cannot describe: the agents that write code may
   delete files that the work itself made. That is a plain `rm` of files named one by one, each in
   `.factory-context/scratch/` or neither known to git nor ignored by it. Files in git, ignored ones
   (`.env`, `node_modules`), protected paths, folders, links and anything outside the worktree are not
   covered.

## Auto mode

`IMPLEMENT_PERMISSION_MODE=auto` in the hub runs the investigator, the implementer and the fixer
in Claude Code's [auto mode](https://code.claude.com/docs/en/permission-modes.md). An agent then
needs no allowlist entry for each command of your project: a classifier model looks at what the
allowlist does not name, and blocks what it finds risky. It is off by default, and a repository's
shared config cannot turn it on.

**Use it only inside a container or a virtual machine** that holds the checkout and no
credentials that matter: [each run in a container](#each-run-in-a-container) is made for it. The classifier is a model and can be wrong: any command it lets through
runs with your rights, and can reach the network and what your user can reach.

What stays as it is:

- **The deny list and the guard hook.** Claude Code applies both before the classifier. A deny
  rule matches only the usual form of a command, so in auto mode the guard also looks for the
  denied commands in others: `git -C . push`, `/usr/bin/curl`, `bash -c "gh ..."`. It reads the
  text of the command: a name put together at run time gets past it.
- **MCP tools: only the granted ones.** The guard blocks every other MCP tool. The commands you
  granted with `factory tools` are no limit here: the classifier may allow others of that program,
  so read-only credentials matter even more.
- **The checks after every round, the verifier, the tester and the reviewers**, which keep `dontAsk`.

Tools that run commands past the hook or act outside the worktree (`Monitor`, `PowerShell`, Code
Mode, cloud tasks, publishing) are denied by name. Claude Code itself ignores broad allow rules in
auto mode, such as `Bash(node:*)`: the classifier sees those commands too.

Nobody answers prompts, so a refused action just does not run. When Claude Code ends the turn
after many refusals, or because its safety check does not answer, the issue is
[handed back](troubleshooting.md#an-issue-was-handed-back) (`auto_mode_stopped`) with the refused
actions. Where auto mode is not available, Claude Code starts in its default mode, which allows
only the allowlist; the log says so. `run.json` records the mode of every call, and
`factory stats` compares the hand-back rate and the cost per run of the modes you used.

## Files in the repository

The factory writes into the repository only what you ask `/factory:init` (`factory init
--shared`) to write, for you to commit: `.factory/config.conf`, `docs/plans/README.md`, a marked
section of `AGENTS.md`, and the [principles documents](configuration.md#principles-documents) whose
text you approved. `factory routines new` writes one more when you type it: a
[routine](running.md#a-routine-of-your-own) in `.factory/routines/`. A run writes nothing there, and
neither do `/factory:init` and a routine unasked.

`.factory/config.conf` is read as data, never run: plain `KEY=VALUE` lines, no expansion,
and only keys that describe the repository (gates, test layout, limits). Trust settings
(`ALLOWED_AUTHORS`, `FACTORY_ACCOUNT`, `AGENT_ANSWERS`, whose review comments count, tools, budgets, the permission mode)
are refused there, and
its `PROTECTED_GLOBS` can only add paths. So a commit to the repository can change which
commands the gates run, as `package.json` scripts always could, but not who may queue work
or what is protected. Agents cannot edit `.factory/**`. One setting there does move protection:
the files that `PRINCIPLES` names are protected, and one it no longer names is not. `PRINCIPLES` in your
hub wins over it.

The principles documents steer the agents, and the threat model can accept a risk, so they have the
same guard: no run may change or add one, the runner checks that in the diff, and every agent is sent to
the version on the base commit, not the one on the branch. Whoever may merge to your base branch
decides what they say. In a public repository everybody reads your threat model: write
rules and accepted risks in it, never an open weakness.

Task contracts are input like the spec: pinned by the issue's hash, and their
`verification` commands run in the worktree with the same permissions as the gates. A
command that reaches outside it (`gh`, `git push`, `curl`, `wget`, `ssh`, `scp`, `sudo`,
`kubectl`, `docker push`, `terraform apply`) is refused when the contract is validated.

## Force pushes

The runner never force-pushes, and the steward merges the base into a branch instead of rewriting it. `factory restack` does, and only to the factory's own
branch of an open stacked PR (`factory/feat-N`), to replay that PR's commits onto the
branch or trunk it builds on. Every such push uses `--force-with-lease` on the commit it
read, so a push by anyone else in between makes it fail and change nothing. It runs the
gates on the result and says on the PR what moved. Branch protection on the trunk is not
affected: nothing is ever pushed to it.

That is about branches. With `SAVED_WORK=remote` the runner also writes to refs of the factory's own,
`refs/factory/saved/<branch>`, which are neither branches nor tags. Each push there is an ordinary
one: the new commit is a child of the one before, so origin refuses it when another machine was
faster, and nothing is overwritten. Only deleting such a ref, when the pull request opens or the
issue is released, uses a lease on the commit that was read.

A machine deletes its own copy of work it shared (worktree, branch, saved state) only when GitHub shows
that it is not needed: origin has work that follows from it and that the factory's last comment names, a
comment released it, or a pull request of the factory holds its commits. A ref that is only gone proves nothing.

## Saved work on origin

`SAVED_WORK=remote` lets any machine continue what was handed back or paused, and fix a bug whose
root cause you approved ([running](running.md#continuing-on-another-machine)). It is off by default,
and only the hub can turn it on, not the repository's shared config.

**What is pushed:** the commits so far, every file of the worktree that git does not ignore, also
uncommitted and untracked ones, and the saved state (question, reason, summary, reviewers' findings,
root cause report; scrubbed). The uncommitted files are in the factory's ref only, never on a
branch. No pull request shows the ref and an ordinary clone does not bring it, but **whoever can read
the repository can fetch it**, and GitHub can keep commits for a while after a ref is deleted.

**What stays on the machine instead**, with the reason in the hand-back comment, and nothing is
pushed at all:

- a file such as `.env`, `prod.env`, `.npmrc`, `*.pem` or `credentials.json` (not `.env.example` or `env.ts`),
  or something in the files, the commits or their messages that looks like a private key, a token, a
  password with a value, or a URL with a password in it, when origin does not have it yet. It works by patterns: a safety net, not a guarantee;
- a change of a protected path, a link that leaves the repository, a git repository inside it;
- anything on a public repository, or when GitHub does not say that it is private, unless
  `ALLOW_SAVED_WORK_ON_PUBLIC_REPO=true`;
- anything when `origin` pushes anywhere but to the repository that GitHub reports, on that host. An SSH host alias
  (`git@github-work:me/demo.git`) counts as another host, since it can lead anywhere: use the real address, or, when everyone may
  read the work anyway, `ALLOW_SAVED_WORK_ON_PUBLIC_REPO=true`, which lets any SSH host with the same owner and name pass. Such
  a machine does not claim shared work either.

**What another machine checks** before it uses any of it, as input it does not trust:

- **Who put it there.** The hand-back comment names the commit with all that was saved. Only the last such
  comment counts, by the factory's account or someone in `ALLOWED_AUTHORS`: older work does not come
  back, and what was released or is in its pull request is void, which the factory says in a comment too.
  When anyone else edited or deleted a comment of theirs after it, the work is refused, also on the machine that
  saved it: the comment could have said that it was released. All this is checked before
  the work is fetched, so whoever can only push can neither put work there nor make machines download it. So machines that use
  different GitHub accounts need each other's in `ALLOWED_AUTHORS`.
- **Its form.** Only files with known names are read, at most 1 MB each. The state is JSON, each value must
  have its form, and it is never run or sourced. The commits must belong together and start from a commit that the base branch has on
  origin, and the approved content must be the one of the issue, as for any saved work.
- **Its files.** Again no protected path (Claude Code would load `.claude/settings.json`), no link that
  leaves the repository or has `..` after a folder, nothing in the folder of the runner's own files. In the hub only
  `parked/N/`, `bugs/N/` and `saved/N.json` are written, under names that do not come from origin.

Nothing of it runs while it is checked. After that the run is like any other: it installs the
dependencies and runs the gates on that code. The approvals stay as they are: a fix still needs the
label from someone in `ALLOWED_AUTHORS`, put on after the root cause. It counts only for the investigation that the
factory's last root cause comment names, and not when that comment was deleted, or edited by someone else.

Whoever can push can still delete the ref, or put a claim on it. That stops other machines, but the one
that saved the work keeps it. With `SAVED_WORK=local` origin is not asked for any of this, except about work
that this machine shared before the setting changed, and by `factory release --claim`.

## The plugin and the agents

- **The factory plugin is off in the agents' sessions.** Each role's settings, passed with
  `--settings`, turn off `factory@factory-kit` (and a development copy,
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
- **The factory's own account decides nothing.** With `FACTORY_ACCOUNT` set
  ([how](running.md#a-github-account-for-the-factory)), that account is never one of `ALLOWED_AUTHORS`,
  also when the list names it: its label approves no root cause and asks for no changes, and its
  comments answer nothing. An issue it wrote runs only when someone in `ALLOWED_AUTHORS` put
  `factory:ready-to-implement` on it after its title and body were last edited, by GitHub's times; a label
  from the same second as the edit does not count. The approval is of the text: who puts the label back
  later does not matter while the text stays. It ends when someone in `ALLOWED_AUTHORS` takes the label
  off again before a run claimed the issue (a removal within 10 seconds of `factory:in-progress` by the
  same account is the claim). Where gh is signed in as a person, the factory looks at this before it puts the
  label on itself. A request for changes stands the same way, from when the pull request was last handed
  over. Without `FACTORY_ACCOUNT` the account that runs is one of
  the people, and GitHub cannot tell the factory from you.
- **What you approved is what runs.** The spec, plan and task contract, or the bug report, are pinned by a SHA-256 hash in the issue. Any later edit makes the hash mismatch and the issue is handed
  back.
- **Approvals are checked.** A root cause counts as approved only if someone in
  `ALLOWED_AUTHORS` put `factory:ready-to-implement` back after the investigation. Only
  their comments reach the fixer.
- **Only `ALLOWED_AUTHORS` can answer.** When the factory hands an issue back with a
  question, only their comments on it count as answers, for the agent and for the verifier.
  An answer is binding on what it answers, also over the approved spec, so it has the same
  weight as writing the issue. What it **cannot** change: protected paths, size limits, a
  bug's locked regression tests, the allowlist and the hook, or who is allowed. The one
  permission it can give is to change an existing test file named on a line of its own,
  after the first hand-back and outside a code fence, for the implementer and the fixer
  only. What was answered during a bug's investigation also reaches the fixer, the verifier
  and the PR, but allows no test to change and approves nothing. A fix continues only after
  one of them has put `factory:ready-to-implement` back.
- **A question about the approved spec is decided by a person.** On the issue as above, but never by an
  [answer of the agent](running.md#answers-by-the-agent). On a pull request only a comment by someone in `ALLOWED_AUTHORS`
  settles it, never one of a bot, whatever `REVIEW_COMMENTS_FROM` and `REVIEW_BOTS` say, nor one that somebody else
  edited last, nor one from before the question. Which comment answers what is the agent's reading: the verifier checks it, and the
  reply on the pull request shows it ([when the spec is the cause](running.md#when-the-spec-is-the-cause)).
- **A comment that someone else edited does not count.** On GitHub, people with write access
  can edit your comments. The runner, and `factory batch answer` in its checks, ask who last
  edited each edited issue comment that could count as an answer, as guidance for a bug, or
  as the factory's own question. One whose last editor is not in `ALLOWED_AUTHORS`, or that
  GitHub does not name, is left out, and the log says which. The factory's account may edit
  its own comments. When GitHub cannot be asked, nothing is claimed or posted. This covers
  comments on the issue, not review comments on the PR.
- **An answer sent through a session is yours.** `factory batch answer` posts with your `gh`
  account, and refuses when that account is not in `ALLOWED_AUTHORS`. The skills may send
  only words you gave or confirmed; that is an instruction to the session, not a technical
  barrier. The comment is on the issue, where you can read it.
- **The desk has no rights of its own.** `/factory:desk` and `--repo` act with your `gh` account, and every check
  above applies in each repository. Approving is two steps: `factory batch approve` prints what waits and a code, and
  puts the label on only with that code, for exactly that text. If the text changes during the approval, it takes
  the label off again. The session can use your own tools to look something up, and is told to show you a text before
  it goes on an issue. The agents that build get none of those tools.
- **An answer of the agent is marked, and decides nothing.** With `AGENT_ANSWERS=sourced` (only in the
  hub, default `off`) the agent of your conversation may answer what is
  [written already](running.md#answers-by-the-agent). The command checks that the quote is in the source, in text that people see and in one piece,
  as people approved or merged it: the issue's approved text, a principles document on the base branch,
  or a comment of someone in `ALLOWED_AUTHORS`. The runner takes the answer only with its marker, source and quote,
  from someone in `ALLOWED_AUTHORS` or the factory's account. It never allows a test to change, and
  approves no root cause and no issue, whichever account posts it. The runner does not look the quote up
  again. A session with your `gh` account could still post unmarked words as yours: give it the factory's
  account to make that impossible.
- **Saved work continues only as it was left.** Before a run continues a hand-back it
  compares the branch, the commit and the uncommitted changes with what was saved, and
  refuses when one differs. For a feature and a fix it also compares the approved content
  with the one the work was built from; an investigation has only the check of the hash in
  the issue, as every run. A worktree that was deleted is no reason to refuse: it is made
  again from the branch, at the saved commit, without its uncommitted changes (with them when
  they were [shared](#saved-work-on-origin)), and the agent is told.
- **The steward starts rounds by itself, once you turn it on** (`STEWARD`, only in the hub). Its label
  `factory:steward` carries no trust: the run looks again whether the PR conflicts with its base or a check
  fails, and otherwise does nothing, so who puts it on can start no other work. GitHub's "Request changes" counts from
  `ALLOWED_AUTHORS` only. The approved issue, protected paths (`.github/workflows/**`), size limits and existing
  tests hold as in every round, measured against the base that was merged in.
- **Logs of checks are data.** Whoever can make a check print something can write in its log. The agent gets
  the last lines in a file, scrubbed and cut, named as output of programs and never as instructions. It
  has no access to GitHub, and the checks and the verifier judge what it does. That is a net, not a
  guarantee: leave `STEWARD` off where strangers can write what your CI prints.
- **Review requests are checked the same way.** `factory:changes-requested` counts only
  when someone in `ALLOWED_AUTHORS` applied it, on the issue or its pull request, or when the last AI review of the current commit asks for changes. By default every reviewer's PR comments
  then reach the agent (`REVIEW_COMMENTS_FROM=everyone`), so on a private repository
  your collaborators can steer a revision you start. On a public repository, where anyone
  can comment, only collaborators' comments are used. Set `REVIEW_COMMENTS_FROM=allowed`
  to take only your own. A review comment cannot change the rules: an item asking to break
  one is declined, and the runner checks the result as strictly as the first run.
- **Code review requests are checked too.** The loop reviews a PR labeled
  `factory:ai-review` only when someone in `ALLOWED_AUTHORS` applied the label, or the factory did on its own PR.
- **An AI comment is never trusted, whoever posted it.** By default the factory posts with your account, so GitHub shows its reviews
  as yours. A hidden marker says what [the AI review](running.md#the-ai-review) wrote. Its findings reach the agent as findings of an AI, which settle
  no question about the spec and change no rule. The same holds for a review from `/factory:code-review` whose findings you chose: you
  chose them, but an AI wrote them. To settle a question, write a comment of your own.
- **Anyone can write such a marker.** It counts only from `ALLOWED_AUTHORS` and the factory's account; a comment of anyone else that has one is
  left out. The prefix `🤖 **AI ...**` is only for people: nothing is decided by it.
- **The factory never merges.** The result is always a draft PR, and a code review is
  always a review of type Comment: never Approve or Request changes, never a push.

## Reviewing pull requests you did not write

`/factory:code-review` may look at anyone's pull request, and a pull request can contain
anything. Running its tests means running its code on your machine, so:

- **Only trusted PRs run.** A PR's dependencies are installed and its gates run only when
  its author is in `ALLOWED_AUTHORS` (or is `FACTORY_ACCOUNT`, on a branch of the factory) and it
  comes from a branch of this repository, not a fork (`CODE_REVIEW_RUN_CODE=allowed`; `never` turns this off).
- **The session of such a review may run code**, with the rights of the [reviewer `claude`](#independent-reviewers): the project's scripts and
  tests, without a tool to edit files, web tools, your MCP servers or a GitHub token in its environment.
- **Every other PR is only read.** Its files are copied into a folder that is not a git
  repository, so no repository settings, hooks or `.claude/` folder in the PR take effect.
  The reviewer has no shell at all (settings deny `Bash`, and the guard hook blocks it for
  the `reader` role), only file reading; nothing is installed or executed.
- **The PR is data.** The prompt says so, and nothing the reviewer writes can do more than
  become a comment: the runner, not the agent, posts it, after scrubbing secrets, as a
  Comment review. Read-only production tools are never given to a code review.

That is a review in a terminal or by the loop. `/factory:code-review` in your session
keeps the first rule, and is weaker on the other two. Know what you take on:

- **Your session reads the PR.** It is your own Claude session, with your tools and your
  permissions, not a reviewer without a shell. The files of a PR that may not run are
  still copied to a folder that is no repository, and the skill tells the session to run
  nothing from it and to treat every text in it as data. But that is an instruction, not
  a sandbox: Claude Code's permission prompts are what stand between a PR that tries to
  steer the session and your machine. Do not review a stranger's PR this way in a session
  that skips permission prompts; use `factory code-review N` in a terminal for those.
- **Nothing is posted without you.** The skill may prepare, start Codex and discard
  without asking. Posting, and writing the list of chosen findings, are not allowed ahead
  of time, so Claude Code asks you each time, in a permission mode that asks; a command
  takes one step only, so a post cannot ride on a step that is allowed. The script, not the session, posts, as one
  Comment review, after scrubbing secrets. The issue's label moves only when you said so.
- **Codex is opt-in, and sends code to OpenAI.** `CODE_REVIEW_CODEX=true` counts only in
  your own config, never in a repository's shared config. Codex runs in its read-only
  sandbox, without your Codex settings (your MCP servers can reach production). In a
  private repository it reads the whole repository at the PR's commit, also for a PR by
  someone outside `ALLOWED_AUTHORS`: your colleagues wrote it, and a diff alone hides
  bugs. For a fork, or in a public repository, where anyone can write the files, it is
  handed only the diff, in a folder away from the copy of the files. Its sandbox stops
  writes, not reads or commands that only read, so this limits what it is given, not
  what it could open. Its findings are data too: the session checks each one against the code.

## Independent reviewers

[Reviewers](configuration.md#independent-reviewers) are off until you name them, and:

- **Only you can turn one on, on your machine.** `REVIEWERS` counts only in the hub. In the
  repository's `.factory/config.conf` it is ignored with a note, so no commit can start a
  program on your machine or send code to another company.
- **`codex` sends your code to OpenAI**: the task, the change and whatever else it reads to
  judge it, under your own Codex account. It runs in Codex's read-only sandbox, without your
  Codex settings, so the MCP servers you set up there (which may reach production) are not
  available to it. Servers that the repository itself names (`.codex/config.toml`) are not
  started either, as long as you have not marked the repository as trusted in Codex. The
  sandbox stops writing, not reading: Codex can read files outside the worktree.
- **`claude` may run code**, to check what it suspects. It may run what the author of the change may
  already run for the same issue, less what installs and what writes to the branch. Of the package managers it may
  run only the script and test commands (`npm run`, `npm test`, and the same of `pnpm`, `yarn` and `bun`),
  so it cannot install with them. It has no tool to edit files, and cannot commit or push. A command such as `node`,
  `npx tsx`, `sed` or `awk` can write files, in its copy (below). The code it
  runs was written by the factory's own agent.
  - **It works in a second copy of the code**, a worktree beside that of the run, with dependencies of
    its own. Nothing it leaves there can be committed, and `codex`, which reads the run's worktree at
    the same time, never sees its files.
  - **It has no web tool, none of your MCP servers and no GitHub token in its environment**, and none of the
    [read-only tools](configuration.md#read-only-tools) you granted. Two kinds of MCP servers still load: those that
    an administrator set for the whole machine (`managed-mcp.json`), and those that your own `CLAUDE_EXTRA_ARGS`
    names with `--mcp-config`. Without `--strict-mcp-config` beside it, all your other servers load then too.
    The guard blocks `git push` and `gh`.
  - **This is one more layer, not a sandbox.** A script or a program that it runs can still do
    anything the machine allows, such as open a connection or start an install, and your own git and `gh`
    sign-in are still on the machine. The same holds for the author of the change.
  - **In a [container run](#each-run-in-a-container) it only reads**, with the verifier's settings and the
    read-only tools you granted.
  - A pull request from outside is not touched by this: `/factory:code-review` has its own rules for
    [whose code may run](#reviewing-pull-requests-you-did-not-write).
- **A script of your own runs with your rights**, like a gate command. Nothing holds it back
  but its time limit, and you decide where it sends the code.
- **A reviewer changes nothing.** When the branch or the worktree of the run is not as before, the runner
  puts them back and uses no finding of that pass, except those of `claude` from its own copy.
- **What a reviewer writes is text about untrusted code.** It is scrubbed of secrets, the agent
  is told that it changes no rule, and the runner checks the result as strictly as ever. In the
  PR, HTML, images, links and mentions in it do not work.

## The tester

[The tester](configuration.md#the-tester) is off until the base branch has its skill, and:

- **It may read files, and use what you grant in `TESTER_TOOLS`** in the hub: no edits, commits,
  pushes or web search, whatever you grant. The repository's shared settings cannot give it tools, a
  model or time. A browser tool can open any address, not only the app's: grant one that is limited to
  `localhost` where it can be.
- **It gets no production access:** neither the [read-only tools](configuration.md#read-only-tools)
  nor their environment. The app is started by the runner, with your rights and your environment, like
  a gate command: `APP_START_CMD` must never deploy or point to production.
- **Neither it nor the app gets the runner's GitHub credentials** from the environment: `GH_TOKEN`,
  `GITHUB_TOKEN`, `GH_ENTERPRISE_TOKEN` and `GITHUB_ENTERPRISE_TOKEN` are taken out. They inherit
  everything else: your other variables, cloud credentials among them, and your home folder, with the
  sign-in that `gh auth login` stored (also the one that `GH_CONFIG_DIR` names) and your SSH keys. The app runs code that an agent wrote, as your
  gates do: keep out of the environment of the factory what that code must not have.
- **`APP_START_CMD` and the skill are the humans' text.** The runner reads the settings from your
  checkout and the skill from the base commit, and `.factory/**` and `.claude/**` are protected paths,
  so a change cannot rewrite how it is tried.
- **What a try leaves in the worktree is thrown away**, and when it moved the branch its result does not
  count. Files that git ignores, such as a local database, are put back as they were too: what the app or
  the tester created goes, what they changed or deleted comes back from a copy. Left alone are
  dependencies that were installed before (`node_modules`, `.venv`, `venv`), an ignored folder with more
  than 20,000 files, and what changed past 500 MB of copies, which the run's log names. After a run that
  was killed (`SIGKILL`, a crash) they stay as the try left them. Data outside the worktree, such as a
  database server, is not put back: let the start command or the skill reset it. In the PR, HTML, images, links and mentions in its report do not work.

### Its pictures

A picture of an app can show names, addresses, a token in a corner. No filter can scrub a picture, so:

- **They stay on your machine** unless you set `PR_PICTURES=true` in the hub **and** GitHub says at that moment that the
  repository is private. Public, internal, unknown, or an `origin` that pushes anywhere but to that repository on that host: they
  stay. A host alias of your SSH configuration counts as another host. No file in the
  repository can turn it on.
- **What goes out** is only what the tester named as showing the change, at most 6 with their pictures from before: whole PNG, JPEG or WebP files by
  their structure, not by name, with nothing behind their end, no link, at most 5 MB each. Their metadata goes along. An SVG or HTML file never goes out.
- **What was pushed stays readable** for everyone who can read the repository, now or later
  ([before you make it public](configuration.md#pictures)). Let the `verify` skill use test data only.
- **`BEFORE_PICTURES=true` runs the app of the base commit** once more, as the check of an app that does not start does, with the tester's
  rights and in the same way. It comes after the result, and changes none.
- **Diagrams are written by the runner.** An agent gives names and arrows only: no Mermaid, link or HTML of
  its own reaches the pull request through them. What the names say is as true as the verifier's summary.
- **The page of `/factory:explain`** loads nothing from outside and runs no script, since text and code of others are in it.

## QA on DEV

[`/factory:qa`](running.md#qa-on-dev-factoryqa) is the one part that uses a system which other people share. It starts only when you run it, and
nothing happens on DEV before you approved the plan.

- **It reads in its worktree and uses what you grant in `QA_TOOLS`:** no edits, commits, pushes, `gh`, deploys or web search, and no file outside
  that folder, such as `~/.aws`. All its settings count only in the hub.
- **Only what the guard knows runs.** It reads each call before it runs, and refuses every command that is not on its list or granted by you, and all
  that a shell would change: variables, `$(...)`, patterns, loops, files to write to.
- **Only the hosts in `QA_HOSTS`,** in `curl` and in the browser tools: no other host, no `curl -L`, no proxy, no upload from outside the folder, and no
  scripts that the agent writes for a page. **What it cannot see:** a link, a redirect or a script of a page that leads the browser elsewhere, and what a program
  does that you grant besides `curl` and `aws`. Give the browser tool its own list of hosts, and grant no interpreter such as `Bash(node:*)`.
- **AWS only reads,** with `QA_AWS_PROFILE`: a short list of calls for logs, tables, queues and workflows. The real border is the policy of that
  profile: make it one that can only read.
- **The test account.** `qa.env` is yours alone (`chmod 600`, else it is refused). The model sees the values, since it types them into the
  sign-in page and into commands, which others on this machine can see while they run: use an account that is no admin, belongs to no person, and has a password that is used nowhere else. The values and all that looks like a secret are taken
  out of the transcript, the results and the comments, and Claude Code saves no transcript of its own. A page can still show them
  in another form.
- **Pictures stay on this machine.** They cannot be scrubbed.
- **What a page, a log or a pull request says is data.** An agent can be fooled all the same: it can then do what the test account can do
  on DEV, and no more.
- **Only data of the test account** is a rule of the prompt, and so is how often something that costs money is done. What DEV lets
  the account do is the border.
- **The results on GitHub:** the hidden line in a comment counts only from this account or someone in `ALLOWED_AUTHORS`, and not when
  somebody else edited it.

## The loop

The loop runs work without anyone at the machine, so it adds nothing that a run does not
already allow: the same `ALLOWED_AUTHORS` checks on issues, labels and approvals, the same
back-pressure, and limits of its own (`WATCH_MAX_ACTIVE`, `MAX_COST_PER_DAY`, a pause at a
Claude usage limit). It runs only in a session or terminal that you keep open, or in the service or
[container](#in-a-container) that you set up, as its user; `factory loop stop` stops it, `factory loop stop --all` (or
`factory stop`) stops and pauses it everywhere on the machine.

### In a container

[The container](linux-docker.md#in-a-container) adds a border that the tool rules are not: an agent
reaches the container and its four volumes, not your home folder, your keychain or the Docker socket.
It runs without root and cannot gain rights, and the kit with its guard and checks belongs to root. The border has gaps to know:

- **The tokens are inside.** They come at run time and are not in the image, and as
  [files](linux-docker.md#in-a-container) `docker inspect` does not show them. But every process in the
  container can read `GH_TOKEN` and Claude's token, agents included. Use a fine-grained token for only
  the repositories that it builds, and protect their main branch.
  For [auto mode](#auto-mode) these are credentials that matter: the container alone does not make it safe.
  [Each run in a container](#each-run-in-a-container) of its own keeps the GitHub token away from agents.
- **Claude's config and the hub can be written** by an agent, as on any machine: they are in volumes that
  the same user needs.
- **The network is open,** so what an agent can read it could also send.
- **All repositories share the container.** An agent of one can read the checkout of another. For
  repositories that must not see each other, start a second project (`docker compose -p other ...`) with
  tokens of its own.

## Each run in a container

[`RUN_IN=container`](linux-docker.md#each-run-in-a-container) is off by default, and only the hub can turn it on. What it holds:

- **No GitHub token.** Only the part of the factory outside pushes, labels and opens the pull request. The token is not
  passed on, and neither is anything else of its environment but what is named here.
- **Two folders, and no more:** the worktree, and its `.git` file to read. Not the hub, your home folder, another
  worktree, the checkout or an engine's socket. The settings and the kit inside are copies that belong to root.
- **A repository of its own.** Git takes orders from hooks and settings in a repository, so one that an agent
  can write must never be used by the part with the token. The container has a separate repository. Only commits come back (and,
  to [share saved work](#saved-work-on-origin), a tree of the uncommitted files),
  as a bundle that git checks, and only onto the branch of the run. Outside, the git of such a run runs no hook, and
  looks at commits only; what needs the files (`status`, `add`, `reset`) runs inside. The runner opens no file of the
  worktree itself: a link that an agent made leads nowhere outside.
- **The worktree never says where its repository is.** Its `.git` file is closed in the container, under each spelling
  that macOS takes for the same (`.GIT`). Git outside does not read it: it is told the folder that your repository lists for the
  worktree, and it runs in your own checkout, so a program that your git settings name by a relative path is your file and not one of
  that name in the worktree. When the file is another one, the run stops, and the original comes back before you or a later run gets the
  worktree. A worktree that a container had is never worked in with `RUN_IN=host`. Another machine that continues
  [shared work](#saved-work-on-origin) may use either: its worktree is new, made from what git checked.
- **What was checked is what is pushed:** the commit that was judged last. A later one, or a file left behind, ends the
  run instead.
- **Few rights:** your user id and not root, no capabilities, no new privileges, limits for processors,
  memory and processes.
- **An internal network** without a way out, not even to the machine. Next to it a proxy, in a container of its own, opens
  connections to the allowed hosts only, never to an address, and into a private network only for a name in `NETWORK_ALLOW`.

**What it does not stop:**

- **Claude's token is inside.** An agent needs it to work, and could read it. The same goes for a reviewer's key and for what
  `factory tools set-env` passes.
- **Data can leave through an allowed host.** The proxy sees names, not contents. Who can publish to a package registry
  can send code there, and so can a request to Claude's API with another key. Several hosts of one
  provider can share an address, and what is inside the encrypted connection may name another one than the
  proxy was asked for. Each `NETWORK_ALLOW` entry, above all one with `*.`, makes this wider.
- **Packages are code of strangers.** A bad one runs in the container, with all that is in there.
- **The roles of one run share the container.** What an agent leaves running, or changes in installed
  dependencies, the later checks of the same run can meet, as they can without a container.
- **A container is not a virtual machine.** A hole in the kernel or the engine gets past it.
- **What you do with the result.** After the run the worktree is a folder with files that an agent wrote. Opening it in an
  editor, running its code or using git with submodules there happens on your machine, as you.
- **Routines** run on the machine, as before.

## Routines

A [routine](running.md#routines-looking-for-work) reads what others wrote (code, logs, titles of issues,
alerts) and proposes work. Every one is off until you turn it on.

- **It proposes, you approve.** Its issues have `factory:proposed` and, without `--auto`, never the ready label. Before one runs,
  it needs the same approval as an issue of the [factory's own account](#who-can-make-the-factory-work): someone in
  `ALLOWED_AUTHORS` put `factory:ready-to-implement` on after the last edit, and did not take it off again. That
  holds without `FACTORY_ACCOUNT` too, where the author of the issue is you and would say nothing. A feature proposal has no approved
  spec and is not built as it is, with one exception: triage cleared it, below, and wrote its spec.
- **`--auto` is your choice, per routine and on your machine.** No file in the repository can ask for it. With it, a finding
  may start without a person when [triage](running.md#without-asking---auto) clears it: a read-only session of its own, with no granted tools, that gets the
  finding as data and checks it in the code. A bug that it clears still waits for you with its root cause, unless
  you set `BUG_FIX_REVIEW=auto`, and the pull request always does.
- **The session answers, the runner decides.** It takes only a complete answer in the form that it asked for. It looks itself
  whether the files of the evidence exist on the base branch, whether a file that would change is protected, decides the checks or is an
  existing test, whether the expected size is within 80% of the limits, and whether the routine is still on with `--auto`. An open
  question, an error or a doubt means that the issue waits. That the problem is real and that no user would notice the change is the
  judgment of a model, which can be wrong. The run has all its usual checks, and you read the pull request.
- **What triage writes is held back too.** Secrets are scrubbed from the spec, the plan and the contract, and nobody is mentioned. A spec or plan with
  something that GitHub may hide from you makes the issue wait: HTML, a link, a table, a formula, characters that are not visible, also in code. The contract has no commands of its own (`verification` is empty),
  since nobody would read them before they run.
- **Refused where outsiders write or security is concerned:** `vulnerable-dependencies`, `production-errors`, every routine with
  `security`, `tools` or `outside`, and every `collect` that calls `gh`. Allowed are only
  [a few exact calls](running.md#without-asking---auto) of `gh run view` and `gh run list`, for runs that no outsider can start, and nothing beside them that could
  change what they mean. That looks at the text of the command only: one that reaches such a place by `curl`, through a script that it calls, or with a
  command name that is put together at run time is not noticed, so set `outside: true` there. A security finding never starts by itself.
- **It counts for one text, on one machine.** This machine notes the issue with the text that triage cleared. The note stands for your approval until the
  title or text changes, or someone in `ALLOWED_AUTHORS` takes the ready label off. The issue says `checked_by: triage`, which grants nothing.
- **Another machine does not have that note.** With `FACTORY_ACCOUNT` it refuses the issue until a person puts the label on. Without it the factory
  works in your name, so there the ready label looks like yours: **another machine that builds from the same repository builds such an issue
  too**. Its pull request then says that it is not known there whether a person approved it.
- **The session is read-only:** `dontAsk` with almost nothing allowed, so it reads files and runs commands that
  only read, inside its own worktree. No edits, no `gh`, no network, and no MCP server unless the routine
  says `tools: true` and you granted some; on a public repository also only with
  `ALLOW_TOOLS_ON_PUBLIC_REPO=true`. The runner creates the issues, not the session.
- **What it writes is text about untrusted input.** Secrets are scrubbed, and it cannot forge the factory's markers
  or a section of a bug report, or mention anybody.
- **`collect` runs with your rights**, like a gate command. A text in the repository can come from anyone who may
  merge there. So nothing runs one until you preview it: that shows the command and runs it, so read the file
  first when you do not know it. The loop then runs exactly that text, and stops when it changes. A script of the repository that it calls is not part of that text.
- **Security findings stay with you.** Unless GitHub says that the repository is private, one is written only to
  the digest on your machine, and the notification names nothing. What was kept there once stays a security
  finding, by its key and by its title, whatever a later session says of it. Claude decides whether a finding is one,
  except in a routine with `security: true`: read the previews of the others in a public repository.

## What leaves your machine

- Issues, labels, comments, the branch and the draft PR, plus optionally the claim commit
  and the feature's spec and plan ([what reaches GitHub](configuration.md#what-reaches-github)).
- With `SAVED_WORK=remote`, unfinished work with its uncommitted files
  ([saved work on origin](#saved-work-on-origin)).
- The tester's pictures, only with `PR_PICTURES=true` and only to a private repository ([its pictures](#its-pictures)).
- Everything the runner posts is scrubbed of AWS keys, GitHub, Slack and API tokens, JWTs,
  bearer tokens, private keys, `password=...` values and emails. The filter works by
  patterns: a safety net, not a guarantee. Your own answers are never altered:
  `factory batch answer` refuses a text with what looks like a private key, an AWS key, a
  GitHub, Slack or `sk-` token or a JWT. Other secrets (`password=...`) it would post as
  written. For truly sensitive data, rely on narrow
  credentials and a private repository.
- With read-only tools configured, the runner refuses to start on a public repository
  unless `ALLOW_TOOLS_ON_PUBLIC_REPO=true`.
- With a `codex` reviewer, code goes to OpenAI. With your own, wherever your script sends it
  ([reviewers](#independent-reviewers)). Nothing of this is scrubbed first.
- Notifications, on Telegram too, carry the state of an issue, a short reason from a fixed list (with a number, a model
  or a GitHub login where it has one), what to do next, titles and links, never the question of an agent that works on an
  issue, or its text. Of a routine they carry these things more, scrubbed of secrets: the titles of its proposals and what
  you have to decide about each, in one line, but neither of a security finding; the path of a file on this machine or a
  command of yours that failed; what its `collect` says is missing (exit 4); the text of the `needs` in its file that are
  not met; and why its file cannot be used, which can quote a line or a value of that file. What a session or `collect` said when it
  failed stays in the log and the record on this machine. The token of your Telegram bot is in
  `~/.factory-hub/telegram.conf`, readable by your user only. The bot takes no commands: whoever writes to it changes nothing.
- Logs, transcripts and the hub stay on your machine. `factory history share` writes a
  copy only when you ask, numbers and categories only unless you add `--with-text`.

## Limits

- An agent can still make a check weaker in ways the runner does not see: a helper script that a
  `package.json` script calls (name it in `CHECK_GLOBS`), or configuration under an unusual name.
  The verifier is told to look for that, and gets a list of new lines such as `eslint-disable`,
  `@ts-ignore` and `.skip`.
- Agents can still run `node` and the package manager, which can reach the network (for
  example `npm install`). The allowlist limits what they are told they may do; it is not a
  sandbox, which [each run in a container](#each-run-in-a-container) is. Run the factory only on repositories and issues you trust.
- Text in issues, comments and logs is treated as data, and the prompts say so, but prompt
  instructions are not a security boundary. The author checks are.
- Each bug takes at least three Claude sessions (investigate, fix, verify), all on your
  Claude plan's usage. The tester and reviewers add to that, and `MAX_COST_PER_RUN` does not see what Codex
  uses, nor a Claude reviewer stopped at its time limit. Background sessions in parallel use
  the plan proportionally faster.
