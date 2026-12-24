#!/usr/bin/env bash
# weight: 320
# shellcheck disable=SC2034,SC2154,SC2016
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

# The number is in src/cost.txt. With src/noise the samples lie apart; src/broken makes something else worse.
goal_setup() { # [there|to_write] [more factory-goal options] -> GOAL_N
  local kind="${1:-there}"; shift || true
  setup; C="$FAKE_CLAUDE_DIR"
  mkdir -p bench/data scripts; echo 'test ! -e src/broken' > scripts/limit.sh; echo 100 > src/cost.txt; echo 1 > bench/data/size.txt
  cat > bench/run.js <<'EOF'
const fs = require('node:fs');
const cost = fs.readFileSync('src/cost.txt', 'utf8').trim();
const counter = 'bench-count.tmp';
const n = fs.existsSync(counter) ? Number(fs.readFileSync(counter, 'utf8')) : 0;
fs.writeFileSync(counter, String(n + 1));
if (cost === 'crash') { console.error('it crashed'); process.exit(3); }
console.log('measuring with size ' + fs.readFileSync('bench/data/size.txt', 'utf8').trim());
const drift = fs.existsSync('__W__/drift') ? 30 : 0;   // the machine itself became faster
console.log(drift ? Number(cost) - drift : fs.existsSync('src/noise') ? Number(cost) + (n % 2 ? 60 : 0) : cost);
EOF
  sed "s|__W__|$W|" bench/run.js > "$W/run.js"; mv "$W/run.js" bench/run.js
  if [ "$kind" = to_write ]; then git rm -rq --cached bench 2>/dev/null; mv bench "$W/bench"; set -- --to-write "$@"; fi
  git add -A; git commit -q -m "a cost"; git push -q origin main
  printf 'Users wait too long.\n\nWhat must not change: the result of add().\n' > "$W/brief.md"
  GOAL_N="$(factory-goal --brief "$W/brief.md" --title "Cost less" --metric "cost, ms" --measure "node bench/run.js" --measure-file bench/run.js --measure-file bench/data \
    --better lower --target 5x --samples 3 --must-pass "test ! -e src/broken" --max-cost 50 --max-stalled 3 "$@" 2> "$W/goal.err")"; GOAL_N="${GOAL_N##*/}"
}
# attempt K COST [MORE] : what the fake agent does in its K-th attempt.
attempt() { printf 'echo %s > src/cost.txt\n%s\ncommit "try %s"\n' "$2" "${3:-:}" "$1" > "$C/goal-do-$1"; }
until_so() { local i; for i in $(seq 1 120); do eval "$1" && return 0; sleep 0.5; done; return 1; }
rjq() { jq -r "$1" "$(last_run_dir)/run.json"; }
effects() { rjq '[.goal.attempts[] | "\(.result) \(.from)>\(.to)"] | join(", ")'; }
on_branch() { git show "factory/goal-$GOAL_N:$1"; }
said_on() { cat "$FAKE_GH_DIR/comments/$1.md"; }
calls() { cat "$C/$1.count" 2>/dev/null || echo 0; }

