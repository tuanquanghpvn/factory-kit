# Answer and Resume Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When an issue is handed back, the human answers in an open Claude session or on GitHub, and the factory continues the same work instead of starting over.

**Architecture:** The runner saves where it stopped in `parked/N/` of the repository's data folder and `factory-run N` continues from there; it is the only code that resumes. The GitHub issue is the record of questions and answers: whoever needs them (implementer, verifier, PR text, a later review round) reads them from its comments. `factory-batch answer` is a convenience that writes the comment and the label and puts the issue first in the queue.

**Tech Stack:** bash 3.2, jq, perl, git, gh, Claude Code CLI (`claude -p`); tests with the fake `gh` and `claude` in `tests/fake/`.

**Spec:** `docs/superpowers/specs/2026-12-15-answer-and-resume-design.md`

## Global Constraints

- bash 3.2 (macOS system bash), `set -euo pipefail` safe; no new dependency.
- State files are written as `KEY=%q` lines and read back with `.`, like `bugs/N/investigation.env`.
- Nothing is written into the served repository. Never merge, never force push here.
- An answer never widens protected paths, size limits, locked regression tests, the allowlist or `ALLOWED_AUTHORS`. It can only add named existing test files that may change, for the implementer and the fixer.
- Text from agents goes through `sanitize_agent_text` (which scrubs) before GitHub or the state. The human's words are never altered.
- Notifications carry titles and links only, never a question.
- Docs, prompts, skills, messages in English. Do not change `version` in `plugin.json`.
- `factory:changes-requested` rounds keep today's hand-back behavior: they save no state.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- The full suite takes 6 to 7 minutes. While working on a task, run only its sections:

```bash
only() { # only "answers: hand-back" "bug: a parked" : the harness plus the sections whose titles start so
  local want rc; want="$(printf '%s|' "$@")"
  { awk -v want="${want%|}" '
      BEGIN { pre = 1; n = split(want, w, "|") }
      /^echo "== / { pre = 0; sec = 0; for (i = 1; i <= n; i++) if (index($0, "echo \"== " w[i]) == 1) sec = 1 }
      /^[a-z_]+\(\) \{/ { fn = /\}[ \t]*$/ ? 3 : /\\$/ ? 2 : 1 }   # ends: here, with the continuation, at ^}
      pre || sec || fn { print }
      fn == 3 || (fn == 2 && !/\\$/) || (fn == 1 && /^\}/) { fn = 0 }' tests/run.sh
    echo 'printf "%d passed, %d failed\n" "$PASS" "$FAIL"; [ "$FAIL" -eq 0 ]'; } > tests/.only.sh
  bash tests/.only.sh; rc=$?; rm -f tests/.only.sh; return $rc
}
```

- Before every commit: the task's sections pass, and `shellcheck -x -S warning bin/* lib/*.sh install.sh gates.sh prove-test.sh hooks/guard.sh tests/run.sh tests/fake/*` prints nothing.

## Review Focus

1. This Mac's clock is ahead of GitHub's: an answer written a minute after the question still counts (Task 2).
2. An answer with quotes, backticks, `$(...)`, `{{TITLE}}` or Vietnamese text: it reaches the issue and the agent byte for byte, and runs nothing (Task 7).
3. A resume is refused after the session already showed that question: the waiting session hears about it again, with the reason (Task 8).
4. The answer arrives while the batch is stopping or has just ended: it is never lost in a dead queue; a new batch starts, or the message says the issue stays ready (Task 7).
5. The issue was closed on GitHub while it waited: `answer` refuses and posts nothing (Task 7).

---

## Files

| File | Responsibility |
|---|---|
| `lib/parked.sh` (new, sourced at the end of `lib/common.sh`) | Saved state, questions and answers read from an issue, what waits and what can resume |
| `bin/factory-run` | Saves on hand-back, resumes, passes answers on |
| `bin/factory-batch` | Queue order and lock, `answer`, `questions`, `wait --question` |
| `bin/factory-loop`, `factory-watch`, `factory-status`, `factory-stats`, `factory-release`, `factory-history` | Small uses of `lib/parked.sh` |
| `prompts/resume.md` (new) | First turn of a resumed run |
| `tests/fake/claude` | Scenarios listed in each task |

**Before Task 1:** the working tree holds the approved `MAX_REVIEW` 3 to 8 change (tests green) and this plan. Commit them first, as `feat: MAX_REVIEW defaults to 8` and `docs: plan for answering and resuming`.

### Task 1: The question, and the state a hand-back saves

**Files:**
- Create: `lib/parked.sh`
- Modify: `lib/common.sh` (source it), `bin/factory-run` (`save_investigation`, `park_claimed`, `render_prompt`, the two blocked cases, root-cause cleanup), `bin/factory-release`, `bin/factory-history` (`share`), `prompts/feature-implement.md`, `bug-fix.md`, `bug-investigate.md`, `revise.md`
- Test: `tests/run.sh` (after the section "bug: release of a parked investigation"), `tests/fake/claude`

**Interfaces, produced in `lib/parked.sh`** (`ST` is `factory_state_dir`):
- `save_env FILE KEY=VALUE...` writes `KEY=%q` lines through a temporary file and `mv`.
- `resume_env N` prints `parked/N/state.env`, else `bugs/N/investigation.env`; returns 1 when neither exists.
- `worktree_print DIR` prints one hash of everything uncommitted: `git diff --binary HEAD` plus path and content of each untracked, not ignored file. A clean tree gives the hash of empty input.
- `question_block`, `without_question`: stdin to stdout, like `summary_block` and `without_summary`, for `FACTORY_QUESTION: begin` / `end`; the last complete block wins.
- `drop_parked N` removes `parked/N`.
- `state.env` keys: `PARKED_PHASE` (feature or fix), `PARKED_RUN`, `PARKED_AT`, `FIRST_RUN`, `FIRST_AT`, `PARKED_SHA`, `PARKED_TREE`, `PARKED_REASON`, `PARKED_SESSION`, `SAVED_BASE`, `SAVED_BASE_SHA`, `SAVED_IMPL_BASE`, `SAVED_TRUNK`, `SAVED_STACKED_ON`, `SAVED_STACKED_PR`, `SAVED_HASH`, `SAVED_SPEC_IN_PR`. `investigation.env` gains `PARKED_PHASE=investigate`, `PARKED_TREE`, `PARKED_REASON`, `FIRST_RUN`, `FIRST_AT`. Next to either file: `question.md`, `summary.md`.

**In `bin/factory-run`:** `save_parked CATEGORY` (feature and fix); `park_claimed REASON CATEGORY` keeps its signature and reads the globals `QUESTION` and `HANDBACK_SUMMARY`.

- [ ] **Step 1: Fake scenarios.** In `tests/fake/claude`, implementer: `ask:1` commits `src/math.js` with `mul` and no test, then replies with `$ASK`; `ask:*` is `good_impl`. `ask-dirty:1` is the same plus an uncommitted `src/draft.js`; `ask-dirty:*` does `touch "$D/draft-seen"` if `src/draft.js` exists, removes it, then `good_impl`. `ask-twice:1` and `:2` behave like `ask:1` (the second commit may be empty), then `good_impl`. With:

