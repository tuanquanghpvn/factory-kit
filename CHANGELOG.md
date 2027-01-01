# Changelog

All notable changes, newest first. Versions follow [semver](https://semver.org/); the
version is `version` in `.claude-plugin/plugin.json`, and each release is tagged
`factory--v<version>`.

## 11.1.0 - 2027-01-01

### Added

- **[QA on DEV](docs/running.md#qa-on-dev-factoryqa), `/factory:qa`:** after you merged and deployed to DEV, it tests your merged pull requests there that
  nobody tested yet, in a browser and through the API, and then the main flows. You approve the plan first and choose what is posted. Each pull
  request gets a comment and one of the labels `factory:qa-passed`, `factory:qa-failed`, `factory:qa-manual` and `factory:qa-skipped`; a failure
  becomes a bug issue, with a suggested revert where that is better. The report says what is ready for production. It never deploys, merges or reverts.
- It sets itself up with you the first time: a skill `verify-dev` in the repository, a test account that you make, and the settings `QA_HOSTS`,
  `QA_TOOLS`, `QA_CHECK_CMD`, `QA_AWS_PROFILE`, `QA_MODEL`, `QA_EFFORT` and `QA_TIMEOUT`, only in the hub. [Its limits](docs/security.md#qa-on-dev).

## 11.0.0 - 2026-12-30

### Breaking

- **Two labels have new names:** `factory:awaiting-review` is now `factory:human-review`, and `factory:review-requested` is
  `factory:ai-review`. The first check of the loop, run or batch of this version moves them on GitHub; no review starts because of
  that. `factory release`, `factory steward` and `factory code-review` by hand do not move them. Change your own scripts and filters that use
  the old names.
- **Update every machine first.** An older version does not know the new names, and does not see what waits under them.
- **Run the loop of a repository on one machine.** Two machines may both pay for the same AI review.
- **An AI reviews each draft before you do** (`AI_REVIEW=true`), where the loop is on. Up to 3 reviews for a pull request, with a full run
  of fixes between two of them. A review took 3 to 8 minutes and 2 to 4 USD when we measured it; it counts for `MAX_COST_PER_DAY`. To turn it
  off, put `AI_REVIEW=false` in the hub's `config.conf`.
- **A review from `/factory:code-review` settles no question about the spec any more,** also when you chose its findings: an AI wrote it. Write
  a comment of your own for that.

### Added

- **[The AI review](docs/running.md#the-ai-review):** a draft goes to `factory:ai-review` first. What the review finds goes back to the
  factory, and the pull request comes to you when nothing `critical` or `important` is left, or when only you can settle it. You can put the label
  on any open pull request. One without a factory issue comes to you after each review.
- Settings, only in the hub: `AI_REVIEW` (`true`), `AI_REVIEW_ROUNDS` (3) and `AI_REVIEW_LEVEL` (`high`).
- **The pull request shows the state label of its issue,** and you can change it on either of them.
- **Every comment of the factory says that an AI wrote it:** `🤖 **AI review**`, `AI fix`, `AI question` or `AI note`.
- `factory status`, `factory stats` and the desk show what is in the AI review (`ai_reviews` in `--json`), and say when no loop runs to do it.

### Changed

- **Your request for changes always wins,** also when it comes while a run or an AI review works: it stays, and its round comes next.
- **`factory:verified` also means that the AI review left nothing open.** What it leaves open is at the top of the description.
- `MAX_REVIEW` counts only the drafts in `factory:human-review`, not those in the AI review.
- One AI review may run also when `WATCH_MAX_ACTIVE` jobs run already.
- The label `factory:ai-review` on a pull request without a factory issue ends in `factory:human-review`; before, the label was only taken
  off. One of the factory can go to `factory:changes-requested` first. The review uses Claude Code's
  `code-review` skill where the code may run, and so does `factory code-review N` in a terminal: it costs more than before.
- **`--auto` of a routine starts only what triage clears.** A separate read-only session checks each finding in the code. What is clear gets the ready
  label; the rest waits for you, with the question or the reason on top of the issue, in `/factory:status` and in the news. Any doubt or
  error means that it waits. It costs one more session for each finding, at most `max_cost` each
  ([how it works](docs/running.md#without-asking---auto)). A bug still stops at its root cause, unless `BUG_FIX_REVIEW=auto`.
- **`--auto` works for maintenance routines too** (`kind: feature`): triage writes the short spec, the plan and the task contract, and the run ends in a
  draft pull request. The issue and the pull request say that no person approved it, status marks it "started by triage", and
  `factory stats` counts such pull requests.
- **Turn it on again:** a routine that was on with `--auto` only proposes until you type `factory routines on NAME --auto`, which first shows what
  would run and what would wait. The loop tells you once.
- **`--auto` is refused for more routines:** `forgotten-work`, any with the new key `outside: true`, and any whose `collect` calls `gh`, since outsiders
  write there. Allowed are only [a few exact calls](docs/running.md#without-asking---auto) of `gh run view`, and of `gh run list` with `--event push`, `schedule` or
  `workflow_dispatch`, with no `cd`, `source` and the like beside them. Set `outside: true` in your own when
  it reaches such a place by `curl` or a script. `factory routines` says which one is on with `--auto` and only proposes for such a reason.
- **`broken-tests` and `ci-speed` read only runs of `push`, `schedule` and `workflow_dispatch`.** Others can be started by an outsider and carry their text. A copy
  in your repository needs the new `collect`: until then `--auto` is refused for it.
- **Your own copies of prompts:** `prompts/feature-implement.md`, `bug-investigate.md`, `bug-fix.md` and the pull request templates `pr-body-feature.md` and
  `pr-body-bug.md`, and those of the reviewers, the verifiers and the tester, have [new placeholders](docs/configuration.md#per-repository-overrides)
  that say who approved the work. An older copy still works. New: `prompts/triage.md`.
- **An issue always shows its overview.** Your own copy of `issue-bug.md` or `issue-feature.md` without the line `{{OVERVIEW}}` now gets it at the top, where
  the question of triage stands. So `factory bug` and `factory feature` show it there too: it was left out before.
- **The news of a proposal says what you have to decide**, in one line and also on Telegram, but not for a security finding. The news of a
  routine that failed no longer quotes its session or command: it says where to read that on this machine.
- **`factory feature` refuses a factory marker that is split by a carriage return** in a spec or plan, as it does any other.

### Fixed

- **The Rex tab of an issue opens in the session that runs the loop** (`REX_TABS=true`). It opened where the batch had been started, which
  could be another session when that batch still ran and took the next issue. Without a loop it opens there as before.

## 10.4.0 - 2026-12-29

### Changed

- **A routine's proposal shows its evidence, links first**: the error in your tracker, the failed run, the alert, the pull request. Each
  routine of the kit now says what its evidence has to hold. A copy of `prompts/routine.md` in your hub needs the new rule on `evidence`.
- **A bug issue shows the evidence under "At a glance"**, not only in the folded part for the factory.
- `production-errors` proposes only what happens in the production environment.

## 10.3.0 - 2026-12-29

### Changed

- **A question of the factory reads like a question.** On the issue and in the pull request it says what happens now and gives each option
  on lines of its own with a letter, the recommended one first. How to answer is a list of steps, and `A` is an answer (with several
  questions: `F2: A, F3: B`). The finding's severity, place and finder come last, small.

## 10.2.1 - 2026-12-29

### Fixed

- **An investigation is no longer handed back because of its own scratch files.** Lint could fail on what the agent had left in
  `.factory-context/scratch/`, and the agent was not allowed to delete it. The runner now empties that folder before its checks and when
  an investigation continues.
- **The agents that write code may delete files they made**, such as a temporary test: a plain `rm` of files that git neither has nor
  ignores, or that are scratch files. Everything else stays refused ([security](docs/security.md)).

## 10.2.0 - 2026-12-29

### Changed

- **The news of a routine's proposals has the link of each issue**, below its title, on Telegram and wherever else the news goes.

## 10.1.0 - 2026-12-28

### Added

- **Watch each issue in a tab of the Rex terminal** (`REX_TABS=true`, off by default). When the loop or a batch starts an issue, a tab
  opens next to your session and shows the run's log, what the agents say and which tools they call. It is only to look at: closing the
  tab does not stop the run, and it closes by itself when the run ends. Without Rex nothing changes.

## 10.0.0 - 2026-12-28

### Breaking

- **A verifier that rejects to the end no longer hands the issue back.** The draft pull request opens and says at its top, under
  **Still open**, what the verifier has against it ([what is still open](docs/running.md#what-is-still-open-in-a-pull-request)). Only
  failed checks still end in `rounds_exhausted`. A round of the steward hands back as before, and pushes nothing.
- **`MAX_ROUNDS` counts failed checks only.** The verifier has a limit of its own, `VERIFIER_ROUNDS` (3, new, only in the hub: the
  repository's `.factory/config.conf` cannot set it). `REVIEWER_ROUNDS` (3) is how often the reviewers may send a change back; then they
  read it once more ([the three limits](docs/configuration.md#how-often-a-change-is-sent-back)). So a run can take more rounds than
  before, and cost more: at most 7 calls of the agent with the defaults, failed checks aside.
- **`factory:verified` means more:** the verifier accepted the final commit, and nothing `critical` or `important` is open. It is taken off
  when that is no longer so.
- **With `SAVED_WORK=remote`, update every machine.** 9.2.0 refuses work that this version has shared. The other way round works.
- `verifier` is refused as a name in `REVIEWERS`.
- **Your own copies of prompts in the hub** need a look. Compare them with the kit's:
  - `verify-feature.md` and `verify-bug.md` need the line `{{> severities}}`: what each severity means is no longer in
    `{{> verifier-findings}}`;
  - `pr-body-feature.md` and `pr-body-bug.md` should use `{{VERDICT_LINE}}`. The old line `FACTORY_VERIFY: verdict=accepted` is corrected
    for you; other words of yours that say it was accepted are not;
  - `revise.md` should use `{{FIX_RULE}}`, else the agent is still told to fix only what is named. It should no longer say
    `of {{MAX_ROUNDS}}` after the round: that is only the limit of failed checks now, so an old copy can say "round 5 of 3";
  - `keep-ready.md` should use `{{FINDINGS_NOTE}}`, else the agent of a round of the steward is not told what you have settled;
  - `address-findings.md` should use `{{REJECTED_NOTE}}`. Without it that note stands at the end of the prompt.

### Added

- **The factory asks when the spec is the cause.** When the verifier or a reviewer finds that the approved task is wrong, or does not
  decide a case that a user can meet, the run stops with one question (`spec_question`), an example and two or three options. Answer it on the
  issue, as any other. In a round on your PR comments the question stands at the top of the pull request instead, and a comment there by
  someone in `ALLOWED_AUTHORS` settles it. So does one after a round of the steward that ended with a question. Your answer wins over
  the spec and is not asked for again. An answer of the agent (`--by-agent`) is refused
  ([how to answer](docs/running.md#when-the-spec-is-the-cause)).
- **`factory history stats` shows what you still find yourself:** `important findings by the human after the draft: N in M pull requests`,
  from the findings you post with `/factory:code-review`, without those that the pull request already listed. M counts only pull requests
  with such a posted review made by this version, not all that you looked at
  ([what it means](docs/running.md#history-and-improving)). `PRs opened with something still open` is new too.
- `/factory:new` looks for gaps before you approve: what happens when a value is missing, malformed or unexpected.

### Changed

- **The verifier judges first, the reviewers read last.** Whatever sends a change back, it goes through the checks, the verifier and the
  reviewers again. The commit in the pull request was judged by the verifier and given to every reviewer, and nothing was changed after
  that. The extra pass that read only the last fixes is gone: every pass reads the whole change.
- **The log and `/factory:status` show why a round began:** `(round 4; sent back: checks 0/3, verifier 1/3, reviewers 2/3)`. The round
  only goes up and is no limit.
- **A finding without an answer stays open** for the next round on your PR comments, which has to answer it, also one of the verifier.
- **The agent fixes the cause, and the same mistake elsewhere in its change,** not only the place that was named.
- The verifier, the reviewers and `/factory:code-review` share one meaning of the severities, and the last two one guide on what to look
  for. A correct action of a user that can fail, or lose their data, is at least `important`.
- The reviewer `claude` may also run `npx tsx`, `sed` and `awk`, in its own copy of the code.
- A reviewer that did not review is named under **Still open**, no longer under **What to check**.

## 9.2.0 - 2026-12-26

### Added

- **A change is tried on the base branch as it is now** (step `8a`), before the reviewers read it. A change could be green by itself
  and break a test once it was merged. The runner merges the two in a second copy of the code and runs the gates there; the branch
  itself gets no merge. When only both together are red, the agent gets the output, which uses a round. When the base is red by itself,
  there is a conflict, or it cannot be told, the run goes on and the pull request says so
  ([how it works](docs/configuration.md#the-checks-on-the-current-base)). `BASE_CHECK=false` in the hub turns it off.
- **The pull request says at the top when a reviewer did not review:** under **What to check**, with the reason, and which commit it
  read last if it read one.
- `REVIEWER_CLAUDE_LEVEL` (`high`), in the hub: how deep the reviewer `claude` looks.

### Changed

- **The reviewer `claude` finds more, and may run code.** Every pass uses Claude Code's own `code-review` skill, as
  `/factory:code-review` does. It works in the second copy of the code, where it may run the tests and `node` to check a suspicion, and
  nothing it leaves there reaches the branch. It cannot install packages with `npm`, `pnpm`,
  `yarn` or `bun`, and gets none of your MCP servers and no longer the read-only tools you granted
  ([what it may do](docs/security.md#independent-reviewers)). It costs one session of the skill per pass. Reviewers are still off by
  default.
- With `RUN_IN=container` neither is there yet: the change is not tried on the current base, and `claude` only reads. The pull request
  says so.

## 9.1.0 - 2026-12-25

### Changed

- **A Telegram message says where the issue is.** Its first line is the state, with an icon, and what happened: 🟢 Running, 🔁 Running
  again, 🟡 Your turn, 🔴 Stopped, ⏸ Paused. Then the issue, what you do (`👤 You:`), what comes next (`⏭ Next:`), the repository and
  the link. Running, Running again and Paused come without a sound. Every message was a title such as `Factory: #12 started` before,
  which did not say which step began nor whether it was your turn.
- **A start says which step, and whether it is the first.** `#12 started` is now one of: building the feature, looking for the root
  cause, and for an issue that the loop starts again: fixing the bug, going on where it stopped, addressing your review, repairing the
  pull request.
- **A hand-back says why:** it has a question for you, the checks are not green, the change is too large, it would change a protected
  file, too hard for the model, and so on, from a fixed list. The question itself is still only on the issue.
- News that is about no issue loses the word `Factory` in Telegram and starts with 🔴 when you must act, ℹ️ otherwise.
- The webhook (`NOTIFY_WEBHOOK`), the macOS notification and `title`, `message`, `kind` and `link` in `news.jsonl` are as they were.

### Added

- Telegram and the sessions that listen are told, without a sound, when a run stops at Claude's usage limit and the issue is back in
  the queue (`⏸ Paused — Claude usage limit`, with the time it starts again), and when a review round or the steward is called off.
- `news.jsonl` lines about an issue carry `issue`, `state`, `what`, `you` and `next`.

## 9.0.0 - 2026-12-25

### Breaking

- **Goals** (a number to reach, attempt by attempt: `factory goal`, the label `factory:goal`, `GOAL_BRANCH_PREFIX`, the chart of
  attempts). Describe such work as a feature whose done-when names the number. An open goal issue is refused with `kind must be
  feature or bug`; close it, or plan it again as a feature. The routines `ci-speed`, `bundle-size` and `slower` propose features now.
- **Projects** (a document with milestones, `factory project`, `factory feature --project N`, the label `factory:project`). Plan a
  large idea as several features with [task contracts](docs/running.md#issues-and-task-contracts) that depend on each other. An open
  tracking issue stays as it is on GitHub; the factory no longer reads it.
- `factory labels`: `factory init --labels` creates the labels.
- `factory watch on`, `off`, `status`, `pause` and `resume`: they were `factory loop start`, `stop`, `status`, `pause` and
  `resume` under a second name. `factory watch tick` stays; the loop calls it.

### Changed

- **Runs of the same commit check the base branch once.** A green baseline counts for the next runs that start from the same commit with
  the same checks, for a day (`BASELINE_REUSE`, in seconds; 0: before every run). A batch of five issues made the project's whole
  checks five times before any work started.
- **The loop sees new work within seconds.** Between two checks it asks GitHub every `WATCH_LOOK` seconds (3), with one short
  call that GitHub does not count against the rate limit while nothing changed, whether an issue or a pull request changed, and checks at once when one did. An issue that you approve, on this machine or
  on another, waited up to `WATCH_INTERVAL` (300 seconds) before. 0 turns it off.
- **Every command starts faster:** what Node compiled is kept in the hub (`cache/node`), where no agent writes.

### Added

- `GATES_PARALLEL=true`: types, lint and tests run at the same time, and the build after them.
- `PUSH_HOOKS=false`, in the hub: a push of the factory runs no git hook of the repository. For a `pre-push` hook that makes the
  checks again, which the gates made on that very commit; it ran at every claim and every pull request.
- The README says how to work in two ways: everything on your Mac, or you decide there and another computer builds.
  [What takes the time in a run](docs/running.md#what-takes-the-time-in-a-run) says where the minutes go.

### Removed

- **The GitHub Actions workflows of this repository** (`test`, `secrets`, `release`). Tests run on your machine, and a release is
  tagged and created by hand ([CONTRIBUTING](CONTRIBUTING.md#releasing)).
- The removal of the loop's schedule from before 5.0.0 (a LaunchAgent or a cron line) when the loop is turned on or off.

## 8.1.0 - 2026-12-24

### Added

- **Upper and lower case do not get past a check:** `.GitHub/workflows/x.yml` is protected like `.github/workflows/x.yml`, the same goes for
  locked tests and for the files that decide the checks, and no new file may have the name of another one but for its case (`name_clash`):
  on macOS and Windows it would take its place.
- **Each run in a container of its own** (`RUN_IN=container`, in the hub; off by default). Agents, reviewers, the tester's app,
  the setup, gates and tests work in a new container that has the worktree and no GitHub token, nothing else of the machine, limits
  for processors and memory (`RUN_CPUS`, `RUN_MEMORY`), and a network that reaches Claude, the package registries and what
  `NETWORK_ALLOW` names. The factory outside picks, claims, pushes and opens the pull request, and takes only checked
  commits back: no hook, setting or link that an agent leaves is followed there. With the factory itself in a container,
  `docker/compose.engine.yaml` gives it an engine of its own ([how](docs/linux-docker.md#each-run-in-a-container),
  [what it does not stop](docs/security.md#each-run-in-a-container)).
- **Saved work that any machine can continue**, off by default: with `SAVED_WORK=remote` in the hub, a
  hand-back, a usage-limit pause and a root cause that waits for approval also go to
  `refs/factory/saved/<branch>` on origin, uncommitted files included, and any machine with the setting
  continues them in a fresh session, one at a time ([running](docs/running.md#continuing-on-another-machine)).
  Work with a `.env` or what looks like a key stays on its machine, and so does everything on a public
  repository unless `ALLOW_SAVED_WORK_ON_PUBLIC_REPO=true`, or when `origin` pushes to another address than the one GitHub reports. What comes from origin is used only when the
  last comment of the factory names it, and files that only one machine's git ignores are named and kept there. Goals stay on their machine, whose numbers they compare ([security](docs/security.md#saved-work-on-origin)).
- `factory release N --claim` frees saved work that a machine which is gone has claimed.
- **Pictures only where they help** ([pictures](docs/configuration.md#pictures)). A pull request that alters a flow or a structure shows it before
  and after, from the verifier. A goal with at least 3 measured attempts gets a chart above their table. The tester names the
  pictures that show what people see now, and with `BEFORE_PICTURES=true` takes the same ones of the app before the change. They
  stay on your machine, unless you set `PR_PICTURES=true` in the hub and the repository is private. An override of
  `prompts/verify-*.md` or `prompts/try-app.md` needs the new part to get them; without it nothing changes.
- **"Explain PR 57"**, or `/factory:explain 57`: one page about a pull request that stays on your machine
  ([running](docs/running.md#a-page-that-explains-a-pull-request)). `factory explain` is the command behind it.
- **Projects:** `/factory:new` also takes only an idea, or a whole system, with or without a repository. You approve one
  document with the product, the architecture and milestones, and then the issues of each milestone once the one before is
  merged. The desk asks whether to go on or to change the plan, and says when reality differs from it. Everything is read from
  GitHub, and creating is safe to repeat (`factory:project`, `factory project`, `factory feature --project N`;
  removed in the next release).
- **What was too hard is kept:** issues given up with `rounds_exhausted` or `goal_no_gain` get the label `factory:too-hard`.
  `factory status --too-hard` lists them with the model that gave up, and the loop suggests them once after the model changed
  ([running](docs/running.md#what-was-too-hard)).
- **The steward keeps a draft pull request ready**, with `STEWARD=true` in the hub (default `false`). A conflict
  with the base and a check that fails because of the change start a round of their own, with the gates, the
  tester and a fresh verifier before the push, never by force. A check that fails on the base branch too, or passes when it
  runs again, is only said on the pull request, and the routine `broken-tests` reads it. GitHub's "Request changes"
  by someone in `ALLOWED_AUTHORS` starts a review round without the label. At most `STEWARD_ROUNDS` (3) for a
  pull request, and nothing is pushed while a person reviews. A goal is measured again in each round, and the desk shows
  what the steward cannot repair. `factory steward`, the label `factory:steward`
  ([running](docs/running.md#the-steward-a-pull-request-stays-ready)).
- **Goals**, a third kind of work next to features and bugs: you set a number and its target ("make loading 10 times
  faster without users noticing"), and the factory finds the way. `/factory:new` settles the measurement, what must not
  get worse, and the limits for cost, attempts and size (`factory:goal`, `factory-goal`). The runner measures every
  attempt itself, with the files that measure and those its commands name locked: what is better beyond the noise stays as one commit, the rest is taken back and noted. One pull request
  with every attempt and its effect. When the repository cannot measure it yet, the factory writes the measurement first
  and you approve it (removed in the next release).
- **Routines:** the factory looks for work on a schedule and proposes it as issues that wait for you
  (`factory:proposed`, never ready). 17 come with the kit, such as `broken-tests`, `dead-code` and
  `stale-docs`; a repository changes them or adds its own in `.factory/routines/`. All are off until you turn one on,
  after a preview that creates nothing. The loop runs what is due when nothing else waits; without
  evidence Claude is not called. Rejected proposals do not come back, a changed text stops its routine,
  `ROUTINES_MAX_WEEKLY` (5) limits all of them together, and a security finding never becomes an issue that
  others can read. `/factory:routines`, `factory routines` ([running](docs/running.md#routines-looking-for-work)).
- **The factory can have a GitHub account of its own** (`FACTORY_ACCOUNT`, in the hub). That account
  decides nothing: it cannot approve a root cause, ask for changes or answer as a person, and an issue
  it creates runs only after someone in `ALLOWED_AUTHORS` put `factory:ready-to-implement` on it, after
  the last edit of its title and text, and did not take it off again. You can then use GitHub's own Approve and Request changes on its pull
  requests. Without the setting everything is as before.
- **The agent of your conversation may answer what is written already**, with `AGENT_ANSWERS=sourced`
  (default `off`): `factory batch answer N --by-agent --source "WHERE: QUOTE" TEXT`. The command checks
  the quote, the comment is marked as the agent's, and the pull request lists it apart. It never allows
  a test to change and approves nothing.
- **Auto mode for the agents that write code**, off by default: `IMPLEMENT_PERMISSION_MODE=auto` in the
  hub runs the investigator, the implementer and the fixer in Claude Code's auto mode. The deny list,
  the guard and the granted MCP tools still hold; the verifier, the tester and the reviewers keep `dontAsk`. Use it
  only inside a container ([security](docs/security.md#auto-mode)). A turn that auto mode ends early is
  handed back as `auto_mode_stopped` with the refused actions, and `factory stats` compares the modes.
- **Principles documents.** Write down in about a page each what the product is
  (`docs/PRODUCT.md`), how it is built (`docs/DESIGN.md`) and what it defends against
  (`docs/THREAT_MODEL.md`), and the agents, the independent reviewers, the tester and the verifier are
  pointed to the ones they need, as they are on the base commit. The approved spec wins over them, the verifier
  rejects only with the sentence that is broken, and a risk you accepted is no finding.
  `/factory:init principles` drafts the missing ones with you, `/factory:new` points out a conflict
  while planning, and `/factory:improve` proposes a sentence when you keep giving the same review
  remark. `PRINCIPLES` names other files; the repository's shared config may set it.
- `factory status --paths` lists them under `principles`.
- Six more cases for the evals of the verifier, four of them right but easy to reject wrongly.
- **The desk: one conversation for every repository.** `/factory:desk` tells the news of all of them, shows what
  needs you with what holds up the most work first, and answers, approves, asks for changes, starts, releases or
  turns a loop on or off where you say. It builds nothing and never merges.
  ([The desk](docs/running.md#the-desk-every-repository-in-one-conversation))
- `factory status --all` shows every repository of the hub in one list, `--json` one or all for programs, and
  `factory loop wait --news --all` waits for news of any of them.
- **`--repo OWNER/NAME`** for `factory batch`, `status`, `release` and `loop`: another repository than the one of
  the folder. For one that is not on this machine, `factory batch answer`, `approve` and `review` work through GitHub.
- **`factory batch approve N`** shows the root cause, or the issue of the factory's own account, that waits for
  you, and approves exactly that text. `factory batch review N "TEXT"` puts your words on the pull request first.
- A run that is handed back records what information or permission it did not have (`missing` in `run.json`).
  `factory stats` counts it, and `/factory:improve` groups it into tools to grant. An override of
  `prompts/` needs no change.
- **The factory in a container**, for a machine that builds by itself: `docker/` has the image and a
  compose file, for amd64 and arm64. Tokens come at run time, best as files, and it runs without root.
  [A machine that builds](docs/linux-docker.md) also covers a Mac mini and a Linux VM.
- `factory loop run --all` makes the checks of every repository where the loop is on. With
  `--hand-back`, stopping it hands back what runs.
- `factory loop health` exits with 1 when the loop's checks have stopped, and tells it once through your
  notifications. `factory loop status` says `CHECKS STOPPED`. New setting: `WATCH_STALE_AFTER`.
- **The tester** uses the running app before the verifier: a fresh Claude session tries each acceptance
  criterion as a person would, and what fails goes back to the agent with the steps to see it again.
  It is on once your base branch has `.claude/skills/verify/SKILL.md`; `APP_START_CMD` and
  `APP_READY_CMD` say how the app starts, and `TESTER_TOOLS` in the hub what the tester may use.
  `/factory:init` drafts all three. Without the skill nothing changes. The app and the tester do not get the
  GitHub tokens of the runner's environment. ([The tester](docs/configuration.md#the-tester))
- `factory app` starts your app the way the tester does, and stops it again.
- `bash tests/evals/run.sh --role tester` measures the tester with planted defects.

### Changed

- **`factory batch answer` also works when another machine has the work:** it posts the answer and the label, and that
  machine continues. Before, it refused. An issue whose work was saved nowhere is still refused.
- **`docs/PRODUCT.md`, `docs/DESIGN.md` and `docs/THREAT_MODEL.md` are now protected files:** work that
  changes or adds one is handed back. If agents should keep changing them, set `PRINCIPLES=""` or
  name other files. An override of a prompt needs the line `{{PRINCIPLES_NOTE}}` to point to them.
- While the loop is on, an issue whose run was killed is handed back at the next check, with the reason
  `run_killed`. Before, it stayed `factory:in-progress` until you released it. When another machine may
  have the issue by now, its label stays and you are told.
- A run takes the lock of its issue before it shows up in `factory batch status`, and does not claim an
  issue whose label is gone by then.
- A lock left by a killed process no longer looks alive when another process has its id. Locks of
  older versions are read as before.
- Program output in a hand-back or in the feedback to an agent is cut after 10,000 characters, and
  cannot leave its code block any more.

### Fixed

- **What people write on a pull request while a review round works** is no longer lost: the next round gets it, and the
  comments that the round before had read do not come again.
- **A merge of the base into a PR's branch**, for example with GitHub's "Update branch", no longer counts as part of
  the change in the next review round: not for the size, the protected files, the tests or the proof.
- The guard no longer blocks `git merge-base`, which only reads and was allowed all along. `git merge` stays blocked.
- A private key that was cut before its end is now removed from what the factory posts, and so is a token
  after an underscore. Long text of an agent is searched for secrets before it is cut.
- **A stop no longer misses an agent that is just starting.** With `--now`, no agent, reviewer or tester starts once the stop was
  asked, one that starts at that moment is ended, also with `RUN_IN=container`, and neither a batch nor a check of the loop
  starts another run.
- **An issue no longer stays in progress when GitHub does not take the last label of its run.** The run tries again, then keeps what is
  left on this machine and tells you. The loop's next check or the next `factory run` or `factory batch` finishes it, unless another run has
  claimed the issue or you have changed it. `factory status` lists it, in `--json` as `unfinished`
  ([running](docs/running.md#the-loop-working-by-itself)).

## 8.0.0 - 2026-12-24

### Breaking

- **The factory needs Node 22.18 or later.** It is now written in TypeScript, which Node runs
  directly: there is nothing to build or install. An older Node stops with a message that says so.
  `jq` and `perl` are no longer needed; only the commands shown for reading a transcript use `jq`.
- **Let a running batch finish before you update** (`factory batch status`). The queue has a new kind
  of lock, which the old version does not see: with both at work, a change to the queue can get lost.
  Saved work, history and settings of the old version are read as before.
- If you call the kit's `lib/*.sh` from your own scripts: they are gone. `scripts/gates.sh`,
  `scripts/prove-test.sh` and `hooks/guard.sh` stay.

### Changed

- Stopping a code review also stops the Claude, Codex or gates it started.
- `factory restack` skips a pull request whose branch it cannot fetch, and says so. Before, it could
  report a conflict that was not there.
- When a tool call cannot be checked, the guard now always blocks it, for example when `node` is
  missing. Some errors let the call through before.
- A base that git cannot compare is an error of the proof that new tests fail, no longer a skip.
- `--help` works in every command, also outside a repository.
- The run and review folders hold fewer working files. `run.json`, reports, prompts and transcripts
  stay.
- **The prompts share their common parts.** The hard rules, the build steps and the steps for
  answering a review are one text each, in `prompts/partials/`, instead of a copy in each prompt.
  A prompt names a part with a line like `{{> hard-rules}}`, and you can override a part like any
  prompt. Your existing prompt overrides work as before.
- The `/factory:*` skills are easier to follow: shorter descriptions, one heading per step, and
  their longer files in `references/`.
- `/factory:status N` shows the question of an issue that was handed back.

### Fixed

- `/factory:new` showed examples that the scripts refuse, or that the shell would have run: a test
  command or a name in backticks. It also looked up the size limits without the repository's
  `.factory/config.conf`.

### For contributors

- The code is in `src/`, one file per command and per subject; CONTRIBUTING.md says what is where.
  `tsc` checks the types in CI, and `tests/unit/` holds the unit tests.
- `gates.sh` and `prove-test.sh` are in `scripts/`. If you call `gates.sh` by its
  path in the plugin, use `factory gates` instead.

## 7.2.0 - 2026-12-22

### Added

- **An agent can no longer pass by changing its own checks.** Before, a run could narrow the `test`
  script in `package.json` or loosen `tsconfig.json` and still be GREEN. Now a change to an existing
  script or to lint, type and test configuration goes back to the agent (`check_config_changed`).
  New dependencies are fine. If the work needs such a change, allow the file with `--test-change`,
  in the issue or in your answer, as for an existing test. `CHECK_GLOBS` names the files; a
  repository's `.factory/config.conf` can add to it.
- The verifier gets a list of new lines that switch a check off (`eslint-disable`, `@ts-ignore`,
  `.skip`...).
- For contributors: `tests/evals/run.sh` measures the verifier on changes with a known defect and on
  sound ones, with a spending limit.
- `IMPLEMENT_EFFORT` and `VERIFY_EFFORT` set how hard the agents think. Empty by default: no change.
- **`REVIEWER_CODEX_EFFORT` (`high`):** the effort of the `codex` reviewer, and of Codex in a code
  review. Passes take about two to three times as long as before, and use more of your OpenAI
  account; `medium` is as before.
- **For you to decide:** a reviewer now also reports what goes wrong although the change does what the
  approved task says. The agent does not leave the task for it; the PR lists it for you.
- **One more pass for the last fixes,** when `REVIEWER_ROUNDS` are used up and no pass has seen them.
- **Reviewers also read a round on your PR comments,** and know what was found and answered before. The
  reply on the PR says what they found.

### Changed

- **Agents load only the MCP servers of the tools you granted** with `factory tools add-mcp`, and none
  when you granted no MCP tool. Before, each session loaded every server you have. If the agents used
  an MCP tool that only your own Claude Code settings allow, grant it. A granted tool from a plugin, a
  claude.ai connector or `.mcp.json` still loads them all; the run's log says so.
- **Independent reviewers overlook less.** Later reviews of the same commit found real bugs that the
  `codex` reviewer had not reported. It read at the model's default effort, was told not to question
  the task, and never saw the last fixes or a round on PR comments. Now:
  - Reviewers are told to read the code that the change meets outside the diff: validation, limits,
    caches and clients made for the old values.
  - A requirement of the task that is still not met must be answered by the agent, also when older code
    is the cause. Before, it was only listed as an older problem.
  - A wrong `REVIEWERS` setting now also stops a round on PR comments, before anything is claimed.
  - A finding can have `in_task`. Reviewers of your own keep working without it.

## 7.1.0 - 2026-12-22

### Added

- **The session that runs the loop tells what happens, by itself:** an issue started, a PR or a root
  cause is ready, an issue needs you, the loop is held back. No more `/factory:status` to find out.
- **`/factory:loop monitor`** shows the same news in any other session, starting with what you missed
  while no session was open.
- **Telegram:** `factory telegram setup` in a terminal connects a bot of yours; every repository on the
  machine then sends its news there, also while no session is open.
- `factory loop wait --news` (JSON) and `factory loop run --session`, which ends when news waits and no
  session listens, so that Claude starts listening again.
- Notifications also when an issue could not start or continue, and once when the loop starts nothing
  new (too many decisions waiting, a folder it cannot read).
- **`CHECK_TIMEOUT` (900 seconds): a check that never ends is stopped.** It holds for each gate,
  each verification command of a task contract and the run of the new tests without the change.
  Before, one test that hung held its run, and the queue behind it, until someone noticed. Raise
  it if a gate of yours needs more than 15 minutes.

### Changed

- After updating, run `/factory:loop start` again in the sessions that run a loop.
- **Tests that hang or cannot run no longer count as proof.** `prove-test.sh` read every failure
  as "the tests fail without the change", also a test stopped half way or a test command that does
  not exist. Now the first is `status=TIMEOUT` and goes back to the agent (`prove_timeout`), the
  second is `status=ERROR` and is handed back. The same holds for the regression test of a bug
  (`repro_timeout`, `repro_error`).
- **Feature and bug issues start with a part for people.** An overview, an "At a glance" summary
  (done when, scope, tests; for a bug the expected and actual behavior) and what happens next come
  first; the blocks the factory reads, unchanged, are collapsed under "For the factory". Old
  issues and old override templates keep working.
- **The root cause comment opens with the root cause, the proposed fix, the files to change, the
  open questions and your decision.** The full investigation is collapsed below.
- **The hand-back comment opens with what stopped the issue and what it needs from you.** The
  details are collapsed below.
- `factory-feature` and `factory-bug` take `--overview TEXT` (optional, may span lines, refused
  if it holds a factory marker comment); `/factory:new` writes it.

### Fixed

- **An agent's gates give the same answer as the runner's when read-only tools are set up.** The
  environment of the tools (`factory tools set-env AWS_PROFILE=...`) was also there when the agent
  ran `gates.sh`, so a test that depends on it failed for the agent only, and the issue was
  handed back as blocked. `gates.sh` now runs without it; the tools themselves keep it.
- **A run no longer pays again for the runs before it.** Claude Code reports for a resumed session
  all it has cost so far; the kit added that up as the cost of each call. A continued issue could
  be handed back as `budget_exceeded` after a few turns, and `factory stats` and
  `MAX_COST_PER_DAY` counted too much. Each call in `run.json` now has its own `cost_usd`, and
  `session_cost_usd` for the session so far. Runs recorded before keep their numbers.

## 7.0.0 - 2026-12-19

### Breaking

- **`/factory:code-review` reviews in your session and always asks before it posts.** It used
  to start one separate Claude session and post when you had said `post`. Now Claude Code's own
  `/code-review` at high effort reads the pull request in the session, every finding is checked
  against the code and explained with its priority, and you choose which ones are posted; the
  `post` argument is gone. It also asks before it moves a factory issue to
  `factory:changes-requested`. Because your own session now reads the pull request, see
  [security](docs/security.md#reviewing-pull-requests-you-did-not-write) before you review a
  stranger's. `factory code-review N [--post]` in a terminal and the `factory:review-requested`
  label work as before.

### Added

- `CODE_REVIEW_CODEX=true` (your own config only): Codex reads the pull request beside Claude, at
  high effort and read only. If it cannot start, fails or is too slow, the review says why and
  goes on with Claude. It sends code to OpenAI: the whole repository at the pull request's commit
  when it is private, only the diff for a fork or a public one.
- A review in the session reads what was already said on the pull request and on its issue, so it
  does not raise the same thing again.
- `factory code-review N --prepare`, `--codex ID`, `--post-review ID [--changes-requested]` and
  `--discard ID`: the steps of that review. A prepared review holds its pull request for two
  hours; the loop leaves it alone.

## 6.0.0 - 2026-12-18

### Breaking

- **The loop runs in a Claude session, not on a schedule.** The LaunchAgent on macOS and the cron
  line elsewhere are gone. The session that ran `/factory:loop start` makes the checks of its
  repository while it is open (or `factory loop run` in a terminal); another repository has a
  session of its own. After updating, run `/factory:loop start` once in each repository: it
  removes the old schedule; a cron line you remove yourself, with `crontab -e`.
- `factory loop start` only turns the loop on in a repository; `factory loop run` makes the
  checks, and takes `--interval`. In `factory loop status --json` each repository has its
  `runner`, `here` names this one, and `schedule` and `macos_blocked` are gone.

### Added

- `factory loop wait --json`: the questions as JSON, for the session that listens.

### Fixed

- The loop works for a checkout in Documents, Desktop or Downloads on macOS, which a schedule may
  not read.

## 5.0.0 - 2026-12-17

### Breaking

- **An install from before the plugin can no longer be moved** (0.x, a `.factory` folder with the
  kit in each repository). Gone are `factory init --migrate`, `install.sh`,
  and the install id from before 2.0.0 (`factory@factory-template`). Who still has one updates to
  4.1.0 first.
- `factory history prune --orphans` has no `--yes` any more: it only deleted exports of those old
  installs.

### Added

- **Independent reviewers, off by default.** Codex, a fresh Claude session or a script of your
  own reads every change of a feature or a bug fix after the checks and before the verifier.
  The agent fixes each finding or declines it with a reason, the change is read again until
  nothing new turns up, and the verifier judges the answers
  ([how it works](docs/configuration.md#independent-reviewers)).
  - Turn it on with `REVIEWERS="codex"` (or `claude`, `codex claude`, the name of your script)
    in the repository's `config.conf` in the hub. `/factory:init` offers it when Codex is
    installed. **With `codex`, your code goes to OpenAI.** A repository's own
    `.factory/config.conf` cannot turn one on.
  - New settings: `REVIEWERS`, `REVIEWER_ROUNDS` (3), `REVIEWER_TIMEOUT` (1800 seconds),
    `REVIEWER_CODEX_MODEL`, `REVIEWER_CLAUDE_MODEL`
    ([configuration](docs/configuration.md#settings)).
  - It costs one more call per reviewer and pass, and one more turn of the agent when there is
    something to answer. What Codex uses does not count in `MAX_COST_PER_RUN`, nor does a
    `claude` reviewer that was stopped at `REVIEWER_TIMEOUT`.
  - A reviewer that is missing, signed out or too slow stops nothing. The PR has a section
    **Reviewers**: what each found, what was declined and why, and who did not review.
  - Findings and answers survive a hand-back. `run.json` records them, and
    `factory history stats` shows for each reviewer the passes, minutes, and findings fixed and
    declined.
  - **If you have prompts of your own:** a `resume.md` without `{{FINDINGS_NOTE}}` still works.
    But a run that continues with open findings then hears of them only from the checks, which
    costs one more round. Add the line to save it.

### Changed

- The documentation is much shorter: a short README, a
  [visual guide](https://tuanquanghpvn.github.io/factory-kit/guide.html) with the whole idea on one
  page, and four pages to look things up. What contributors need is in `CONTRIBUTING.md`.
- A batch that stops because every issue would fail the same way names the reviewer settings
  as a possible cause too.

### Fixed

- A feature or fix that asked a second question could continue without an answer to it, when the
  answer to the first one had been written in the same second.
- `factory batch status` could fail when a run ended at that very moment.

## 4.1.0 - 2026-12-16

### Added

- **Answer a handed-back issue, and the same work continues.** A feature or a fix that stops
  for you keeps its branch, worktree and Claude session, and says on the issue what it needs.
  Answer there and put `factory:ready-to-implement` back, or answer from a session or a
  terminal. Before, `factory release` was the only way on for a feature, and for a fix that
  had commits, and it deleted the work. Bug investigations resumed since 4.0.1; new for them
  are the question in the hand-back, the two other ways to answer, and leftovers of the
  investigator no longer blocking it ([answering](docs/running.md#when-an-issue-needs-you-answering)).
- **The open session asks you.** `/factory:run` and `/factory:loop start` hear when an issue
  stops with a question, show it, and send your words; they never answer for you.
- **`factory batch answer N "text"`** (or `--file`) posts your words on the issue as they are
  and runs it next; a text with what looks like a key or token is refused.
  **`factory batch questions`** shows what waits for you, and so does `factory status`.
  **`factory batch wait --question`** and **`factory loop wait`** return when an issue needs
  you.
- **An answer can allow an existing test to change**, named with its reason on a line of its
  own after the hand-back (`--test-change "PATH: REASON"`). It cannot lift protected paths,
  size limits or a bug's locked regression test.
- **Your answers bind the verifier too**, and the PR shows them under "Answered during the
  run". Later review rounds read them again.
- `run.json` records the `question`, what a run `resumed` and whether the issue went
  `back_to_human`; `factory stats` counts the open questions.

### Changed

- **`MAX_REVIEW` is 8 by default** (was 3): up to 8 decisions may wait for you before
  nothing new starts. A value set in a config file stays as it is.
- **Open questions count toward `MAX_REVIEW`**, with draft PRs and root causes. Answered
  issues are not held by it, like review changes, and run before new work.
- **A feature stopped by a Claude usage limit keeps its work** and continues after the reset.
  Before, its branch and worktree were deleted. Another machine no longer picks it up, as
  its branch stays on origin; `factory release N` frees it. With `REMOTE_CLAIM=false` no
  branch is there, and another machine with the loop on starts it from the beginning.
- **A comment on the issue that someone outside `ALLOWED_AUTHORS` edited no longer counts**,
  as an answer, as guidance for a bug or as the factory's question. When GitHub cannot be
  asked who edited one, nothing starts
  ([security](docs/security.md#who-can-make-the-factory-work)).
- **A resume that is refused says why on the issue** and leaves it in `factory:needs-info`,
  not ready, so the loop does not try it at every check.
- A batch runs an issue again that was handed back and is ready again; it used to wait for
  the next batch.
- The loop starts no batch for a ready issue that another machine has claimed.
- `factory history share` without `--with-text` leaves out questions and the reasons of
  changed tests.

### Fixed

- The lock of a run that was killed no longer keeps saved work from continuing: the next run
  takes it over once that process and the agents it started are gone.
- A run that failed or was stopped just after it opened its PR can be continued: the next run
  only finishes (labels, cleanup), without an agent. One that has more to do updates the open
  PR; before, it failed because the PR was there.
- What you answer while a bug is being investigated reaches the fixer, the verifier and the PR.
- A question asked in the call that reaches `MAX_COST_PER_RUN` is handed back as a question;
  a rejection by the verifier in that call keeps its findings for the next run.
- **Agents were denied the gates when they quoted the path**, as they must when it has a
  space, such as a Claude profile in `~/Library/Application Support`: a finished fix was
  handed back as blocked. The quoted command is allowed now, next to the bare one, and the
  prompts use it. The runner and the code review use the kit's real path. Superpowers'
  helper scripts had the same problem and are allowed quoted too. If you copied
  `settings/implementer.json` or `settings/verifier.json` to a repository's data folder,
  add `"Bash(bash \"{{GATES}}\":*)"` to its `allow` list.
- **A locked test could be edited when the list of locked tests was very long** (more than
  64 KB, over a thousand files): the guard hook, and the runner's check after it, could miss
  a match near the top of the list. Other lookups in long lists had the same problem.

## 4.0.1 - 2026-12-15

### Added

- **A bug investigation that was handed back resumes.** Answer on the issue, put
  `factory:ready-to-implement` back and run it: it continues from its branch with the
  committed test, its report and your answers. Before, the only way on was
  `factory release`, which deleted them. A worktree that has local changes or moved is
  refused. The hand-back comment says so, and always includes the report when there is one.
- **The investigator reads your comments on the issue.** They are binding and win over the
  bug report; the factory's last hand-back (report and open questions) comes with them.
- **Probe files.** The investigator names a probe in the test tree `*.factory-probe.test.*`
  and the runner deletes it after the round. A committed test with `probe` or `scratch` in
  its name is refused (`probe_committed`).
- `factory release` says how many commits are lost, and that a handed-back investigation
  could resume instead.

### Changed

- Every comment the factory posts on an issue has a `<!-- factory-...` marker, so none is
  read as human guidance. Unmarked ones from older versions are known by their first line.

### Fixed

- **A stopped run could leave its issue in `factory:in-progress`.** A second stop signal
  during the hand-back ended it after the comment and before the label. The label is now
  set first, and further signals are ignored until the hand-back is done.
- **The loop said "on" but never ran after an update.** The schedule runs
  `~/.factory-hub/bin/factory`, which only `/factory:init` copied; a copy from before 2.0.0
  looks only for `factory@factory-template`, so it ran the old kit and every check failed
  with `factory: unknown command: watch`. `factory loop start` (and `factory watch on`) now
  copies this kit's command first.
- **`factory loop status` shows a schedule that runs nothing.** Installed but no check for
  three intervals: `NOT RUNNING`, with the last line of `launchd.log` (or `cron.log`) and
  the fix; `--json` has it in `schedule.failing`. `/factory:status` says so first, and
  `/factory:loop start` installs the schedule again instead of saying it is already on.
- **A checkout in `~/Documents` (or Desktop, Downloads, iCloud Drive) never ran from the
  loop on macOS.** macOS closes these folders to background jobs without a prompt, so
  every scheduled check failed with `not inside a git repository` while the same check
  from a terminal worked. `factory loop start` now warns with the fix (move the checkout,
  `factory init --relink`), the last check says `blocked by macOS`, and `factory loop
  status` marks the repository (`macos_blocked` in `--json`).

## 4.0.0 - 2026-12-14

### Breaking

- **Commands that follow what you want to do.** Every action is a verb; the present is
  `status`; the past is `improve` (migrating):
  - `/factory:setup` is now **`/factory:init`**, which also writes the team's shared files
    when the repository has none (for you to commit) and gets the gates green. Safe to run
    again; `/factory:init tools` for read-only tools.
  - **`/factory:loop start | stop`** lets the factory work by itself, or stops it: it runs
    what is ready right away, then checks every few minutes, and offers budgets and phone
    notifications on its first start. It replaces `/factory:setup watch`, and in a
    terminal `factory loop start|stop|status|pause|resume` replaces `factory watch ...`
    and `factory stop` (both still work).
  - **`/factory:status`** shows the present only: what needs you, what runs, the loop,
    stacked PRs, waiting issues, one issue. The numbers over time moved to
    **`/factory:improve`**, which shows them before it proposes changes.
  - **`/factory:run`** runs the issues you name; for everything ready, `/factory:loop start`.

### Added

- **Task contracts, in software-factory's format.** `/factory:new` writes one contract per
  issue in `docs/plans/<workstream>.md` (goal, spec refs, dependencies, non-goals,
  acceptance, verification, risk; optional scope, invariants, edge cases), and
  `factory-feature --contract plan.md#id` pins it in the issue. The implementer and the
  verifier get it as binding input (the verifier checks each acceptance criterion), the
  runner runs its verification commands itself after the gates, and the PR shows its
  non-goals and the contract. `factory plan validate|list|show` checks plans; plans written
  for software-factory validate as they are (task contracts).
- **Shared settings in the repository.** `/factory:init` (`factory init --shared`) writes
  `.factory/config.conf`, `docs/plans/README.md` and a section in `AGENTS.md` for the team
  to commit, so every machine that builds uses the same gates and test layout. The file is
  read as plain `KEY=VALUE` data for repository settings only; who may queue work, budgets
  and tools stay in each person's hub ([shared settings](docs/configuration.md#shared-settings)).
- **Dependent tasks run in order, as stacked pull requests.** An issue whose task
  contract depends on another task waits (no claim, `factory run` exits 8) until that
  task has a PR, then builds on top of it: its PR targets that branch and shows only its
  own changes. The parts of a split are all queued at once instead of held. `factory
  restack` (run by the loop) replays a stacked PR when its base gets new commits, retargets
  it when the base merges with a merge commit, and replays only its own commits onto the
  trunk after a squash merge (`git rebase --onto`), re-running the gates and force-pushing
  with a lease; a conflict changes nothing and is reported once. `STACKING=false` waits
  for the merge instead ([stacked PRs](docs/running.md#dependent-tasks-and-stacked-pull-requests)).
- **Go, Rust and Python.** `LANGUAGE` (detected from the repository's root) sets the test
  layout and gate commands: `go build/vet/test` with `*_test.go`, `cargo check/clippy/test`
  with `tests/*.rs`, `ruff`/`pytest` (and `mypy` when configured) for Python. Before,
  these repositories needed every `GATE_CMD_*`, `TEST_FILE_REGEX` and `TEST_FILES_CMD` set
  by hand, or their tests counted as code ([languages](docs/configuration.md#languages)).

### Changed

- **A PR description written for the reviewer.** The draft PR now opens with what changed
  and why, the main changes, what is out of scope (the spec's non-goals), what to check
  before merging (with `file:line`) and how it was checked. The verifier, a session that
  never saw the author's reasoning, writes the summary and the PR title; without one, the
  runner builds it from the diff and says so. The runner's evidence, the verifier's
  report and the implementer's notes are folded below it
  (the pull request description).
- **The description follows the review.** After the factory addresses your comments, it
  rebuilds that top part for the whole PR as it is now, instead of only commenting. PRs
  opened by an older factory keep their description.

## 3.0.0 - 2026-12-14

### Breaking

- **Six commands, one job each.** `/factory:stats` is now `/factory:status`, which also
  answers what runs right now and the log of one issue. `/factory:review` is now
  `/factory:improve` (it improves the factory; it never reviewed pull requests).
  `/factory:run` only runs issues: progress moved to `/factory:status`, stopping to the
  terminal command `factory stop`. See migrating.

### Added

- **The watch: the factory runs by itself.** `/factory:setup watch` (or `factory watch
  on`) installs a schedule (a LaunchAgent on macOS, a cron line elsewhere) that every few
  minutes runs the ready issues, the review changes and the requested code reviews of
  the repositories with `WATCH=true`. It holds back at `MAX_REVIEW`, at
  `WATCH_MAX_ACTIVE` jobs on the machine, past `MAX_COST_PER_DAY`, while paused, and at a
  Claude usage limit until it resets. `factory watch status|pause|resume|off`.
- **`/factory:code-review`: review any pull request.** A fresh reviewer, against the
  approved spec when the PR closes a factory issue, with superpowers' code-reviewer
  checklist; findings by severity with `file:line`. It runs a PR's code (dependencies,
  gates) only for `ALLOWED_AUTHORS` on a branch of this repository; anyone else's PR, or a
  fork, is read without a shell, outside any repository. Shown, or posted as one Comment
  review with inline comments on diff lines; never Approve or Request changes. The
  `factory:review-requested` label asks the watch for a review from GitHub.
- **Budgets:** `MAX_COST_PER_RUN` hands back a run that costs more (`budget_exceeded`),
  `MAX_COST_PER_DAY` stops the watch for the day. `factory history stats` reports
  `per_run_p90` and `per_day_max` to set them from.
- **Claude usage limits** no longer park features: the issue goes back to the queue with a
  comment, the batch stops starting issues and the watch pauses until the reset (exit 7).
- **`factory stop [--now]`**: stops every batch and code review on the machine and pauses
  the watch.
- **Notifications to a phone:** `NOTIFY_WEBHOOK` (an ntfy topic or a Slack webhook) gets
  draft PRs, hand-backs, root causes, code reviews, and the watch pausing, with links.

## 2.0.0 - 2026-12-13

### Breaking

- **Renamed to factory-kit.** The repository is `tuanquanghpvn/factory-kit` and its
  marketplace is `factory-kit`, so the plugin installs as `factory@factory-kit` (it was
  `factory@factory-template`). The plugin name, the `/factory:*` commands, the terminal
  command and the data in `~/.factory-hub` do not change. Each machine reinstalls once and
  runs `/factory:setup` to refresh the terminal command
  (migrating).

### Changed

- The terminal command and the agents' plugin isolation accept both install ids, so a
  machine works during the move.

## 1.3.0 - 2026-12-13

### Changed

- **Files deleted whole have their own limit.** `MAX_CHANGED_LINES` and `MAX_TEST_LINES`
  now count only files that are added or changed; the lines of files deleted whole count
  toward the new `MAX_DELETED_LINES` (default 2000), and over it the issue is parked as
  `check:deleted_too_large`. Removal work is no longer held to the 400-line code limit.
  The diff summary shows deleted files apart (`1 file(s) deleted -300`).
- **Dead code outside the spec is the human's call.** The implementer removes unused code
  (files, bindings, dependencies, config keys, secrets) only where the spec or plan says
  so, and lists what it left in place in its summary. The verifier never rejects for work
  the spec does not ask for: code left unused is at most a `[minor]` follow-up. Before,
  the two could disagree until the rounds ran out.
- **`/factory:new` traces removals.** When the plan removes something, it lists what only
  that code used (files, bindings, dependencies, config keys, secrets, tests) and asks
  whether the chain goes in this issue (spec, plan, `--test-change`) or stays for a
  follow-up issue. Its size estimate counts deleted files apart.

## 1.2.0 - 2026-12-13

### Added

- **Tests that may change.** A feature or bug issue can list existing test files that its
  work may modify or delete, each with a reason, for example the tests of an API the
  change removes. `/factory:new` proposes the list; you approve it with the spec or the
  bug report, and the content hash pins it. With `TESTS_ARE_LOAD_BEARING=true`, only those
  files open up, only for the implementer and the fixer; every other existing test stays
  locked. The verifier holds each change to its reason, and the PR lists the tests that
  changed (how it works).
  `factory-feature` and `factory-bug` take `--test-change "PATH: REASON"`; issue templates
  take an optional `{{TESTS}}` placeholder.

### Fixed

- The `defaults.conf` comment on `SUPERPOWERS_SCRIPT_DIRS` described the lookup from before
  1.1.0.

## 1.1.0 - 2026-12-13

### Added

- **Superpowers is a dependency.** `plugin.json` declares
  `superpowers@claude-plugins-official`, so installing or updating the factory installs it
  from Anthropic's official marketplace. If you have superpowers from
  `superpowers-marketplace` too, keep one copy
  ([troubleshooting](docs/troubleshooting.md#superpowers-is-missing-or-loads-twice)).
- Each run records the superpowers version and copy in `run.json`; `factory status` shows
  it, `factory status --paths` reports it with every superpowers install, and
  `factory history stats` counts runs by superpowers version.
- `/factory:setup` reports the superpowers version and warns when it is missing or
  installed from two marketplaces.

### Fixed

- The agents were allowed the helper scripts of every superpowers-like folder under
  `~/.claude/plugins` (old cached versions, marketplace clones, other plugins' skills with
  the same names). Now only the copy Claude Code loads, from its install record.
- The verifier's code-reviewer checklist could come from an old cached superpowers, and
  versions were compared as text (9.9.9 above 10.0.0).

## 1.0.0 - 2026-12-13

The factory becomes a Claude Code plugin. Moving an existing install:
docs/migrating.md.

### Breaking

- **Installed as a plugin, once per machine:** `claude plugin marketplace add
  tuanquanghpvn/factory-template`, then `claude plugin install factory@factory-template`.
  The kit is no longer cloned into `<repo>/.factory`; `install.sh` only prints these steps.
- **Commands are namespaced:** `/factory:new`, `/factory:run`, `/factory:stats`,
  `/factory:review`, `/factory:setup` (were `/factory-new`, ...).
- **Nothing in the repository.** Data lives in `~/.factory-hub/repos/<owner__repo>/`
  (config, runs, history, docs, overrides), worktrees in
  `~/factory-worktrees/<owner__repo>/` (`WORKTREE_ROOT`). No folder, no ignore line.
- **The hub holds the data itself.** `factory history export` does nothing; `AUTO_EXPORT`
  is replaced by `AUTO_SYNC`; `HUB_INCLUDE_TEXT` by `factory history share --with-text`;
  the hub moves only with `FACTORY_HUB_DIR`.
- **Specs and plans written by `/factory:new` are saved in the hub and not committed**
  while planning; the issue carries them and the factory commits them in its PR.

### Added

- `/factory:setup` sets a repository and the machine up: checks the tools, registers the
  repository, migrates an old install, creates labels, read-only tools, the terminal
  command, and (macOS) keeps the worktrees out of Time Machine and Spotlight.
- `factory` terminal command (`factory run 12`, `factory batch status`, `factory stats`),
  copied to `~/.factory-hub/bin`, which finds the installed plugin.
- `factory init` (`--relink`, `--migrate [--dry-run]`, `--exclude-from-backup`),
  `factory gates`, `factory status --check` and `--paths`.
- Commands work from any folder of any checkout, including linked worktrees (Orca): the
  repository is resolved to its main checkout. One checkout per repository is registered
  on a machine.
- `factory history share DIR [--with-text]` and `factory history prune --orphans`.
- Batches keep the plugin version, repository and data folder they started with.
- CI validates the plugin and the marketplace with `claude plugin validate --strict`,
  lints the workflows, and scans for committed secrets (gitleaks).
- Releases are automatic: when `main` carries a version without a tag, the `release`
  workflow runs `claude plugin tag --push` and publishes a GitHub Release with the
  changelog section (Releasing).
- MIT license, `CONTRIBUTING.md`, `SECURITY.md` (private vulnerability reports), issue and
  pull request templates.

### Changed

- The agents' sessions run with the factory plugin turned off (`enabledPlugins` in their
  `--settings`); superpowers and the user's other plugins still load.
- Runs record the kit version as the plugin version, plus the commit for a development
  clone.
- Existing worktrees are found by branch, so moving `WORKTREE_ROOT` keeps them reachable.

## 0.x - 2026-12-12 to 2026-12-13

The kit cloned into `<repo>/.factory`. The last commit is tagged `v0-final`.

- Local runner: features and a two-phase bug flow (investigate, approve the root cause,
  fix) with deterministic checks (gates, prove-test, protected paths, size limits for code
  and tests) and a fresh verifier aligned with `superpowers:requesting-code-review`.
- Review loop: the factory addresses PR comments with `superpowers:receiving-code-review`
  and answers each item on the PR.
- Background batches from a Claude session, one at a time or in parallel, with progress
  and stop.
- Run history, GitHub outcomes, the dashboard (`/factory-stats`), repository and kit
  reviews, and a local hub across repositories.
- Read-only MCP and CLI tools for every session.
- `/factory-new` as the single entry for new work; issues made from templates.
- Five skills in the Claude Code skill format; tests on macOS (bash 3.2) and Linux.