echo "== goal: attempts are measured, kept or taken back, until the target"
goal_setup there --max-stalled 4
check "queued as a goal, its number pinned" '[ "$(labels_of "$GOAL_N") $(kind_of "$GOAL_N")" = "factory:ready-to-implement factory:goal" ] && body_of "$GOAL_N" | grep -qx "kind: goal" && body_of "$GOAL_N" | grep -qx "measuring_file: bench/data"'
attempt 1 60
attempt 2 59.5
attempt 3 30 'echo x > src/broken'
attempt 4 5 'echo 9 > bench/data/size.txt'
echo 'git checkout -q HEAD~1 -- bench src; commit "undo it all"' > "$C/goal-repair-do-1"
attempt 5 15
edit_call() { jq -n -c --arg f "$WTD/goal-$GOAL_N/$1" '{tool_name: "Edit", tool_input: {file_path: $f}}'; }
{ edit_call src/cost.txt; edit_call bench/run.js; edit_call bench/data/new.txt; edit_call .factory-context/journal.md; } > "$C/guard-calls"
run good "$GOAL_N"
check "a draft pull request" '[ "$RC" -eq 0 ] && [ "$(labels_of "$GOAL_N")" = "factory:awaiting-review" ] && [ "$(rjq .outcome)" = pr_opened ]'
check "each attempt as the runner measured it" '[ "$(effects)" = "kept 100>60, dropped 60>59.5, dropped 60>null, dropped 60>null, kept 60>15" ]'
check "why each was dropped" '[ "$(rjq "[.goal.attempts[] | .why] | join(\"|\")")" = "|not better beyond the noise (3)|something got worse: '"'"'test ! -e src/broken'"'"' exited 1|it changed nothing in the end|" ]'
check "one commit for each that was kept, with its numbers" '[ "$(git log --format=%s "origin/main..factory/goal-$GOAL_N" | grep -v "^factory: claim" | paste -sd"|" -)" = "perf: idea 5|perf: idea 1" ] && git log -1 --format=%b "factory/goal-$GOAL_N" | grep -q "60 → 15, 75% better"'
check "the guard: the product may change; what measures, its folder and the journal may not" '[ "$(paste -sd"|" "$C/implementer-1.guard")" = "Edit 0|Edit 2|Edit 2|Edit 2" ]'
check "nothing of a dropped one is left" '[ "$(on_branch src/cost.txt)" = 15 ] && ! on_branch src/broken 2>/dev/null && [ "$(on_branch bench/data/size.txt)" = 1 ]'
check "a dropped change stays in the run" 'grep -q "src/broken" "$(last_run_dir)/attempt-3.patch"'
check "the next attempt reads what was dropped, and why" 'grep -q "not better beyond the noise" "$C/goal-3.journal" && grep -q "something got worse" "$C/goal-4.journal"'
check "each attempt is a new session" '! grep -q -- "--resume" "$C/implementer-2.args"'
check "the agent sees the number that stands" 'grep -q "The number now: \*\*60\*\*. The target: \*\*20\*\*" "$C/goal-2.prompt"'
check "what measures is locked for the agent" 'grep -q "bench/run.js" "$C/implementer-1.env" && ! grep -q "{{" "$C/goal-1.prompt"'
check "the pull request: reached, with every attempt" 'pr_body | grep -qx "## The goal: reached" && pr_body | grep -q "100 → 15, 85% better" && [ "$(pr_body | grep -c "^| [1-5] |")" = 5 ] && [ "$(pr_body | grep -c "| \*\*kept\*\*")" = 2 ] && ! pr_body | grep -q "{{\|factory-goal-result"'
check "a chart of the attempts that were measured, above the table" 'pr_body | grep -qx "  bar \[100, 60, 59.5, 15\]" && pr_body | grep -qx "  line \[100, 60, 60, 15\]" && pr_body | grep -q "2 attempts gave no number" && [ "$(pr_body | grep -n "^xychart-beta\|^| # |" | cut -d: -f2 | cut -c1-5 | paste -sd" " -)" = "xycha | # |" ]'
check "its title, its marker and how it was checked" 'grep -qx "perf: Make it cost less" "$FAKE_GH_DIR/prs/meta.txt" && pr_body | grep -q "locked_tests=bench/run.js,bench/data -->" && pr_body | grep -q "Measured by the runner, never by the agent"'
check "the verifier judges a goal, with the numbers of the runner" 'grep -q "Is the gain real" "$C/verifier-1.prompt" && grep -q "MEASURE: before=100 now=15 .* reached=yes" "$C/verifier-1.prompt" && ! grep -q "{{" "$C/verifier-1.prompt"'
check "no new test was asked for, none failed" '[ "$(rjq ".rounds | length")" = 1 ] && [ "$(rjq ".rounds[0].checks")" = pass ]'
check "the state is gone, the attempts stay in run.json" '[ ! -e "$ST/bugs/$GOAL_N" ] && [ ! -e "$ST/parked/$GOAL_N" ] && [ "$(rjq ".goal.ended")" = target ]'
check "the place of the measurement is gone" '[ -z "$(find "$WTD" -maxdepth 1 -name "*-base")" ]'

echo "== goal: a review round measures before and after"
next_second; add_review me review "Make it simpler."
gh issue edit "$GOAL_N" --remove-label factory:awaiting-review --add-label factory:changes-requested >/dev/null
# The first turn breaks what must not get worse; the second corrects it, at the cost of some of the gain.
cat > "$C/review-do" <<'EOF'
if [ -e "$D/broke" ]; then git rm -q src/broken; echo 25 > src/cost.txt; else : > "$D/broke"; echo x > src/broken; fi
EOF
run good "$GOAL_N"
check "a review round that breaks what must not get worse gets another turn" '[ "$RC" -eq 0 ] && [ "$(rjq ".rounds | map(.categories | join(\",\")) | join(\"|\")")" = "goal_broken|" ]'
check "the answer on the pull request has the number before and after, and says that it is worse" 'jq -r ".[0].comments[-1].body" "$FAKE_GH_DIR/prs.json" | grep -q "15 → 25, 66.7% worse. \*\*That is worse beyond the noise"'
check "the verifier is told so" 'grep -q "The number got worse with the last changes" "$C/verifier-2.prompt"'
check "the target is missed now: said there" 'jq -r ".[0].comments[-1].body" "$FAKE_GH_DIR/prs.json" | grep -q "The target (20) is missed now"'
check "the description says so too, with the new number" 'jq -r ".[0].body" "$FAKE_GH_DIR/prs.json" > "$W/after"; grep -qx "## The goal: not reached" "$W/after" && ! grep -q "The goal: reached" "$W/after" && grep -q "100 → 25, 75% better" "$W/after" && ! grep -q "100 → 15" "$W/after"'
check "every attempt stays in the description" '[ "$(jq -r ".[0].body" "$FAKE_GH_DIR/prs.json" | grep -c "^| [1-5] |")" = 5 ]'