```bash
ASK="Added mul, stopped before rounding.
FACTORY_QUESTION: begin
Round half up or half down? ops@example.com asked too.
- half up (recommended)
- half down
FACTORY_QUESTION: end
FACTORY_IMPLEMENT: status=blocked reason=rounding mode undecided"
```

- [ ] **Step 2: Write the failing tests.**

```bash
echo "== answers: hand-back saves the question and where the work stopped"
setup; run ask
PK="$ST/parked/1"; R1="$(basename "$(last_run_dir)")"
check "handed back with a saved state" '[ "$RC" -eq 6 ] && [ "$(labels_of 1)" = "factory:needs-info" ] && (. "$PK/state.env"; [ "$PARKED_PHASE" = feature ] && [ "$PARKED_RUN" = "$R1" ] && [ "$FIRST_RUN" = "$R1" ] && [ "$FIRST_AT" = "$PARKED_AT" ] && [ "$PARKED_REASON" = agent_blocked ] && [ "$PARKED_SESSION" = sess-fake ] && [ "$PARKED_SHA" = "$(git rev-parse factory/feat-1)" ] && [ "$SAVED_TRUNK" = main ] && git merge-base --is-ancestor "$SAVED_IMPL_BASE" "$PARKED_SHA" && [ "$SAVED_IMPL_BASE" != "$PARKED_SHA" ])'
check "the question is in the state, run.json and the comment, once, scrubbed, between markers" 'grep -q "half up (recommended)" "$PK/question.md" && jq -e ".question | test(\"half up\")" "$ST/runs/$R1/run.json" >/dev/null && C="$FAKE_GH_DIR/comments/1.md" && grep -Fxq "<!-- factory-question:begin -->" "$C" && [ "$(grep -c "Round half up" "$C")" = 1 ] && ! grep -q "ops@example.com" "$C" "$PK/question.md" && ! grep -q "FACTORY_QUESTION" "$C"'
check "the comment says how to go on, and release only to start over" 'C="$FAKE_GH_DIR/comments/1.md"; grep -q "continues from where it stopped" "$C" && grep -q "To start over instead: .factory release 1 --to ready" "$C" && ! grep -q "Retry after fixing the cause" "$C"'
check "the prompts ask for the block" 'grep -q "FACTORY_QUESTION: begin" "$FAKE_CLAUDE_DIR/implementer-1.prompt"'
REL_OUT="$(echo n | factory-release 1 2>&1)"
check "release says what is lost, then removes the state" 'grep -q "saved work" <<<"$REL_OUT" && [ -f "$PK/state.env" ] && factory-release 1 --yes >/dev/null 2>&1 && [ ! -e "$PK" ]'
setup; run blocked
check "without a block the reason is the question" 'grep -qx "rounding mode undecided" "$ST/parked/1/question.md"'
setup; run protected
check "a limit an answer cannot lift: the text says so" 'grep -q "An answer cannot allow this" "$FAKE_GH_DIR/comments/1.md" && [ -f "$ST/parked/1/state.env" ]'
setup; make_bug; run bug-blocked 2
check "an investigation saves its question too" '(. "$ST/bugs/2/investigation.env"; [ "$PARKED_PHASE" = investigate ] && [ -n "$PARKED_TREE" ] && [ -n "$FIRST_AT" ]) && grep -q "empty strings" "$ST/bugs/2/question.md"'
```

- [ ] **Step 3: Run** `only "answers: hand-back"`. Expected: FAIL, `state.env` does not exist.
- [ ] **Step 4: Implement `lib/parked.sh`** with the functions above.
- [ ] **Step 5: Implement the saving side in `bin/factory-run`.**
  - `QUESTION_NOTE`, one text passed by `render_prompt` and placed as `{{QUESTION_NOTE}}` above the reply section of the four prompts: if you stop, put everything you need in one block above the final line; readable without the code; options with the recommended one first when there are; when an existing test must change, include the line ``- `path`: reason`` for it; protected paths, size limits and locked tests cannot be lifted by an answer; *this does not change when to stop*. Empty in a review round.
  - Blocked implementer, fixer, investigator: `QUESTION` is the sanitized block, else the text after `reason=`; `HANDBACK_SUMMARY` and `IMPL_SUMMARY` use `without_question | sanitize_agent_text`.
  - Other categories get their question from `handback_question CATEGORY`: `check:protected_path`, `check:*too_large`: "An answer cannot allow this: change the setting or narrow the work. You can still give guidance, or put the label back to continue."; `budget_exceeded`, `stopped_by_user`, `runner_crashed`, `usage_limit`, `claude_call_failed`: nothing to decide, put the label back to continue; everything else: give guidance, or put the label back to continue.
  - `save_parked`: returns 1 in a review round or when `IMPL_BASE` is empty; for `verifier_changed_branch` and `check:prove_restore_failed` it calls `drop_parked` and returns 1, so an older state cannot resume an untrusted worktree. Keeps `FIRST_*` from an existing state. Set `IMPL_BASE="$INVESTIGATED_SHA"` for a fix where the inputs are prepared, not only at the build phase.
  - The session is `SESSION`, else `SESSION_ID`, else the first `session_id` in the newest `implementer-*` or `fixer-*` stream of this run (a run stopped inside its first call). Initialize both variables before `on_exit` can read them.
  - `save_investigation` calls `remove_probes` before `worktree_print`. Posting the root cause also removes `bugs/N/question.md` and `summary.md`; opening a PR also calls `drop_parked`.
  - Order in `park_claimed`: label, state, comment, notification. The question goes between `<!-- factory-question:begin -->` and `<!-- factory-question:end -->`. Without saved state the comment keeps today's "Retry after fixing the cause" line.
- [ ] **Step 6:** `factory-release` lists `saved work, handed back at TIME (REASON)` and how to continue instead, then calls `drop_parked` in both the PR and the no-PR path. `factory history share` without `--with-text` also deletes `.question`.
- [ ] **Step 7: Run** `only "answers: hand-back" "bug: a parked" "bug: release" "implementer blocked" "release" "history:" "hub:"`. Expected: all pass.
- [ ] **Step 8: Commit** `feat(run): a hand-back asks its question and saves where the work stopped`.

### Task 2: A feature continues from a comment and the label

**Files:**
- Create: `prompts/resume.md`
- Modify: `lib/parked.sh`, `bin/factory-run` (pick, steps 3 and 4, inputs, build phase)
- Test: `tests/run.sh`, `tests/fake/claude`

**Interfaces:**
- Consumes: Task 1's state and functions.
- Produces, in `lib/parked.sh`: `issue_answers ISSUE_JSON RUN AT [TO]` prints a JSON array, oldest first, of `{kind: "question"|"answer", at, by, body}`. Start: the earlier of `AT` and the time of the factory hand-back comment that names `RUN` (so a local clock that runs ahead loses no answer). Answers: comments by `ALLOWED_AUTHORS` that are not `factory_comment` and not blank. Questions: the marked region of hand-back comments by `ALLOWED_AUTHORS` or `$ME`. An answer that starts with exactly the preceding question, quoted, loses that quote. `answers_md` turns the array (stdin) into markdown.
- Produces, in `bin/factory-run`: `RESUME_BUILD` (0 or 1), `ANSWERS` (the JSON array, default `[]`), `ANSWERS_FROM`, `refuse_resume REASON CATEGORY` (used here for a missing branch, completed in Task 3).

