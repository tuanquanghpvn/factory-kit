# Goal issue

Turn a wish for a better number ("make loading 10 times faster without users noticing") into one GitHub
issue the factory can work on unattended. The runner measures where the number stands, a fresh agent tries
one change at a time, and the runner measures each itself: what is better beyond the noise stays as a commit,
the rest is taken back and noted. It ends at the target, at a limit or without progress, with one draft pull
request that says honestly what was reached.

Your job is the part only the human can decide: **what the number is, how it is measured, what must not get
worse, and what it may cost.** Do not optimize anything, and do not promise an idea will work. The human
approves all of it once; nobody can change it later.

## Contents

- 1. Is it a goal?
- 2. The measurement
- 3. Target, noise and what must not get worse
- 4. Limits
- 5. The brief and the draft
- 6. Create the issue after approval
- 7. Report

## Steps

Copy into the task list:

```
- [ ] 1. Check that it is a goal
- [ ] 2. The measurement: command and files, there or to be written
- [ ] 3. Target, samples, noise, and what must not get worse
- [ ] 4. Limits: cost, attempts without progress, changed lines
- [ ] 5. Write the brief; show the draft with --dry-run
- [ ] 6. Human approves; create the issue
- [ ] 7. Report the issue and the next steps
```

## 1. Is it a goal?

It is when a number says whether it worked and the way there is open. When the human knows the change they
want ("add an index on orders.created_at"), it is a feature. When it was fast and became slow, ask whether they
want the cause found (a bug) or the number (a goal).

## 2. The measurement

Look for what the repository has: benchmarks, load tests, a bundle report, scripts in its manifest. Then settle:

- **`--metric`**: what the number is, with its unit, on the path that users take ("start page, time until
  usable, ms"). Say what it leaves out.
- **`--measure`**: a command that runs in the root of a fresh checkout, after the usual setup, and prints
  **the number alone on its last line**. It exits with an error when it cannot measure. No network, no
  production, no data of real people. A small script around an existing tool is usual.
- **`--measure-file`**: every file that decides the number: the script, its configuration, the data it
  reads. A folder counts with all that is in it. No agent may change them, so do not name product code.

Is it there already? Run it a few times with the human's agreement, and show the numbers and how far they lie
apart. Is it not there? Add `--to-write` and name the new files: writing them is then the first phase. The
runner tries the measurement and posts it with the first number, and **the human approves it** before any
attempt. Files of the repository are committed work: if a script exists only in this checkout, it has to be merged
first, or be written by the factory.

## 3. Target, noise and what must not get worse

- **`--better lower|higher`** and **`--target`**: a number, or a factor such as `10x` of the first
  measurement. When the human has no number, ask what would make a difference to users.
- **`--samples`** (5; the median counts) and **`--noise`** (5%): a gain up to that is none. When the samples lie
  further apart, that distance counts instead. Choose more samples for a noisy number; each attempt is measured
  about twice, so multiply the time and tell the human.
- **`--must-pass`**, once for each: commands that must exit 0 for every attempt that stays, such as the
  end-to-end tests or a script that checks the memory or the bundle size. Types, lint and the tests run anyway. Ask:
  "what would make you say no to a faster version?" What no command can check goes in the brief: the verifier reads it.

**What these commands run is locked too.** The command finds the files of the repository that `--measure` and
`--must-pass` name, also behind a script of `package.json`, and locks them. It cannot see what those files call:
name that with `--check-file <path>` (a module, a `Makefile`, a config), and act on every warning that it prints. When
a command names the product itself, such as `node src/cli.js --check`, add `--unlock <path>`, or no attempt may
change it. Tell the human which files are locked, and which you unlocked and why.

## 4. Limits

- **`--max-cost`** in US dollars, always the human's own figure: once the goal has cost that much, no attempt
  starts. The attempt under way, reviewers, the tester and the verifier come on top. `MAX_COST_PER_RUN` holds too:
  when it is lower, the command warns, and the run stops there and goes on when the human puts the label back.
- **`--max-stalled`** (5): attempts one after the other without progress.
- **`--max-lines`**: changed lines of code of the whole pull request, instead of `MAX_CHANGED_LINES`.

## 5. The brief and the draft

Write the brief to `<docs.goals>/<YYYY-MM-DD>-<slug>.md` (out of git): why the number matters and to whom,
what users must not notice, what may change and what may not (dependencies, architecture, results that are a little
older), and what is known or was tried before. No personal data, tokens or production payloads. Compare it with the
`principles` that are `in_checkout`: when a sentence there says otherwise, quote it and ask.

Run the command below with `--dry-run`, and show the human in one message, in plain words: the number and how it is
measured, the target, what must not get worse, the limits, and what the issue will say.

An existing test that must change needs `--test-change "<path>: <reason>"`, as for a feature: rare here, since
behavior stays as it is. No new test is asked of a goal.

## 6. Create the issue after approval

Wait for the human's approval. Then:

```bash
factory-goal --brief <docs.goals>/<file>.md --title "<title>" \
  --metric "<what, unit>" --measure "<command>" --measure-file <path> [--measure-file <path> ...] [--to-write] \
  --better lower --target 10x [--samples 5] [--noise 5%] [--must-pass "<command>" ...] [--check-file <path> ...] [--unlock <path> ...] \
  --max-cost <USD> [--max-stalled 5] [--max-lines N] --overview "$(cat <<'OVERVIEW'
<overview>
OVERVIEW
)" [--gate full] [--hold]
```

The title is short; the pull request gets a `perf:` prefix. The heredoc is single-quoted so backticks and `$` reach
the issue unchanged. The other values are in double quotes, where the shell would run what is in backticks: write them
without backticks and double quotes.

## 7. Report

The issue URL and what happens next:

1. With `--to-write`: `/factory:run` writes the measurement and posts it. The human reads it, comments to steer the
   attempts, and approves by putting `factory:ready-to-implement` back. No setting skips this.
2. `/factory:run` (or the loop) then makes the attempts and opens a draft PR with a table of each one and its effect,
   or hands the issue back with that table when nothing helped.