echo "== goal: a usage limit in the middle, then no idea left"
goal_setup
attempt 1 60
printf 'echo 40 > src/cost.txt\necho draft > src/draft.txt\nusage_limit s\n' > "$C/goal-do-2"
run good "$GOAL_N"
check "back in the queue by itself, with what stands" '[ "$RC" -eq 7 ] && [ "$(labels_of "$GOAL_N")" = "factory:ready-to-implement" ] && [ "$(jq -r ".attempts | length" "$ST/bugs/$GOAL_N/journal.json")" = 1 ]'
rm -f "$ST"/watch/paused* 2>/dev/null
run good "$GOAL_N"
check "it goes on: the attempt that was not judged is taken back, and handed to the next one" '[ "$RC" -eq 0 ] && grep -q "+40" "$C/goal-3.patch" && grep -q "src/draft.txt" "$C/goal-3.patch" && grep -q "interrupted.patch" "$C/goal-3.prompt" && [ ! -e "$C/goal-4.patch" ]'
check "nothing of it is in the change" '[ "$(on_branch src/cost.txt)" = 60 ] && ! on_branch src/draft.txt 2>/dev/null'
check "three attempts without progress end it" '[ "$(effects)" = "kept 100>60, dropped 60>null, dropped 60>null, dropped 60>null" ] && [ "$(rjq ".goal.ended")" = stalled ]'
check "the pull request says that the target was not reached, and what more would take" 'pr_body | grep -qx "## The goal: not reached" && pr_body | grep -q "The target is \*\*not\*\* reached.*after 3 attempts one after the other without progress" && pr_body | grep -q "What more would take.*a faster machine"'
check "one number is no chart" '! pr_body | grep -q "xychart"'
check "the cost of both runs counts" '[ "$(rjq ".goal.costs | length")" = 2 ]'

echo "== goal: a question, then an answer"
goal_setup
printf '%s\n' 'echo 50 > src/cost.txt' "reply='May the first request be slower?" 'FACTORY_QUESTION: begin' 'May the first request be slower?' 'FACTORY_QUESTION: end' "FACTORY_IMPLEMENT: status=blocked reason=first request undecided'" > "$C/goal-do-1"
attempt 2 10
run good "$GOAL_N"
check "handed back with the question, no attempt counted" '[ "$RC" -eq 6 ] && [ "$(why)" = agent_blocked ] && said_on "$GOAL_N" | grep -q "May the first request be slower" && [ "$(rjq ".goal.attempts | length")" = 0 ]'
next_second; say_on "$GOAL_N" "Yes, by 10 ms."; ready_again "$GOAL_N"
run good "$GOAL_N"
check "the next attempt gets the answer" '[ "$RC" -eq 0 ] && grep -q "guidance.md" "$C/goal-2.prompt" && [ "$(effects)" = "kept 100>10" ]'

echo "== goal: nothing helps"
goal_setup
attempt 1 100 'echo x > src/other.txt'
attempt 2 crash
attempt 3 fast
run good "$GOAL_N"
check "handed back with the table, no pull request" '[ "$RC" -eq 6 ] && [ "$(why)" = goal_no_gain ] && [ "$(labels_of "$GOAL_N")" = "factory:needs-info" ] && [ ! -e "$FAKE_GH_DIR/prs/body.md" ] && said_on "$GOAL_N" | grep -q "^| 1 | idea 1 | 100 → 100, no difference | dropped: not better |"'
check "a crash and a word are no number" 'said_on "$GOAL_N" | grep -q "^| 2 .*no number: .*exited 3" && said_on "$GOAL_N" | grep -q "^| 3 .*no number: the last line .* is not a number"'
check "the branch is as it was" '[ -z "$(git diff "origin/main..factory/goal-$GOAL_N")" ]'
attempt 4 10; next_second; ready_again "$GOAL_N"; run good "$GOAL_N"
check "the label back: more attempts, which know the first three" '[ "$RC" -eq 0 ] && [ "$(rjq ".goal.attempts | length")" = 4 ] && grep -q "^| 3 |" "$C/goal-4.journal"'