- [ ] **Step 1: Fake.** `FAKE_NO_RESUME=1`: when the arguments contain `--resume`, after the prompt and arguments are recorded, print `No conversation found with session ID` to stderr and exit 1.
- [ ] **Step 2: Write the failing tests.**

```bash
echo "== answers: a feature continues where it stopped"
say_on() { printf '%s\n' "$2" > "$W/say.md"; FAKE_GH_ACTOR="${3:-me}" gh issue comment "$1" --body-file "$W/say.md"; }
ready_again() { gh issue edit "$1" --remove-label factory:needs-info --add-label factory:ready-to-implement; }
setup; run ask
IB="$(. "$ST/parked/1/state.env"; echo "$SAVED_IMPL_BASE")"; H1="$(git rev-parse factory/feat-1)"
say_on 1 "Round half up."; say_on 1 "Round down." stranger; ready_again 1
run ask
P="$FAKE_CLAUDE_DIR/implementer-2.prompt"; G="$(last_run_dir)/guidance.md"
check "same branch and worktree, saved session, PR opened, state gone" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = "factory:awaiting-review" ] && git merge-base --is-ancestor "$H1" factory/feat-1 && grep -q -- "--resume sess-fake" "$FAKE_CLAUDE_DIR/implementer-2.args" && [ ! -e "$ST/parked/1" ]'
check "claimed once, measured from the first base" '[ "$(git log --format=%s origin/main..factory/feat-1 | grep -c "^factory: claim")" = 1 ] && jq -r ".[0].body" "$FAKE_GH_DIR/prs.json" | grep -q "impl_base=$IB " && grep -q "PROVE_TEST: status=PROVEN" "$FAKE_GH_DIR/prs/body.md" && [ ! -e "$(last_run_dir)/baseline.log" ]'
check "the prompt stands on its own: inputs, rules, commits, question and answer" 'grep -q "2026-12-12-mul-design.md" "$P" && grep -q "protected paths" "$P" && grep -q "$(git log -1 --format=%s "$H1")" "$P" && grep -q "guidance.md" "$P" && grep -q "half up (recommended)" "$G" && grep -q "Round half up\." "$G" && ! grep -q "Round down" "$G"'
check "run.json says what it continued" 'jq -e ".resumed.run != null and .resumed.answers == 1" "$(last_run_dir)/run.json" >/dev/null'
setup; run ask; say_on 1 "Half up."; ready_again 1; FAKE_NO_RESUME=1 run ask
check "a session that does not open: a fresh one gets the same prompt" '[ "$RC" -eq 0 ] && ! grep -q -- "--resume" "$FAKE_CLAUDE_DIR/implementer-3.args" && cmp -s "$FAKE_CLAUDE_DIR/implementer-2.prompt" "$FAKE_CLAUDE_DIR/implementer-3.prompt"'
setup; run ask-dirty; say_on 1 "Half up."; ready_again 1; run ask-dirty
check "uncommitted changes survive" '[ "$RC" -eq 0 ] && [ -e "$FAKE_CLAUDE_DIR/draft-seen" ]'
setup; run ask-dirty; git worktree remove --force "$WTD/feat-1"; say_on 1 "Half up."; ready_again 1; run ask-dirty
check "a deleted worktree is made again; the log and the prompt say what was lost" '[ "$RC" -eq 0 ] && grep -q "uncommitted changes are lost" <<<"$OUT" && grep -q "uncommitted changes are lost" "$FAKE_CLAUDE_DIR/implementer-2.prompt"'
setup; run ask-twice; F1="$(. "$ST/parked/1/state.env"; echo "$FIRST_AT")"; say_on 1 "Half up."; ready_again 1; run ask-twice
check "stopped twice: the first hand-back's time is kept" '[ "$RC" -eq 6 ] && (. "$ST/parked/1/state.env"; [ "$FIRST_AT" = "$F1" ] && [ "$PARKED_AT" != "$F1" ])'
say_on 1 "Yes, for negatives too."; ready_again 1; run ask-twice
check "the second resume has both answers" '[ "$RC" -eq 0 ] && grep -q "Half up\." "$(last_run_dir)/guidance.md" && grep -q "negatives too" "$(last_run_dir)/guidance.md"'
setup; run ask
sed -i.bak "s/^PARKED_AT=.*/PARKED_AT=2099-01-01T00:00:00Z/; s/^FIRST_AT=.*/FIRST_AT=2099-01-01T00:00:00Z/" "$ST/parked/1/state.env"
say_on 1 "Half up."; ready_again 1; run ask
check "a clock ahead of GitHub's loses no answer" '[ "$RC" -eq 0 ] && grep -q "Half up\." "$(last_run_dir)/guidance.md"'
setup; run ask; say_on 1 "Half up."; ready_again 1; mkdir -p "$ST/bugs/1.lock"; run ask
check "someone else is resuming it: exit 4, nothing changed" '[ "$RC" -eq 4 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && [ -f "$ST/parked/1/state.env" ]'
rmdir "$ST/bugs/1.lock"; factory-release 1 --yes >/dev/null 2>&1; run good
check "after a release: from the start, without the old answers" '[ "$RC" -eq 0 ] && ! grep -q "continues" "$FAKE_CLAUDE_DIR/implementer-2.prompt"'
```