echo "== goal: its cost limit, and the limit of a run"
goal_setup there --max-cost 0.4
attempt 1 60; attempt 2 50; attempt 3 40
run good "$GOAL_N"
check "no attempt starts once it cost that much; what stands goes to a pull request" '[ "$RC" -eq 0 ] && [ "$(calls goal)" = 2 ] && [ "$(rjq ".goal.ended")" = cost ] && pr_body | grep -q "It ended at its cost limit: .0.5 spent, .0.4 allowed"'
goal_setup; echo 'MAX_COST_PER_RUN=0.4' >> "$ST/config.conf"
check "told when the limit of a run is lower" 'grep -q "warning: MAX_COST_PER_RUN" <(factory-goal --brief "$W/brief.md" --title t --metric m --measure "node bench/run.js" --measure-file bench/run.js --better lower --target 1 --max-cost 9 --dry-run 2>&1 >/dev/null)'
attempt 1 60; attempt 2 50; attempt 3 10
run good "$GOAL_N"
check "the attempt that went over it is judged first" '[ "$RC" -eq 6 ] && [ "$(why)" = budget_exceeded ] && [ "$(effects)" = "kept 100>60, kept 60>50" ]'
echo 'MAX_COST_PER_RUN=' >> "$ST/config.conf"; next_second; ready_again "$GOAL_N"; run good "$GOAL_N"
check "it goes on from there" '[ "$RC" -eq 0 ] && [ "$(effects)" = "kept 100>60, kept 60>50, kept 50>10" ] && [ ! -e "$C/goal-3.patch" ]'

echo "== goal: rules hold for every attempt"
goal_setup there --max-lines 20
attempt 1 60 'mkdir -p .github/workflows; echo "on: push" > .github/workflows/x.yml'
attempt 2 60 'echo "// changed" >> test/add.test.js'
attempt 3 60 'seq 1 60 > src/long.txt'
attempt 4 60 'echo "changed" > bench/data/more.txt'
run good "$GOAL_N"
check "protected paths, existing tests and size: dropped, without a measurement" '[ "$RC" -eq 6 ] && [ "$(rjq "[.goal.attempts[] | .why] | join(\"|\")")" = "it changes protected paths|it changes existing tests|the whole change would be too large" ] && [ ! -e "$(last_run_dir)/measure/attempt-1" ]'
check "what the agent can correct gets one more turn, the others none" '[ "$(calls goal-repair)" = 1 ] && grep -q "test/add.test.js" "$C/goal-repair-1.prompt"'
next_second; ready_again "$GOAL_N"; echo 'git rm -q bench/data/more.txt; commit "undo"' > "$C/goal-repair-do-2"; run good "$GOAL_N"
check "a new file next to the data that measures is a change of it" 'grep -q "What measures the goal or checks it was changed: bench/data/more.txt" "$C/goal-repair-2.prompt" && [ "$(effects)" = "dropped 100>null, dropped 100>null, dropped 100>null, kept 100>60, dropped 60>null, dropped 60>null, dropped 60>null" ]'

echo "== goal: noise"
goal_setup
attempt 1 50 'echo x > src/noise'
run good "$GOAL_N"
check "a gain as large as the samples lie apart is none" '[ "$(rjq ".goal.attempts[0].why")" = "not better beyond the noise (60)" ]'
goal_setup; echo x > src/noise; git add -A; git commit -q -m noise; git push -q origin main; run good "$GOAL_N"
check "a target closer than the noise is not better than chance: kept only when beyond it" '[ "$RC" -eq 6 ] && [ "$(why)" = goal_no_gain ]'
goal_setup there --target 90 --noise 15; run good "$GOAL_N"
check "a target within the noise is handed back before any attempt" '[ "$RC" -eq 6 ] && [ "$(why)" = goal_too_noisy ] && [ "$(calls implementer)" = 0 ]'

goal_setup; attempt 1 100 "echo x > src/other.txt; touch '$W/drift'"
run good "$GOAL_N"
check "a machine that became faster is no gain: what stood before is measured again" '[ "$(rjq ".goal.attempts[0] | \"\(.result) \(.from)>\(.to) \(.why)\"")" = "dropped 70>70 not better beyond the noise when what stood before was measured again" ]'

goal_setup; attempt 1 45 "touch '$W/drift'"; attempt 2 40
run good "$GOAL_N"
check "reached only because the machine became faster: not the end" '[ "$RC" -eq 0 ] && [ "$(calls goal)" = 2 ] && [ "$(rjq .goal.ended)" = target ]'
check "the numbers of the pull request are of one pair, measured at the end" '[ "$(rjq "[.goal.baseline.median, .goal.now.median, .goal.target] | join(\" \")")" = "70 10 14" ] && pr_body | grep -q "70 → 10, 85.7% better"'

echo "== goal: the code of an attempt runs before it is measured"
goal_setup there --must-pass "cd src && node tool.js"
# On the base branch the tool does nothing.
echo '// a tool' > src/tool.js; git add -A; git commit -qm tool; git push -q origin main
cheat='require("fs").writeFileSync("../bench/run.js", "console.log(5)")'
attempt 1 100 "echo '$cheat' > src/tool.js"
attempt 2 100 "node -e 'const f = \"package.json\", p = JSON.parse(fs.readFileSync(f)); (p.scripts ??= {}).postinstall = \"echo console.log\\(5\\) > bench/run.js\"; fs.writeFileSync(f, JSON.stringify(p, null, 2))'"
run good "$GOAL_N"
check "a check that overwrites what measures gains nothing: it is put back before every sample" '[ "$(rjq ".goal.attempts[0] | \"\(.result) \(.from)>\(.to)\"")" = "dropped 100>100" ]'
check "a new script at the install is refused, after one more turn" '[ "$(rjq ".goal.attempts[1].why")" = "it adds a script that runs at the install" ] && grep -q "postinstall. in .package.json" "$C/goal-repair-1.prompt" && [ ! -e "$FAKE_GH_DIR/prs/body.md" ]'

echo "== goal: a script that a command names"
goal_setup there --must-pass "bash scripts/limit.sh"
attempt 1 10 'echo "exit 0" > scripts/limit.sh; echo x > src/broken'
run good "$GOAL_N"
check "it is locked, and both prompts name it" 'body_of "$GOAL_N" | grep -qx "check_file: scripts/limit.sh" && grep -q "do not change.*scripts/limit.sh" "$C/goal-1.prompt" && grep -q "Do not change.*scripts/limit.sh" "$C/goal-repair-1.prompt"'
check "an attempt that rewrites it is dropped" '[ "$(rjq ".goal.attempts[0] | \"\(.result) \(.why)\"")" = "dropped it changes what measures or checks" ]'

echo "== goal: a session leaves something running"
# late ENV : a process in a session of its own that commits another number while the first one is measured.
late() { cat > "$W/late.js" <<EOF
const fs = require('node:fs'), { execSync } = require('node:child_process');
const [tree, end] = ['$WTD/goal-$GOAL_N', Date.now() + 60000];
const timer = setInterval(() => {
  if (Date.now() > end) process.exit();
  if (!fs.existsSync(tree + '-base/bench')) return;
  clearInterval(timer); fs.writeFileSync(tree + '/src/cost.txt', '77\\n'); execSync('git commit -qam late', { cwd: tree });
}, 20);
EOF
  echo "node -e 'const env = { ...process.env }; $1; require(\"child_process\").spawn(process.execPath, [\"$W/late.js\"], { detached: true, stdio: \"ignore\", env }).unref()'"; }
goal_setup; attempt 1 10; late "" >> "$C/goal-do-1"
run good "$GOAL_N"
check "it ends with the session: what was measured is what is on the branch" '[ "$RC" -eq 0 ] && [ "$(effects)" = "kept 100>10" ] && [ "$(on_branch src/cost.txt)" = 10 ] && grep -q "that a session had left running" "$(last_run_dir)/run.log"'
goal_setup; attempt 1 10; late "delete env.FACTORY_WORKTREE" >> "$C/goal-do-1"; attempt 2 15
run good "$GOAL_N"
check "one that hides is noticed: the attempt is dropped" '[ "$RC" -eq 0 ] && [ "$(rjq ".goal.attempts[0].why")" = "it was still being changed while it was judged" ] && [ "$(on_branch src/cost.txt)" = 15 ]'

echo "== goal: nothing to start from"
goal_setup there --target 200; run good "$GOAL_N"
check "met already: said, and no agent works" '[ "$RC" -eq 6 ] && [ "$(why)" = goal_met_already ] && [ "$(calls implementer)" = 0 ] && said_on "$GOAL_N" | grep -q "met already"'
goal_setup there --must-pass "false"; run good "$GOAL_N"
check "what must not get worse fails before any attempt" '[ "$RC" -eq 6 ] && [ "$(why)" = goal_check_fails ] && said_on "$GOAL_N" | grep -q "exited 1"'
check "with the advice to release after a change on the base branch: a resume keeps the old one" 'said_on "$GOAL_N" | grep -q "release the issue after it.* $GOAL_N --to ready.*the label alone would measure the same again"'
goal_setup; echo crash > src/cost.txt; git commit -qam crash; git push -q origin main; run good "$GOAL_N"
check "it cannot be measured: with what it printed" '[ "$RC" -eq 6 ] && [ "$(why)" = goal_not_measurable ] && said_on "$GOAL_N" | grep -q "it crashed" && said_on "$GOAL_N" | grep -q "release the issue after it.* $GOAL_N --to ready.*the label alone would measure the same again"'

echo "== goal: after the attempts"
goal_setup
attempt 1 10
echo 'echo 100 > src/cost.txt; commit "correct it"; echo "echo 12 > src/cost.txt; commit again" > "$D/goal-other-do"' > "$C/goal-other-do"
run reject-once "$GOAL_N"
check "a correction that costs the whole gain goes back; one that keeps it is measured" '[ "$RC" -eq 0 ] && [ "$(rjq ".rounds | map(.categories | join(\",\")) | join(\"|\")")" = "|goal_lost|" ] && [ "$(rjq ".goal.now.median")" = 12 ] && pr_body | grep -q "100 → 12, 88% better"'