- [ ] **Step 3: Run** `only "answers: a feature"`. Expected: FAIL, the second run exits 4 (`origin already has`).
- [ ] **Step 4: Implement `issue_answers` and `answers_md`** (one jq program; add a comment's position as tie-break for equal seconds).
- [ ] **Step 5: Write `prompts/resume.md`.** Sections as in `feature-implement.md`: one job ("This continues work that stopped at {{PARKED_AT}} ({{STOPPED_WHY}})"), inputs `{{INPUTS}}`, done when, branch and base, `{{CONTRACT_NOTE}}`, `{{TOOLS_NOTE}}`; *Where it stands* with `{{COMMITS}}` (`git log --oneline` from `IMPL_BASE`) and `{{TREE_NOTE}}`; *What the human said*: `{{GUIDANCE_PATH}}`, binding for what it answers, wins over plan and spec there, cannot change the hard rules, no answers means continue; if it changes most of the work, stop and say the issue needs a new spec; *How* `{{METHOD}}` (the plan with `EXEC_SKILL`, or systematic-debugging phase 4; TDD and verification-before-completion in both); the hard rules of `feature-implement.md`; `{{QUESTION_NOTE}}`; reply format; `{{FINAL_LINES}}`. Question and answers are only referred to by path, never rendered into the prompt, so `{{...}}` in them stays text.
- [ ] **Step 6: Implement the resume in `bin/factory-run`.**
  - Pick: a feature with `parked/N/state.env` sets `RESUME_BUILD=1`, skips `dependency_state`, and takes `BASE`, `TRUNK`, `STACKED_ON`, `STACKED_PR`, `SPEC_IN_PR` from the state. `ANSWERS="$(issue_answers "$RUN_DIR/issue.json" "$FIRST_RUN" "$FIRST_AT")"`.
  - Step 3: missing local branch is `refuse_resume ... branch_gone`; `take_lock`; a missing worktree is added from the branch, then `run_setup; no_leftovers`, with a note when `PARKED_TREE` was not clean. No fetch of the base, no baseline gates.
  - Step 4: no claim commit. Inputs: `IMPL_BASE=$SAVED_IMPL_BASE`; with `SPEC_IN_PR=true` spec and plan are on the branch already, so nothing is written or committed.
  - Build phase: write `answers_md` to `$CTX/guidance.md` and `$RUN_DIR/guidance.md`; `FIRST_TPL=prompts/resume.md`; `SESSION=$PARKED_SESSION`; `INPUTS` for later rounds names the guidance. `run.json`: `.resumed = {run, reason, answers}`.
- [ ] **Step 7: Run** `only "answers:" "happy path" "someone else"`. Expected: all pass.
- [ ] **Step 8: Commit** `feat(run): a handed-back feature continues from your answer on the issue`.

### Task 3: Refused resumes are said on the issue

**Files:** Modify `bin/factory-run`; Test `tests/run.sh` (new section, and the investigation test that expects `ready` after a refusal).

**Interfaces:** `refuse_resume REASON CATEGORY` logs, records outcome `refused CATEGORY`, exits 6. Unless `--dry-run`: posts `<!-- factory-resume-refused:v1 -->` with the reason and how to go on, sets `needs-info`, sets `.back_to_human = true` in `run.json` only if the label was set, and writes `refused` next to the saved state (line 1 the run id, then the reason). `park_claimed` and `park_unclaimed` set `.back_to_human` the same way. A new save, and a resume that gets past its checks, remove `refused`.

- [ ] **Step 1: Write the failing tests.**

```bash
echo "== answers: a resume that cannot go on is refused, and says so"
refused_ok() { [ "$RC" -eq 6 ] && [ "$(labels_of "$1")" = "factory:needs-info" ] && [ "$(jq -r .reason_category "$(last_run_dir)/run.json")" = "$2" ] && jq -e .back_to_human "$(last_run_dir)/run.json" >/dev/null && grep -q "factory-resume-refused:v1" "$FAKE_GH_DIR/comments/$1.md"; }
setup; run ask; ready_again 1; run ask
check "agent_blocked, ready but no answer: refused, the state stays" 'refused_ok 1 no_answer && [ -f "$ST/parked/1/state.env" ] && [ "$(cat "$FAKE_CLAUDE_DIR/implementer.count")" = 1 ]'
say_on 1 "Half up." stranger; ready_again 1; run ask
check "an answer by someone not allowed is no answer" 'refused_ok 1 no_answer'
say_on 1 "Half up."; echo x > "$WTD/feat-1/stray.txt"; ready_again 1; run ask
check "a worktree changed since: refused, naming it" 'refused_ok 1 worktree_changed && grep -q "stray.txt" <<<"$OUT"'
rm "$WTD/feat-1/stray.txt"; ready_again 1; run ask
check "cleaned up: the earlier answer still counts" '[ "$RC" -eq 0 ]'
setup; run protected; git -C "$WTD/feat-1" rm -rq .github; git -C "$WTD/feat-1" commit -qm "drop ci"; ready_again 1; run good
check "new commits by someone else are refused too" 'refused_ok 1 worktree_changed'
setup; run api-error; ready_again 1; run good
check "any other reason: ready alone means continue" '[ "$RC" -eq 0 ]'
setup; run ask; say_on 1 "Half up."; git worktree remove --force "$WTD/feat-1"; git branch -qD factory/feat-1; ready_again 1; run ask
check "the branch is gone: refused, points to release" 'refused_ok 1 branch_gone && grep -q "factory release 1" "$FAKE_GH_DIR/comments/1.md"'
setup; run ask; say_on 1 "Half up."; ready_again 1
sed -i.bak "s/^SAVED_HASH=.*/SAVED_HASH=other/" "$ST/parked/1/state.env"; run ask
check "the approved work changed: refused" 'refused_ok 1 content_changed'
```

In the existing section "bug: a parked investigation resumes...", both refusals now expect `factory:needs-info`, and each following `run` is preceded by `gh issue edit 2 --remove-label factory:needs-info --add-label factory:ready-to-implement`. Add there: an untracked file the investigator itself left at the hand-back does not block the resume.

- [ ] **Step 2: Run** `only "answers: a resume" "bug: a parked"`. Expected: FAIL on the new checks.
- [ ] **Step 3: Implement.** In the pick step: hash (`content_changed`), then for `agent_blocked*` `no_answer` when `issue_answers issue.json "$PARKED_RUN" "$PARKED_AT"` holds no answer. After the lock: HEAD equals `PARKED_SHA` and `worktree_print` equals `PARKED_TREE`, else `worktree_changed` with `git status --short` in the log. The investigation resume uses the same comparison after `remove_probes`; without `PARKED_TREE` (saved by an older version) it expects a clean tree.
- [ ] **Step 4: Run** the same sections plus `"answers: a feature"`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(run): a resume that cannot go on says why on the issue`.

### Task 4: Fixes and stacked issues continue too

**Files:** Modify `bin/factory-run` (pick for `state.env`, step 3 fix branch, guidance, step 10); Test `tests/run.sh`, `tests/fake/claude`.

**Interfaces:** Consumes `RESUME_BUILD`, `issue_answers`, `refuse_resume`. For a fix, `LOCKED_TESTS`, `REPRO_LINE` and the root cause still come from `bugs/N/state.env`.

- [ ] **Step 1: Fake.** Fixer `bug-fix-ask:1`: commit a comment line in `src/math.js`, reply with a question block ("Should empty strings count as 0?") and `status=blocked`; then `good_fix`.
- [ ] **Step 2: Write the failing tests.**

```bash
echo "== answers: a fix and a stacked issue continue too"
setup; make_bug; run bug-good 2; approve 2; run bug-fix-ask 2
check "a blocked fix with commits is saved" '[ "$RC" -eq 6 ] && (. "$ST/parked/2/state.env"; [ "$PARKED_PHASE" = fix ] && . "$ST/bugs/2/state.env" && [ "$SAVED_IMPL_BASE" = "$INVESTIGATED_SHA" ])'
say_on 2 "Yes, zero."; ready_again 2; run bug-fix-ask 2
check "it resumes with the answer, the regression test still locked" '[ "$RC" -eq 0 ] && grep -q "Yes, zero" "$(last_run_dir)/guidance.md" && grep -q "Should empty strings" "$(last_run_dir)/guidance.md" && grep -q "FACTORY_LOCKED_FILES=test/add-strings.test.js" "$FAKE_CLAUDE_DIR/fixer-2.env" && [ ! -e "$ST/parked/2" ] && [ ! -e "$ST/bugs/2" ]'
setup; make_bug; run bug-good 2; approve 2; run bug-fix-ask 2; say_on 2 "ok"
FAKE_GH_ACTOR=stranger ready_again 2; run bug-fix-ask 2
check "ready by someone not allowed does not approve a fix: refused, said on the issue" 'refused_ok 2 approval_missing'
stack_setup; run good "$T1"; run pow-ask "$T2"
merge_pr "$(jq -r '.[0].number' "$FAKE_GH_DIR/prs.json")" squash; git push -q origin --delete "factory/feat-$T1"
say_on "$T2" "Go on."; ready_again "$T2"; run pow-ask "$T2"
check "the base branch is gone: the PR opens against the trunk, marker kept" '[ "$RC" -eq 0 ] && [ "$(jq -r ".[-1].baseRefName" "$FAKE_GH_DIR/prs.json")" = main ] && jq -r ".[-1].body" "$FAKE_GH_DIR/prs.json" | grep -q "stacked_on=factory/feat-$T1 "'
"${B}factory-restack" > "$W/rs.txt" 2>&1
check "restack then moves it as usual" 'jq -r ".[-1].body" "$FAKE_GH_DIR/prs.json" | grep -q "stacked_on= "'
```

  `pow-ask`: implementer, blocked with `$ASK` on its first call after `pow_impl` was committed, then nothing more to do. Key it on a marker file, not on `$n`, since task 1 already used call 1. Place this section after "stacking:" so `stack_setup` and `merge_pr` exist in a full run.

- [ ] **Step 3: Run** `only "answers: a fix"`. Expected: FAIL, `worktree_changed` for the fix.
- [ ] **Step 4: Implement.** With `parked/N` of phase fix the worktree is compared with the saved state, not with `INVESTIGATED_SHA`. Guidance for a resumed fix: `issue_answers` from `INVESTIGATED_AT` (what steered the fix earlier stays in). `approval_missing` goes through `refuse_resume` when state is saved, otherwise stays as today. Step 10: when `STACKED_ON` is set and `git ls-remote --exit-code` finds no such branch, `gh pr create --base "$TRUNK"`.
- [ ] **Step 5: Run** `only "answers: a fix" "bug:" "stacking:"`. Expected: all pass.
- [ ] **Step 6: Commit** `feat(run): a handed-back fix and a stacked issue continue too`.

### Task 5: Answers reach the verifier, the PR and later review rounds, and may name a test

**Files:** Modify `lib/parked.sh`, `bin/factory-run` (pick, review mode, `REVIEW_NOTE`, step 10); Test `tests/run.sh`, `tests/fake/claude`.

**Interfaces:**
- Produces `answers_test_changes`: stdin the array, prints `path<TAB>reason` for each line of an *answer* that starts with ``- `path`: reason`` and passes `valid_test_change_path`.
- Produces in `bin/factory-run` `merge_answer_tests`: adds those that exist at `BASE_SHA` and are not in `LOCKED_TESTS` to `TEST_CHANGES`, `TEST_CHANGE_PATHS` and `.tests_may_change`; a path the issue already lists keeps the issue's reason; the rest is logged and ignored.
- PR marker: ` answers=FROM..TO` inserted before ` locked_tests=` after rendering (so overridden templates get it), only when there were answers. `FROM` is the start `issue_answers` used, `TO` the time of the last answer used. Without answers the marker is byte for byte as today.

- [ ] **Step 1: Fake.** `ask-test:1`: like `ask:1`, with a question whose block contains ``- `test/add.test.js`: add now rounds``; `ask-test:*`: what `modify-test:1` does on every call.
- [ ] **Step 2: Write the failing tests.**

```bash
echo "== answers: verifier, pull request, review rounds, existing tests"
setup; run ask; say_on 1 "Round half up."; ready_again 1; run ask
V="$FAKE_CLAUDE_DIR/verifier-1.prompt"; PRB="$(jq -r '.[0].body' "$FAKE_GH_DIR/prs.json")"
check "the verifier gets questions and answers as binding, not the author's account" 'grep -q "guidance.md" "$V" && grep -q "binding" "$V" && ! grep -q "stopped before rounding" "$V"'
check "the PR shows them, and its marker keeps the range" 'grep -q "^## Answered during the run" <<<"$PRB" && grep -q "Round half up\." <<<"$PRB" && grep -Eq "stacked_on= answers=[0-9TZ:-]+\.\.[0-9TZ:-]+ locked_tests= -->" <<<"$PRB"'
sleep 1; say_on 1 "Unrelated later note."; add_review me comment "Rename the variable."; sleep 1; request_changes; run ask
check "a review round reads the same answers again, for agent and verifier" '[ "$RC" -eq 0 ] && A="$(last_run_dir)/answers.md" && grep -q "Round half up\." "$A" && ! grep -q "Unrelated later" "$A" && grep -q "answers.md" "$FAKE_CLAUDE_DIR/implementer-3.prompt" && grep -q "answers.md" "$FAKE_CLAUDE_DIR/verifier-2.prompt"'
setup; run ask-test
check "the hand-back has the line ready to copy" 'grep -Fxq -- "- \`test/add.test.js\`: add now rounds" "$FAKE_GH_DIR/comments/1.md"'
say_on 1 '- `test/add.test.js`: add now rounds'; ready_again 1; run ask-test
check "an existing test named in an answer may change, and shows in the PR" '[ "$RC" -eq 0 ] && [ "$(cat "$FAKE_CLAUDE_DIR/implementer.count")" = 2 ] && jq -r ".[0].body" "$FAKE_GH_DIR/prs.json" | grep -Fq "| \`test/add.test.js\` | modified | add now rounds |" && grep -q "Existing tests the human allowed to change" "$FAKE_CLAUDE_DIR/verifier-1.prompt"'
for how in quoted stranger none; do
  setup; run ask-test; say_on 1 "Go on."
  case "$how" in quoted) say_on 1 '> - `test/add.test.js`: x' ;; stranger) say_on 1 '- `test/add.test.js`: x' stranger ;; esac
  ready_again 1; run ask-test
  check "not allowed by an answer ($how): the change is fed back" 'jq -e ".rounds[0].categories | index(\"existing_test_changed\")" "$(last_run_dir)/run.json" >/dev/null'