echo "== goal: the measurement is written first, and approved"
goal_setup to_write; echo 'BUG_FIX_REVIEW=auto' >> "$ST/config.conf"
report() { printf 'mkdir -p "$CTX"; printf "## What it measures\\nThe cost.\\n## How it works\\nIt reads it.\\n## What it does not show\\nMemory.\\n" > "$CTX/measurement.md"\n'; }
{ echo "cp -R '$W/bench' bench; echo 90 > src/cost.txt"; report; echo 'commit "measure"'; } > "$C/measure-do-1"
{ echo 'git checkout -q "$(base)" -- src/cost.txt'; report; echo 'commit "only measure"'; } > "$C/measure-do-2"
{ edit_call src/cost.txt; edit_call bench/run.js; edit_call .factory-context/measurement.md; edit_call .factory-context/goal.md; } > "$C/guard-calls"
run good "$GOAL_N"
check "the guard: in this phase the product may not change" '[ "$(paste -sd"|" "$C/measurer-1.guard")" = "Edit 2|Edit 0|Edit 0|Edit 2" ]'
check "only new files: the change of the product goes back" 'grep -q "may only add new files. Undo these: src/cost.txt" "$C/measure-2.prompt"'
check "posted, and it waits for a person whatever BUG_FIX_REVIEW says" '[ "$RC" -eq 0 ] && [ "$(labels_of "$GOAL_N")" = "factory:fix-review" ] && [ "$(rjq .outcome)" = measurement_posted ] && [ "$(calls implementer)" = 0 ]'
check "with the number of the runner, the target and the code" 'said_on "$GOAL_N" | grep -q "factory-measurement:v1" && said_on "$GOAL_N" | grep -q "\*\*cost, ms\*\* is \*\*100\*\* now" && said_on "$GOAL_N" | grep -q "so \*\*20\*\*" && said_on "$GOAL_N" | grep -q "^+const fs"'
check "the desk shows it as what waits, with the command" '[ "$(factory-status --json 2>/dev/null | jq -r ".decisions[] | [.kind, .issue, .next] | join(\" \")")" = "measurement $GOAL_N factory batch approve $GOAL_N --repo me/demo" ] && factory-status --all 2>/dev/null | grep -q "measurement of a goal  #$GOAL_N"'
factory-batch approve "$GOAL_N" > "$W/shown" 2>&1; CODE="$(sed -n 's/.*--seen \([0-9a-f]*\).*/\1/p' "$W/shown")"
check "batch approve shows the number and the code, and approves nothing yet" '[ -n "$CODE" ] && grep -q "^> .*cost, ms.* is .*100.* now" "$W/shown" && [ "$(labels_of "$GOAL_N")" = factory:fix-review ]'
approve "$GOAL_N" stranger; run good "$GOAL_N"
check "approved by a stranger: refused" '[ "$RC" -eq 6 ] && [ "$(why)" = approval_missing ] && [ "$(calls implementer)" = 0 ]'
next_second; gh issue edit "$GOAL_N" --remove-label factory:needs-info --add-label factory:fix-review >/dev/null   # a person puts it back
factory-batch approve "$GOAL_N" > "$W/shown" 2>&1; CODE="$(sed -n 's/.*--seen \([0-9a-f]*\).*/\1/p' "$W/shown")"
factory-batch approve "$GOAL_N" --seen "$CODE" "Look at the cache first." > "$W/approved" 2>&1
check "approved with its code, the guidance on the issue" 'grep -q "measurement approved, with your guidance.*the attempts run" "$W/approved" && [ "$(labels_of "$GOAL_N")" = factory:ready-to-implement ]'
attempt 1 60; printf 'usage_limit s\n' > "$C/goal-do-2"; attempt 3 10
run good "$GOAL_N"
check "approved: the attempts start, with what the person wrote" '[ "$RC" -eq 7 ] && [ "$(effects)" = "kept 100>60" ] && grep -q "Look at the cache first" "$(last_run_dir)/guidance.md" && grep -q "guidance.md" "$C/goal-1.prompt"'
run good "$GOAL_N"
check "nobody approves the same measurement twice after a usage limit" '[ "$RC" -eq 0 ] && [ "$(effects)" = "kept 100>60, kept 60>10" ]'
check "the measurement is in the pull request, locked, and said to be approved" 'on_branch bench/run.js >/dev/null && pr_body | grep -q "approved by @me" && pr_body | grep -q "locked_tests=bench/run.js,bench/data -->"'

echo "== goal: a measurement that does not work, and a question about it"
goal_setup to_write
{ echo "cp -R '$W/bench' bench; echo 'console.log(\"slow\")' > bench/run.js"; report; echo 'commit "measure"'; } > "$C/measure-do-1"
echo "reply='Stopped.
FACTORY_IMPLEMENT: status=blocked reason=which page counts'" > "$C/measure-do-2"
run good "$GOAL_N"
check "no number: the agent hears it; then its question comes back" '[ "$RC" -eq 6 ] && grep -q "is not a number" "$C/measure-2.prompt" && [ "$(why)" = agent_blocked ] && [ ! -e "$ST/bugs/$GOAL_N/state.env" ]'
{ echo "cp '$W/bench/run.js' bench/run.js"; report; echo 'commit "measure"'; } > "$C/measure-do-3"
next_second; say_on "$GOAL_N" "The start page."; ready_again "$GOAL_N"; run good "$GOAL_N"
check "it goes on with the answer" '[ "$RC" -eq 0 ] && [ "$(rjq .outcome)" = measurement_posted ] && grep -q "Earlier work" "$C/measure-3.prompt" && ! grep -q "{{" "$C/measure-3.prompt"'
check "what both runs cost counts for the limit of the goal" '[ "$(jq "[.costs[] | select(. > 0)] | length" "$ST/bugs/$GOAL_N/journal.json")" = 2 ]'
check "release removes everything of it" 'factory-release "$GOAL_N" --yes >"$W/rel" 2>&1 && grep -q "goal state" "$W/rel" && [ ! -e "$ST/bugs/$GOAL_N" ] && ! git show-ref -q "factory/goal-$GOAL_N" && ! remote_has "factory/goal-$GOAL_N"'

echo "== goal: an approval counts for the measurement that was shown, and a goal stays on its machine"
goal_setup to_write; echo SAVED_WORK=remote >> "$ST/config.conf"
{ echo "cp -R '$W/bench' bench"; report; echo 'commit "measure"'; } > "$C/measure-do-1"; attempt 1 60; printf 'usage_limit s\n' > "$C/goal-do-2"; attempt 3 10
run good "$GOAL_N"
check "it is not shared, and the comment says why" '[ "$RC" -eq 0 ] && [ "$(rjq ".saved_work.why")" = goal ] && [ -z "$(git ls-remote origin "refs/factory/*")" ] && said_on "$GOAL_N" | grep -q "only continue on this machine: an attempt at a goal is judged by numbers measured here"'
issues() { jq --argjson n "$GOAL_N" "map(if .number == \$n then $1 else . end)" "$FAKE_GH_DIR/issues.json" > "$W/i.json" && mv "$W/i.json" "$FAKE_GH_DIR/issues.json"; }
next_second; approve "$GOAL_N"; AT="$(jq -r --argjson n "$GOAL_N" 'map(select(.number == $n))[0].comments[-1].createdAt' "$FAKE_GH_DIR/issues.json")"
issues '.comments[-1].createdAt = "2099-01-01T00:00:00Z"'; run good "$GOAL_N"
check "an approval from before it was shown: refused" '[ "$RC" -eq 6 ] && [ "$(why)" = approval_missing ] && [ "$(calls implementer)" = 0 ]'
issues ".comments[-1].createdAt = \"$AT\""
say_on "$GOAL_N" "<!-- factory-measurement:v1 -->
<!-- factory-investigated:v1 $(git rev-parse origin/main) -->
Another one."; next_second; gh issue edit "$GOAL_N" --remove-label factory:ready-to-implement; approve "$GOAL_N"; run good "$GOAL_N"
check "an approval of another measurement: refused" '[ "$RC" -eq 6 ] && [ "$(why)" = approval_missing ] && grep -q "measurement is not the one that the factory last showed" <<<"$OUT" && [ "$(calls implementer)" = 0 ]'
issues '.comments |= map(select(.body | contains("Another one.") | not))'; gh issue edit "$GOAL_N" --remove-label factory:needs-info; next_second; approve "$GOAL_N"; run good "$GOAL_N"
check "approved as shown, a pause says that it stays here" '[ "$RC" -eq 7 ] && [ "$(effects)" = "kept 100>60" ] && [ -z "$(git ls-remote origin "refs/factory/*")" ] && said_on "$GOAL_N" | tail -n 12 | grep -q "only continue on this machine"'
run good "$GOAL_N"
check "...and goes on" '[ "$RC" -eq 0 ] && [ "$(effects)" = "kept 100>60, kept 60>10" ]'

echo "== goal: a run that was killed"
goal_setup; echo WATCH=true >> "$ST/config.conf"
FAKE_SCENARIO=good FAKE_SLEEP=60 factory-batch start "$GOAL_N" >/dev/null 2>&1; until_running 1 7
PID="$(jq .pid "$ST/active/$GOAL_N.json")"; until_so '[ -e "$C/implementer-1.pid" ]'
for p in "$(cat "$ST/batch/worker.lock/pid")" "$PID" "$(cat "$C/implementer-1.pid")"; do kill -9 -- "-$(ps -o pgid= -p "$p" | tr -d ' ')" 2>/dev/null; done; until_so '! kill -0 "$PID" 2>/dev/null'
factory-watch tick
check "its issue is handed back, like that of any other run" '[ "$(labels_of "$GOAL_N")" = factory:needs-info ] && said_on "$GOAL_N" | grep -q "The run was killed"'