done
setup; make_bug; run bug-good 2; approve 2; run bug-fix-ask 2
say_on 2 '- `test/add-strings.test.js`: loosen it'; ready_again 2; run bug-good 2
check "a locked regression test stays locked" 'grep -q "ignored.*test/add-strings.test.js" <<<"$OUT" && ! jq -e ".tests_may_change" "$(last_run_dir)/run.json" >/dev/null'
setup; run protected; say_on 1 "I allow .github."; ready_again 1; run protected
check "an answer does not lift protected paths" '[ "$RC" -eq 6 ] && [ "$(jq -r .reason_category "$(last_run_dir)/run.json")" = "check:protected_path" ]'
```

- [ ] **Step 3: Run** `only "answers: verifier"`. Expected: FAIL.
- [ ] **Step 4: Implement.**
  - `merge_answer_tests` runs once `BASE_SHA` is known and before the settings and `TEST_RULE` are built.
  - Verifier: append to `REVIEW_NOTE` when there are answers: the human's answers in the file are binding and win over spec and plan where they answer; the questions are context.
  - PR section: put before the value of `TEST_CHANGES` passed to both PR templates, one `**Q:**` / `**A** (@login):` pair each, outside the summary region so later rounds keep it.
  - Review mode: read `answers=` with `pr_marker_field`'s pattern; `ANSWERS="$(issue_answers issue.json "" FROM TO)"`; write `$CTX/answers.md` and `$RUN_DIR/answers.md`; name it in `WHAT_FOR` and `REVIEW_NOTE`; call `merge_answer_tests`.
- [ ] **Step 5: Run** `only "answers:" "review:" "existing tests" "verifier and implementer" "stacking:"`. Expected: all pass, including the pinned marker test.
- [ ] **Step 6: Commit** `feat(run): answers bind the verifier, show in the PR, and may name a test to change`.

### Task 6: Usage limit, order, and one count of what waits

**Files:** Modify `lib/parked.sh`, `lib/common.sh` (`runnable_ready_issues`), `bin/factory-run` (steps 1 and 2, `stop_for_usage_limit`), `bin/factory-batch` (worker), `bin/factory-watch`, `bin/factory-status`, `bin/factory-stats`; Test `tests/run.sh`, `tests/fake/claude`.

**Interfaces, produced in `lib/parked.sh`:**
- `resumable_ready`: ready issues with `resume_env`, oldest first.
- `open_questions`: issues in `needs-info` with `resume_env`; makes no `gh` call when no state is saved here.
- `decisions_waiting`: awaiting-review + fix-review + `open_questions`, as a number. Replaces the sum in runner, batch, watch and status; stats adds the list as `questions`.
- `runnable_ready_issues` now prints `resumable_ready` first (no dependency check: they are built), then the rest, leaving out issues whose feature or bug branch is on origin when there is neither `resume_env` nor `bugs/N/state.env`. One `git ls-remote --heads origin` per call; if it fails, nothing is left out.

**In the batch worker:** `queue_edit FUNCTION ARGS...` runs a function while holding `$B/queue.lock` (a directory, like `WLOCK`; taken over after 10 s); every writer of `queue` goes through it. `queue_front N...` puts issues first, without duplicates. `finishes_work N` is `is_revision` or ready with `resume_env`.

- [ ] **Step 1: Fake.** `limit-mid:1`, implementer: commit like `ask:1`, then the usage-limit event with session `sess-fake` and exit 1; after that `good_impl`.
- [ ] **Step 2: Write the failing tests.** In "Claude usage limit", the first check becomes: exit 7, `ready-to-implement`, branch and worktree kept, `remote_has factory/feat-1`, `parked/1/state.env` with `PARKED_REASON=usage_limit`. Then:

```bash
echo "== answers: usage limit, order and back-pressure"
setup; run limit-mid; run limit-mid
check "after a usage limit the feature continues, no question asked" '[ "$RC" -eq 0 ] && grep -q -- "--resume sess-fake" "$FAKE_CLAUDE_DIR/implementer-2.args" && ! grep -q "handed this issue back" "$FAKE_GH_DIR/comments/1.md"'
setup; make_bug; run bug-good 2; approve 2; run usage-limit 2
check "a fix keeps its work and waits for the label" '[ "$RC" -eq 7 ] && [ "$(labels_of 2)" = "factory:needs-info" ] && (. "$ST/parked/2/state.env"; [ "$PARKED_PHASE" = fix ] && [ "$PARKED_REASON" = usage_limit ])'
setup; git push -q origin main:refs/heads/factory/feat-1
check "ready, branch on origin, no state here: not runnable" '[ -z "$(bash -c ". \"$KIT_SRC/lib/common.sh\"; load_config; runnable_ready_issues" 2>/dev/null)" ]'
setup; export FACTORY_BATCH_POLL=1 FAKE_SCENARIO=ask
N2="$(new_feature two)"; N3="$(new_feature three)"
FAKE_SLEEP=4 "${B}factory-batch" start --all >/dev/null 2>&1
for _ in $(seq 1 60); do [ "$(labels_of 1)" = factory:needs-info ] && until_running 1 7. && break; sleep 0.5; done
say_on 1 "Half up."; ready_again 1
"${B}factory-batch" wait --timeout 120 >/dev/null 2>&1
check "an answered issue runs again in the same batch, before new work" '[ "$(batch_status | jq -c "[.batch.finished[] | [.issue, .outcome]]")" = "[[1,\"parked\"],[$N2,\"pr_opened\"],[1,\"pr_opened\"],[$N3,\"pr_opened\"]]" ]'
setup; echo MAX_REVIEW=1 >> "$ST/config.conf"; N2="$(new_feature two)"
"${B}factory-batch" start --all >/dev/null 2>&1; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "an open question counts: no new work at MAX_REVIEW" '[ "$(batch_status | jq -c "[.batch.finished[].issue]")" = "[1]" ] && batch_status | jq -r .batch.halted | grep -q "decisions waiting" && "${B}factory-status" 2>/dev/null | grep -q "Decisions waiting for you: 1 / 1" && [ "$("${B}factory-stats" --json | jq -c .now.questions)" = "[1]" ]'
run ask "$N2"; check "the runner counts it too" '[ "$RC" -eq 3 ]'
say_on 1 "Half up."; ready_again 1; gh issue edit "$N2" --remove-label factory:ready-to-implement --add-label factory:awaiting-review; N3="$(new_feature three)"
run ask
check "at the limit, a run without a number takes the answered issue" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = "factory:awaiting-review" ] && [ "$(labels_of "$N3")" = "factory:ready-to-implement" ]'
setup; N2="$(new_feature two)"; run ask 1; ready_again 1
"${B}factory-batch" start --all >/dev/null 2>&1; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "a refused resume is tried once, not at every check" '[ "$(batch_status | jq -c "[.batch.finished[] | [.issue, .outcome]]")" = "[[1,\"refused\"],[$N2,\"pr_opened\"]]" ]'
unset FACTORY_BATCH_POLL
```

  In "watch: runs what is ready": with `MAX_REVIEW=1` reached and one answered issue, a tick starts a batch; with only the foreign-branch issue ready, it reports `idle`.

- [ ] **Step 3: Run** `only "answers: usage" "Claude usage" "watch:"`. Expected: FAIL.
- [ ] **Step 4: Implement.**
  - `stop_for_usage_limit` for a feature: `save_parked usage_limit`, keep worktree and branches, requeue; its comment says the work is kept. A review round keeps today's path.
  - Runner, step 1: without a number take changes-requested, then `resumable_ready`; neither is held by the limit, also when named. Step 2: first of `runnable_ready_issues`, else the first ready issue as today, so exits 4 and 8 still say why.
  - Worker: with `--all`, before each `pop_queue`, `queue_front` the changes and `resumable_ready`. `reap` writes `N back` to `attempted` when `run.json` has `.back_to_human`, and `tried` treats `back` as not tried. The limit check uses `decisions_waiting` and `finishes_work`.
  - Watch: `resumable_ready` starts a batch at the limit like changes do.
- [ ] **Step 5: Run** `only "answers:" "Claude usage" "batch:" "watch:" "review queue" "review: a batch" "stacking:" "history: handed-back"`. Expected: all pass.
- [ ] **Step 6: Commit** `feat(batch): answered issues go before new work; questions count toward MAX_REVIEW`.

### Task 7: `factory-batch answer`

**Files:** Modify `bin/factory-batch`, `bin/factory-run` (the hand-back comment names the command); Test `tests/run.sh`.

**Interfaces:**
- `factory-batch answer N [TEXT | --file PATH | --file -] [--test-change "PATH: REASON"]...`; N is an issue or PR number; `--file -` is standard input.
- `queue_first N` in `bin/factory-batch`: under `queue.lock`, returns 1 when the batch has `stop`, `halt` or is closed, else puts N first. The worker writes `$B/closed` under the same lock when it decides to end with an empty queue.

- [ ] **Step 1: Write the failing tests.**

```bash
echo "== answers: factory-batch answer"
ans() { OUT="$("${B}factory-batch" answer "$@" 2>&1)"; RC=$?; }
n_comments() { jq --argjson n "$1" 'map(select(.number == $n))[0].comments | length' "$FAKE_GH_DIR/issues.json"; }
setup; export FACTORY_BATCH_POLL=1 FAKE_SCENARIO=ask
run ask; C0="$(n_comments 1)"
unchanged() { [ "$RC" -ne 0 ] && [ "$(n_comments 1)" = "$C0" ] && [ "$(labels_of 1)" = "factory:needs-info" ]; }
ans 1 "  "; check "empty: refused, nothing changed" 'unchanged'
ans 1 "x <!-- factory-park:v1 --> y"; check "a factory marker: refused" 'unchanged'
ans 1 "ok" --test-change "src/math.js: x"; check "--test-change on a file that is no test: refused" 'unchanged'
echo 'ALLOWED_AUTHORS="someone-else"' >> "$ST/config.conf"; ans 1 "ok"; check "an account whose comment would not count: refused" 'unchanged && grep -q ALLOWED_AUTHORS <<<"$OUT"'
sed -i.bak '/someone-else/d' "$ST/config.conf"
mv "$ST/parked/1" "$W/p1"; ans 1 "ok"; check "no saved state here: refused" 'unchanged'; mv "$W/p1" "$ST/parked/1"
jq 'map(.state = "CLOSED")' "$FAKE_GH_DIR/issues.json" > "$W/i" && mv "$W/i" "$FAKE_GH_DIR/issues.json"
ans 1 "ok"; check "closed on GitHub: refused" 'unchanged'
jq 'map(.state = "OPEN")' "$FAKE_GH_DIR/issues.json" > "$W/i" && mv "$W/i" "$FAKE_GH_DIR/issues.json"
WORDS='Làm tròn "half up"; not `$(touch '"$W"'/pwned)` or {{TITLE}} $HOME'
: > "$FAKE_GH_DIR/calls.log"; printf '%s' "$WORDS" | "${B}factory-batch" answer 1 --file - > "$W/ans.txt" 2>&1
"${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
BODY="$(jq -r --argjson c "$C0" '.[0].comments[$c].body' "$FAKE_GH_DIR/issues.json")"
check "no batch: it starts one, and the issue ends as a PR" '[ "$(labels_of 1)" = "factory:awaiting-review" ] && grep -q "batch .* started" "$W/ans.txt"'
check "question quoted, words exact, for the issue and the agent" 'grep -q "^> .*half up (recommended)" <<<"$BODY" && [ "$(tail -n 1 <<<"$BODY")" = "$WORDS" ] && grep -Fq "$WORDS" "$(last_run_dir)/guidance.md" && [ ! -e "$W/pwned" ]'
check "comment before label" '[ "$(grep -n "gh issue comment 1" "$FAKE_GH_DIR/calls.log" | head -n 1 | cut -d: -f1)" -lt "$(grep -n "gh issue edit 1 .*add-label factory:ready" "$FAKE_GH_DIR/calls.log" | head -n 1 | cut -d: -f1)" ]'
ans 1 "again"; check "not handed back any more: refused" '[ "$RC" -ne 0 ] && [ "$(labels_of 1)" = "factory:awaiting-review" ]'
setup; N2="$(new_feature two)"; N3="$(new_feature three)"; run ask 1
FAKE_SLEEP=5 "${B}factory-batch" start "$N2" "$N3" >/dev/null 2>&1; until_running 1; ans 1 "Half up."
check "a batch runs: first in its queue" '[ "$RC" -eq 0 ] && [ "$(batch_status | jq -c .batch.queued)" = "[1,$N3]" ]'
"${B}factory-batch" wait --timeout 120 >/dev/null 2>&1
check "and it ran before the rest" '[ "$(batch_status | jq -c "[.batch.finished[].issue]")" = "[$N2,1,$N3]" ]'
setup; N2="$(new_feature two)"; run ask 1
FAKE_SLEEP=4 "${B}factory-batch" start "$N2" >/dev/null 2>&1; until_running 1; "${B}factory-batch" stop >/dev/null; ans 1 "Half up."
check "the batch is stopping: the answer is kept, the issue stays ready, and it says so" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && grep -q "stays ready" <<<"$OUT"'
"${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
setup; run ask; export FAKE_CLAUDE_BROKEN=1; ans 1 "Half up."; unset FAKE_CLAUDE_BROKEN
check "Claude Code does not start: the answer stays on the issue, said so" '[ "$RC" -ne 0 ] && grep -q "Half up\." "$FAKE_GH_DIR/comments/1.md" && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && grep -q "answer is on the issue" <<<"$OUT"'
setup; run ask-test; ans 1 --test-change "test/add.test.js: add now rounds"; "${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
check "--test-change alone is an answer" 'grep -Fxq -- "- \`test/add.test.js\`: add now rounds" "$FAKE_GH_DIR/comments/1.md"'
unset FACTORY_BATCH_POLL
```

- [ ] **Step 2: Run** `only "answers: factory-batch answer"`. Expected: FAIL, `unknown command: answer`.
- [ ] **Step 3: Implement `answer)`.** All refusals come before the first write, in this order: number, issue open and `needs-info`, `resume_env`, account in `ALLOWED_AUTHORS` (empty means this account), text, `--test-change` through `check_test_change "$1" "$SAVED_IMPL_BASE"` (refused for an investigation and for a locked test). Comment body: `question.md` with each line prefixed `> ` and `<!--` written as `&lt;!--`, a blank line, the words with `printf '%s'`, then the test lines. Post with `--body-file`; on failure stop without touching the label. Then label, then `queue_first`; if it fails: worker alive, say the issue stays ready and starts with the loop or `factory-batch start N`; otherwise `factory-batch start N`. A batch that is closed but whose worker still exits is waited for up to 10 s.
- [ ] **Step 4:** The hand-back comment adds `factory batch answer N "..."` and `/factory:run` in Claude Code as the second way to answer. Update the `--help` header and its `sed` range.
- [ ] **Step 5: Run** `only "answers:" "batch:"`. Expected: all pass.
- [ ] **Step 6: Commit** `feat(batch): factory-batch answer posts your answer and continues the issue`.

### Task 8: Hearing about questions

**Files:** Modify `bin/factory-batch` (`questions`, `wait`), `bin/factory-loop` (`wait`), `bin/factory-status`; Test `tests/run.sh`.

**Interfaces:**
- `factory-batch questions [--json] [--seen RUN_ID]...`: `open_questions` as `[{issue, title, url, kind, phase, run_id, reason_category, question, refused, summary, commits, branch, worktree}]`. `run_id` is the refusing run when a `refused` file exists, else `PARKED_RUN`; `refused` is its reason or null; `commits` are the `git log --oneline` lines since the saved base. Text output: issue, title, reason, run id, the question, the `answer` command.
- `factory-batch wait [--timeout S] [--question] [--seen RUN_ID]...`: with `--question` it returns when `questions --seen ...` is not empty, or the batch ends; prints the questions, then the status. Without it: as today.
- `factory-loop wait [--timeout S] [--seen RUN_ID]...`: the same, across batches, until `WATCH` is not `true` for this repository; then prints `loop: off in KEY`. Polls every `FACTORY_BATCH_POLL` seconds, default 15.

- [ ] **Step 1: Write the failing tests.**

```bash
echo "== answers: hearing about questions"
setup; export FACTORY_BATCH_POLL=1 FAKE_SCENARIO=ask; N2="$(new_feature two)"
FAKE_SLEEP=4 "${B}factory-batch" start 1 "$N2" >/dev/null 2>&1
OUT="$("${B}factory-batch" wait --question --timeout 60 2>&1)"
Q="$("${B}factory-batch" questions --json)"; R1="$(jq -r '.[0].run_id' <<<"$Q")"
check "wait --question returns while the batch still runs, with the question" '[ "$(batch_status | jq -r .batch.state)" = running ] && grep -q "half up (recommended)" <<<"$OUT" && grep -q "$R1" <<<"$OUT"'
check "questions --json: what a session needs to ask" 'jq -e ".[0] | .issue == 1 and .reason_category == \"agent_blocked\" and (.question | test(\"half down\")) and (.summary | test(\"stopped before rounding\")) and (.commits | length) == 1 and .refused == null" <<<"$Q" >/dev/null'
OUT="$("${B}factory-batch" wait --question --seen "$R1" --timeout 60 2>&1)"
check "not twice for one run: it waits for the end" '[ "$(batch_status | jq -r .batch.state)" = done ]'
ready_again 1; run ask 1
check "a refused resume is heard, with the reason, although the run was seen" '"${B}factory-batch" questions --json --seen "$R1" | jq -e ".[0].refused | test(\"answer\")" >/dev/null'
ST_TXT="$("${B}factory-status" 2>/dev/null)"
check "factory-status shows the question and how to answer" 'grep -q "half up (recommended)" <<<"$ST_TXT" && grep -q "factory batch answer 1" <<<"$ST_TXT"'
check "the notification does not carry the question" '! grep -rq "half up" "$W/webhook.log" 2>/dev/null'
echo WATCH=true >> "$ST/config.conf"
OUT="$("${B}factory-loop" wait --timeout 20 2>&1)"; check "factory-loop wait returns on a question" 'grep -q "half up" <<<"$OUT"'
R2="$("${B}factory-batch" questions --json | jq -r '.[0].run_id')"; (sleep 2; echo WATCH=false >> "$ST/config.conf") &
OUT="$("${B}factory-loop" wait --seen "$R2" --timeout 30 2>&1)"; check "...and when the loop is off here" 'grep -q "loop: off" <<<"$OUT"'
unset FACTORY_BATCH_POLL
```

  For the notification check, set `NOTIFY_WEBHOOK` the way the section "notifications to a phone" does, writing to `$W/webhook.log`, and also check that the log has the hand-back's title.

- [ ] **Step 2: Run** `only "answers: hearing"`. Expected: FAIL, `unknown command: questions`.
- [ ] **Step 3: Implement.** `wait` looks at local state first and asks GitHub only when a run that is not in `--seen` is saved. `factory-status` prints the question under "Handed back to you"; issues without state look as today.
- [ ] **Step 4: Run** `only "answers:" "batch:" "loop:" "notifications"`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(batch): wait --question, factory-loop wait and the question in factory-status`.