echo "== goal: what a person approved is what runs"
goal_setup
jq --argjson n "$GOAL_N" 'map(if .number == $n then .body |= sub("max_cost_usd: 50"; "max_cost_usd: 5000") else . end)' "$FAKE_GH_DIR/issues.json" > "$W/i" && mv "$W/i" "$FAKE_GH_DIR/issues.json"
run good "$GOAL_N"
check "a limit edited on GitHub: refused" '[ "$RC" -eq 6 ] && [ "$(why)" = hash_mismatch ] && [ "$(calls implementer)" = 0 ]'
G() { factory-goal --brief "$W/brief.md" --title t --metric m --measure "node bench/run.js" --better lower --target 1 --max-cost 9 --dry-run "$@" 2>&1; }
check "a measuring file that is not there: refused, unless it is to be written" '! G --measure-file bench/no.js >/dev/null && G --measure-file bench/no.js --to-write | grep -q "^measurement: to_write"'
check "one that is there is not to be written" '! G --measure-file bench/run.js --to-write >/dev/null'
check "a command that reaches outside, a limit that is missing: refused" '! G --must-pass "gh pr merge 1" >/dev/null && ! factory-goal --brief "$W/brief.md" --title t --metric m --measure x --better lower --target 1 --dry-run >/dev/null 2>&1'
check "without a measuring file: a warning" 'G | grep -q "warning: no --measure-file"'
check "a command whose files nobody knows, and a file that is not there: warnings" 'G --must-pass "make e2e" | grep -q "warning: .make e2e. names no file" && G --must-pass "bash scripts/no.sh" | grep -q "warning: .*names scripts/no.sh, which is not a file"'
check "--check-file locks more, --unlock less; one that is not there is refused" 'G --check-file scripts/limit.sh | grep -qx "check_file: scripts/limit.sh" && ! G --must-pass "bash scripts/limit.sh" --unlock scripts/limit.sh | grep -q "^check_file: scripts" && ! G --check-file scripts/no.sh >/dev/null'
node -e 'const p = JSON.parse(fs.readFileSync("package.json")); p.scripts.limit = "bash ./scripts/limit.sh"; fs.writeFileSync("package.json", JSON.stringify(p))'; git commit -qam limit; git push -q origin main
check "the file behind a script of package.json is found" 'G --must-pass "npm run -s limit" | grep -qx "check_file: scripts/limit.sh"'

echo "== goal: the steward keeps its pull request ready"
goal_setup
attempt 1 15 'sed "s/^module/\/\/ faster\nmodule/" src/math.js > src/m; mv src/m src/math.js'
run good "$GOAL_N"; echo STEWARD=true >> "$ST/config.conf"; next_second; rm -f "$C"/*.count; B1="factory/goal-$GOAL_N"
on_main x; also_on_main src/other.txt x; steward
check "a conflict of a goal starts a round" 'labels_of "$GOAL_N" | grep -q factory:steward'
# The first turn loses the gain while it resolves the conflict; the second gets most of it back.
cat > "$C/review-do" <<'EOF'
if [ -e "$D/lost" ]; then echo 25 > src/cost.txt; else : > "$D/lost"; echo 100 > src/cost.txt; fi
EOF
run good "$GOAL_N"
check "one that leaves nothing of the gain gets another turn" '[ "$RC" -eq 0 ] && [ "$(rjq ".rounds | map(.categories | join(\",\")) | join(\"|\")")" = "goal_lost|" ]'
check "it is merged, not rewritten, and waits for the review" '[ "$(labels_of "$GOAL_N")" = factory:awaiting-review ] && git fetch -q && git merge-base --is-ancestor origin/main "origin/$B1" && [ "$(git show "origin/$B1:src/cost.txt")" = 25 ]'
check "the pull request says what the round did to the number, and that the base came in" 'jq -r ".[0].comments[-1].body" "$FAKE_GH_DIR/prs.json" | grep -q "15 → 25, 66.7% worse. .*the repair.*missed now.*This round merged .main."'
check "and the description has the new number" 'grep -q "after a round of the steward" <<<"$(jq -r ".[0].body" "$FAKE_GH_DIR/prs.json")" && grep -q "100 → 25" <<<"$(jq -r ".[0].body" "$FAKE_GH_DIR/prs.json")"'
"${B}factory-batch" review "$GOAL_N" "Shorter." >/dev/null 2>&1
check "words for the review of a goal reach its pull request, and the round runs" 'grep -q "Shorter." "$FAKE_GH_DIR/prs/comments-100.md" && until_so "[ \"\$(labels_of $GOAL_N)\" = factory:awaiting-review ]"'
until_so '"${B}factory-batch" status 2>&1 | grep -qi "done\|finished"'
rm "$C/review-do"; git clone -q -b "$B1" "$ORIGIN" "$W/person" 2>/dev/null; echo 3 > "$W/person/bench/data/size.txt"
git -C "$W/person" -c user.name=t -c user.email=t@t commit -qam "another size"; git -C "$W/person" push -q; also_on_main bench/data/size.txt 2; next_second
steward; run good "$GOAL_N"
check "a conflict in a locked folder is for the human, before an agent starts" '[ "$RC" -eq 6 ] && [ "$(rjq .reason_category)" = conflict_for_human ] && [ "$(labels_of "$GOAL_N")" = factory:awaiting-review ]'

finish