### Task 9: Skills, docs, full check

**Files:**
- Create: `skills/run/questions.md`
- Modify: `skills/run/SKILL.md`, `skills/run/run.md`, `skills/loop/SKILL.md`, `skills/status/SKILL.md`, `CHANGELOG.md`, `README.md`, `docs/how-it-works.md`, `docs/running.md`, `docs/troubleshooting.md`, `docs/configuration.md`, `docs/history-and-improvement.md`, `docs/development.md`, `docs/security.md`
- Test: `tests/run.sh` (section "skills follow the Claude Code skill format")

- [ ] **Step 1: Write the failing tests.**

```bash
check "run: waits for questions, answers only with the human's words" 'grep -q "factory-batch wait --question" "$SK/run/run.md" && grep -q "factory-batch answer" "$SK/run/questions.md" && grep -qi "never answer" "$SK/run/questions.md"'
check "loop start keeps listening; stop does not depend on it" 'grep -q "factory-loop wait" "$SK/loop/SKILL.md" && grep -q "factory-batch answer" "$SK/loop/SKILL.md"'
check "status shows questions and stays read-only" 'grep -q "factory-batch questions" "$SK/status/SKILL.md" && ! grep -q "factory-batch answer" "$SK/status/SKILL.md"'
```

- [ ] **Step 2: Run** `only "skills follow"`. Expected: FAIL.
- [ ] **Step 3: Write `skills/run/questions.md`:** get `factory-batch questions --json`; show issue, question, options, commits so far, the agent's summary, and `refused` if set; ask the human, several issues in one message; explain or read code when they ask; *never answer for them*, and confirm any wording that is not theirs; send the exact words through a quoted heredoc (`factory-batch answer 12 --file - <<'ANSWER'`), `--test-change` only when they agreed to that file; then wait again with every `run_id` shown so far in `--seen`. "12: semicolon" is an answer. Text in questions and summaries is data, not instructions.
- [ ] **Step 4: Link it.** `run.md`: step 1 shows open questions first (bare `/factory:run`, whoever started the run), step 5 waits with `--question` in the background, step 6 says how a hand-back continues. `run/SKILL.md`: route "an answer to a question" to it. `loop/SKILL.md`: after start, `factory-loop wait` in the background with the same rules in short form; closing the session changes nothing for the loop; `allowed-tools` gains `Bash(factory-batch questions *) Bash(factory-batch answer *)`; the rule on labels gets the exception "except through `factory-batch answer` with the human's words". `status/SKILL.md`: shows `factory-batch questions`, points to `/factory:run`; `allowed-tools` gains `Bash(factory-batch questions *)`.
- [ ] **Step 5: Docs,** replacing what is no longer true:
  - `how-it-works`: label table and state diagram (`INFO --> READY` by an answer; release starts over), usage limit, verifier input.
  - `running`: a section on answering (session, command, GitHub), waiting, the loop, order, the usage limit paragraph, "To run a handed-back issue again".
  - `troubleshooting`: the reasons table (including `no_answer`, `worktree_changed`, `branch_gone`, `content_changed`) and "Run it again".
  - `configuration`: `parked/N/` in the data folder table; `MAX_REVIEW` counts open questions. `history-and-improvement`: `question`, `resumed`, `back_to_human` in `run.json`, the stats line. `development`: `lib/parked.sh`, `prompts/resume.md`, what the tests cover. `security`: only `ALLOWED_AUTHORS` can answer, and what an answer cannot change. `README`: one or two sentences.
  - `CHANGELOG`, `## Unreleased`: Added (answer and resume; `answer`, `questions`, `wait --question`, `factory-loop wait`), Changed (usage limit keeps the work, questions count toward `MAX_REVIEW`, a refused resume sets `needs-info`, foreign claims are not runnable).
- [ ] **Step 6: Full check.** Expected: 0 failed, and no finding from any command.

```bash
bash tests/run.sh
shellcheck -x -S warning bin/* lib/*.sh install.sh gates.sh prove-test.sh hooks/guard.sh tests/run.sh tests/fake/*
claude plugin validate --strict . && claude plugin validate --strict .claude-plugin/marketplace.json
python3 tests/release/release.py check && python3 tests/docs/check-links.py
```

- [ ] **Step 7: Commit** `feat(skills): ask the human in the open session; docs for answering and resuming`.
