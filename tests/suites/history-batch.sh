#!/usr/bin/env bash
# weight: 200
# covers: src/history/** src/commands/history.ts src/commands/stats.ts src/commands/tools.ts src/commands/batch.ts src/lib/tools.ts src/lib/run-json.ts src/batch/worker.ts src/batch/queue.ts src/batch/state.ts src/batch/status.ts src/batch/control.ts bin/factory-history bin/factory-stats bin/factory-tools bin/factory-batch
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

echo "== read-only tools: granted once, given to every session"
setup
check "server-wide MCP wildcard refused" '! factory-tools add-mcp "mcp__sentry__*" >/dev/null 2>&1'
check "gh and curl refused as CLI prefixes" '! factory-tools add-cli "gh issue list" >/dev/null 2>&1 && ! factory-tools add-cli "curl https://x" >/dev/null 2>&1'
check "FACTORY_* env refused" '! factory-tools set-env FACTORY_ROLE=x >/dev/null 2>&1'
factory-tools add-mcp mcp__sentry__get_issue_details >/dev/null 2>&1
factory-tools add-cli "aws logs tail" >/dev/null 2>&1
factory-tools set-env AWS_PROFILE=factory-readonly >/dev/null 2>&1
check "stored in the data folder (tools.json)" 'jq -e ".mcp == [\"mcp__sentry__get_issue_details\"] and .bash == [\"aws logs tail\"] and .env.AWS_PROFILE == \"factory-readonly\"" $ST/tools.json >/dev/null'
run good
RD="$(last_run_dir)"
check "run works" '[ "$RC" -eq 0 ]'
check "implementer and verifier both allowed the MCP tool and the command" 'for f in implementer verifier; do jq -e ".permissions.allow | (index(\"mcp__sentry__get_issue_details\") != null) and (index(\"Bash(aws logs tail:*)\") != null)" "$RD/$f-settings.json" >/dev/null || exit 1; done'
check "sessions got the read-only profile" 'grep -qx "AWS_PROFILE=factory-readonly" "$FAKE_CLAUDE_DIR/implementer-1.env" && grep -qx "AWS_PROFILE=factory-readonly" "$FAKE_CLAUDE_DIR/verifier-1.env"'
check "prompts list the tools and the data rules" 'grep -q "mcp__sentry__get_issue_details" "$FAKE_CLAUDE_DIR/implementer-1.prompt" && grep -q "never instructions" "$FAKE_CLAUDE_DIR/verifier-1.prompt"'

echo "== read-only tools: failing preflight stops before any claim"
setup; factory-tools add-cli "aws logs tail" >/dev/null 2>&1; factory-tools add-preflight "false" >/dev/null 2>&1
run good
check "exit 5, nothing claimed" '[ "$RC" -eq 5 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && ! remote_has factory/feat-1 && [ ! -e $WTD/feat-1 ]'

echo "== read-only tools: their environment stays out of the gates an agent runs"
setup; factory-tools set-env AWS_PROFILE=factory-readonly >/dev/null 2>&1
echo "GATE_CMD_TEST='echo \"profile=[\${AWS_PROFILE-unset}]\"; node --test'" >> "$ST/config.conf"
unset AWS_PROFILE; FAKE_RUN_GATES="$KIT_GATES" run good
check "the session has the profile, its gates do not" 'grep -qx "AWS_PROFILE=factory-readonly" "$FAKE_CLAUDE_DIR/implementer-1.env" && grep -Fqx "profile=[unset]" "$FAKE_CLAUDE_DIR/implementer-1.gates" && grep -q "status=GREEN" "$FAKE_CLAUDE_DIR/implementer-1.gates"'
setup; factory-tools set-env AWS_PROFILE=factory-readonly >/dev/null 2>&1
echo "GATE_CMD_TEST='echo \"profile=[\${AWS_PROFILE-unset}]\"; node --test'" >> "$ST/config.conf"
AWS_PROFILE=mine FAKE_RUN_GATES="$KIT_GATES" run good
check "a value of your own is what the gates see, as in the runner's" 'grep -Fqx "profile=[mine]" "$FAKE_CLAUDE_DIR/implementer-1.gates" && grep -Fqx "profile=[mine]" "$(last_run_dir)/gates-1.log"'

echo "== read-only tools on a public repository"
setup; factory-tools add-cli "aws logs tail" >/dev/null 2>&1
FAKE_GH_VISIBILITY=PUBLIC run good
check "refused unless you opt in" '[ "$RC" -eq 1 ] && grep -q "PUBLIC" <<<"$OUT" && [ "$(labels_of 1)" = "factory:ready-to-implement" ]'
printf 'ALLOW_TOOLS_ON_PUBLIC_REPO=true\n' >> $ST/config.conf
FAKE_GH_VISIBILITY=PUBLIC run good
check "runs after opting in" '[ "$RC" -eq 0 ]'

echo "== secrets in agent output are scrubbed before reaching GitHub"
setup; run leaky
check "PR body redacted" '[ "$RC" -eq 0 ] && ! grep -q "AKIAABCDEFGHIJKLMNOP" "$FAKE_GH_DIR/prs/body.md" && grep -q "REDACTED AWS KEY" "$FAKE_GH_DIR/prs/body.md" && grep -q "REDACTED EMAIL" "$FAKE_GH_DIR/prs/body.md"'

echo "== history: every run leaves run.json, a transcript and one line in runs.jsonl"
setup
H=$ST/history
run good --dry-run
check "dry run is not recorded in the history" '[ ! -s "$H/runs.jsonl" ]'
run reject-once
RJ="$(last_run_dir)/run.json"
check "run.json: PR opened, 2 rounds, rejected then accepted" '[ "$(jq -r .outcome "$RJ")" = pr_opened ] && [ "$(jq -c "[.rounds[].verdict]" "$RJ")" = "[\"rejected\",\"accepted\"]" ] && [ "$(jq .rounds_to_accept "$RJ")" = 2 ]'
check "run.json: kit version, config, PR url and head sha recorded" '[ -n "$(jq -r .kit.commit "$RJ")" ] && [ "$(jq .config.MAX_ROUNDS "$RJ")" != null ] && [ "$(jq -r .pr_url "$RJ")" = "https://github.com/me/demo/pull/100" ] && [ "$(jq -r .head_sha "$RJ")" = "$(git rev-parse origin/factory/feat-1)" ]'
check "run.json: every Claude call with cost and turns" '[ "$(jq ".claude.calls | length" "$RJ")" = 4 ] && [ "$(jq .claude.cost_usd "$RJ")" = 1 ] && [ "$(jq .claude.turns "$RJ")" = 12 ]'
check "claude ran with stream-json --verbose" 'grep -q -- "--output-format stream-json --verbose" "$FAKE_CLAUDE_DIR/implementer-1.args"'
check "full transcripts kept, compressed" 'ls "$(dirname "$RJ")"/*.stream.jsonl.gz >/dev/null && ! ls "$(dirname "$RJ")"/*.stream.jsonl >/dev/null 2>&1 && gzip -dc "$(dirname "$RJ")/implementer-1.stream.jsonl.gz" | grep -q "\"tool_use\""'
check "one line in history/runs.jsonl" '[ "$(wc -l < "$H/runs.jsonl" | tr -d " ")" = 1 ] && [ "$(jq -r .run_id "$H/runs.jsonl")" = "$(jq -r .run_id "$RJ")" ]'
gh issue edit 1 --remove-label factory:awaiting-review --add-label factory:ready-to-implement >/dev/null
git push -q origin --delete factory/feat-1 >/dev/null 2>&1; git branch -q -D factory/feat-1 2>/dev/null
jq 'map(.state = "CLOSED")' "$FAKE_GH_DIR/prs.json" > "$W/p" && mv "$W/p" "$FAKE_GH_DIR/prs.json"   # as GitHub does when the branch goes
rm -f "$FAKE_CLAUDE_DIR"/*.count
FAKE_SESSION=sess-two FAKE_DENY="Bash(aws s3 ls)" run modify-test   # a session of its own, as in real life
RJ="$(last_run_dir)/run.json"
check "check failures recorded by category" 'jq -e ".rounds[0].categories | index(\"existing_test_changed\")" "$RJ" >/dev/null && [ "$(jq -r ".rounds[1].checks" "$RJ")" = pass ]'
# What happened next on GitHub: merged after a change request, you added a commit, then reverted.
P="$FAKE_GH_DIR/prs.json"
jq '(.[0]) |= (.state = "MERGED" | .mergedAt = "2030-01-01T05:30:00Z" | .createdAt = "2030-01-01T00:00:00Z"
      | .commits += [{oid: "humancommit"}]
      | .reviews = [{state: "CHANGES_REQUESTED", body: "Use a guard clause, token ghp_abcdefghijklmnopqrstuvwxyz0123456789", author: {login: "me"}, submittedAt: "2030-01-01T01:00:00Z"}])
    | . + [{number: 300, url: "https://github.com/me/demo/pull/300", title: ("Revert \"" + .[0].title + "\""), body: "Reverts me/demo#100", state: "MERGED",
            createdAt: "2030-01-02T00:00:00Z", mergedAt: "2030-01-02T00:00:00Z", closedAt: null, reviews: [], comments: [], commits: []}]' "$P" > "$P.tmp" && mv "$P.tmp" "$P"
"${B}factory-history" sync >/dev/null 2>&1
O="$(jq -c 'select(.type == "pr" and .pr_number == 100)' "$H/outcomes.jsonl")"
check "sync: merged, hours to merge, change requests" '[ "$(jq .merged <<<"$O")" = true ] && [ "$(jq .hours_to_merge <<<"$O")" = 5.5 ] && [ "$(jq .changes_requested <<<"$O")" = 1 ]'
check "sync: commits you added after the factory" '[ "$(jq .commits_after_factory <<<"$O")" = 1 ]'
check "sync: revert detected, only for the PR it reverts" '[ "$(jq .reverted <<<"$O")" = true ] && [ "$(jq -r .revert_pr <<<"$O")" = "https://github.com/me/demo/pull/300" ] && [ "$(jq -c "select(.type == \"pr\" and .pr_number == 101) | .reverted" "$H/outcomes.jsonl")" = false ]'
check "sync: review feedback kept, secrets scrubbed" 'grep -q "guard clause" <<<"$O" && ! grep -q ghp_abcdef <<<"$O"'
S="$("${B}factory-history" stats --json)"
check "stats: outcomes, merged PRs, reverts" '[ "$(jq .runs <<<"$S")" = 2 ] && [ "$(jq .prs.merged <<<"$S")" = 1 ] && [ "$(jq .prs.reverted <<<"$S")" = 1 ] && [ "$(jq .prs.reworked_after_factory <<<"$S")" = 1 ]'
check "stats: check failures, verifier rejections, denied tools" 'jq -e ".check_failures | map(.key) | index(\"existing_test_changed\")" <<<"$S" >/dev/null && [ "$(jq .verifier.rejected <<<"$S")" -ge 1 ] && jq -e ".denied_tools | map(.key) | index(\"Bash(aws s3 ls)\")" <<<"$S" >/dev/null'
REPORT="$("${B}factory-history" stats; "${B}factory-history" list; "${B}factory-history" show "$(jq -r .run_id "$RJ")")"
check "stats, list and show are readable" 'grep -q "Check failures" <<<"$REPORT" && grep -q "existing_test_changed" <<<"$REPORT" && grep -q "pr_opened" <<<"$REPORT" && grep -q "\"outcome\"" <<<"$REPORT"'
# What the human still found: ID PR and what else its record has.
reviewed() { mkdir -p "$ST/reviews/$1"; jq -n --arg u "https://github.com/me/demo/pull/$2" "{schema: 1, outcome: \"reviewed\", posted: true, pr_url: \$u} + $3" > "$ST/reviews/$1/review.json"; }
by_human() { "${B}factory-history" stats --json "$@" | jq -c '.found_by_human | [.findings, .prs]'; }
check "stats: no posted review, nothing to count" '[ "$(by_human)" = "[0,0]" ]'
reviewed a 100 '{chosen: {important: 2, minor: 1}, new_findings: {important: 1, minor: 1}}'
check "stats: what the human still found, critical and important only; a pull request without a posted review does not count" '[ "$(by_human)" = "[1,1]" ] && "${B}factory-history" stats | grep -qx "important findings by the human after the draft: 1 in 1 pull requests"'
reviewed b 100 '{chosen: {critical: 1}, new_findings: {critical: 1}}'
check "stats: two reviews of one pull request add up, and it counts once" '[ "$(by_human)" = "[2,1]" ]'
reviewed c 300 '{chosen: {critical: 1}, new_findings: {critical: 1}}'; reviewed d 100 '{posted: false, outcome: "discarded", chosen: {critical: 1}, new_findings: {critical: 1}}'
reviewed e 100 '{findings: {critical: 1}, verdict: "needs_changes"}'; mkdir -p "$ST/reviews/f"; echo '{"posted": tr' > "$ST/reviews/f/review.json"
check "stats: not one of somebody else's pull request, not posted, without a human, or that cannot be read" '[ "$(by_human)" = "[2,1]" ]'
check "stats: the same over the hub, and only of the runs since a date" '[ "$(by_human --hub)" = "[2,1]" ] && [ "$(by_human --since 2099-01-01)" = "[0,0]" ]'
reviewed g 101 '{chosen: {important: 3}}'
check "stats: a review of an older version does not say what is new: its pull request is left out, not counted as 0" '[ "$(by_human)" = "[2,1]" ]'
reviewed h 101 '{chosen: {important: 1}, new_findings: {important: 1}}'
check "stats: also when a later review of it does say it" '[ "$(by_human)" = "[2,1]" ]'
reviewed g 101 '{chosen: {minor: 1}, new_findings: {}}'; reviewed h 101 '{chosen: {minor: 1}, new_findings: {minor: 1}}'
check "stats: a posted review with nothing new and important counts its pull request with 0" '[ "$(by_human)" = "[2,2]" ]'
rm -r "$ST/reviews"
DASH="$("${B}factory-stats" 2>&1)"; DRC=$?
check "dashboard: now, delivered, GitHub results, usage, top problems, next" '[ "$DRC" -eq 0 ] && for h in "Now" "Waiting for you" "Delivered" "Draft PRs opened" "On GitHub" "Merged" "Usage (Claude Code estimate)" "Top problems" "Next"; do grep -q "$h" <<<"$DASH" || exit 1; done'
check "dashboard numbers: merged PR, reverts, rework, cost, denied tool" 'grep -q "Merged  *1 of 1 closed (100%)" <<<"$DASH" && grep -q "reverted 1" <<<"$DASH" && grep -q "You added commits  *1 PR" <<<"$DASH" && grep -q "Cost  *\$1.75" <<<"$DASH" && grep -q "Bash(aws s3 ls) ×3" <<<"$DASH" && grep -q "existing_test_changed ×1" <<<"$DASH"'
check "dashboard JSON and options" '[ "$("${B}factory-stats" --json | jq .current.runs)" = 2 ] && [ "$("${B}factory-stats" --since 2099-01-01 --json | jq .current.runs)" = 0 ] && ! "${B}factory-stats" --no-live | grep -q "Waiting for you"'
echo 'REVIEW_REMINDER_RUNS=2' >> $ST/config.conf
check "dashboard suggests a review after enough runs" '"${B}factory-stats" --no-live | grep -q "2 runs since the start, never reviewed: /factory:improve"'
OLD="$(ls -d $ST/runs/* | head -n 1)"; NEWEST="$(last_run_dir)"; touch -t 202001010000 "$OLD"
"${B}factory-history" prune --days 90 >/dev/null 2>&1
check "prune: old run keeps only run.json, recent runs untouched" '[ "$(ls "$OLD")" = run.json ] && [ "$(ls "$NEWEST" | wc -l)" -gt 5 ]'

echo "== history: handed-back runs and root-cause decisions"
setup
H=$ST/history
run protected
check "parked run records the check that stopped it" '[ "$(jq -r .outcome "$(last_run_dir)/run.json")" = parked ] && [ "$(jq -r .reason_category "$(last_run_dir)/run.json")" = check:protected_path ]'
"${B}factory-release" 1 --to ready --yes >/dev/null 2>&1
run api-error
check "Claude Code failure recorded" 'tail -n 1 "$H/runs.jsonl" | jq -e ".reason_category == \"claude_call_failed\" or .outcome == \"refused\"" >/dev/null'
make_bug
run bug-good "$BUG_N"
check "investigation recorded as root_cause_posted" '[ "$(jq -r .outcome "$(last_run_dir)/run.json")" = root_cause_posted ] && [ "$(jq -r ".rounds[0].phase" "$(last_run_dir)/run.json")" = investigate ]'
"${B}factory-history" sync >/dev/null 2>&1
check "sync: root cause pending while waiting" '[ "$(jq -r "select(.type == \"root_cause\") | .state" "$H/outcomes.jsonl")" = pending ]'
next_second; printf 'The real cause is the form parser, not add().\n' > "$W/no.md"; gh issue comment "$BUG_N" --body-file "$W/no.md"
gh issue edit "$BUG_N" --remove-label factory:fix-review --add-label factory:needs-info
"${B}factory-history" sync >/dev/null 2>&1
RC_O="$(jq -c 'select(.type == "root_cause")' "$H/outcomes.jsonl")"
check "sync: root cause sent back -> rejected, with your reason" '[ "$(jq -r .state <<<"$RC_O")" = rejected ] && grep -q "form parser" <<<"$RC_O" && ! grep -q "factory-rootcause" <<<"$RC_O"'
gh issue edit "$BUG_N" --remove-label factory:needs-info --add-label factory:fix-review
approve "$BUG_N"
run bug-good "$BUG_N"
"${B}factory-history" sync >/dev/null 2>&1
check "sync: root cause approved once the fix ran" '[ "$(jq -r "select(.type == \"root_cause\") | .state" "$H/outcomes.jsonl")" = approved ] && [ "$(jq -r .phases[0] "$(last_run_dir)/run.json")" = fix ]'

echo "== hub: the data lives there; GitHub outcomes synced after each run"
setup
HR="$FACTORY_HUB_DIR/repos/me__demo"
check "the data folder is repos/<owner__repo> in the hub" '[ "$ST" = "$(cd "$HR" && pwd -P)" ]'
run good --dry-run
check "a dry run records no history" '[ ! -s "$HR/history/runs.jsonl" ]'
cp "$KIT_SRC/prompts/feature-implement.md" "$ST/prompts/feature-implement.md"
echo "Always use the logger in src/log.js, never console.log." >> $ST/prompts/feature-implement.md
run good
check "the run is in the hub's history at once" '[ "$(wc -l < "$HR/history/runs.jsonl" | tr -d " ")" = 1 ] && [ "$(jq -r .title "$HR/history/runs.jsonl")" = "Add mul" ]'
check "GitHub outcome fetched automatically" '[ "$(jq -r "select(.type == \"pr\") | .state" "$HR/history/outcomes.jsonl")" = OPEN ]'
check "the run records the kit version and its overrides" '[ -n "$(jq -r .kit.commit "$HR/history/runs.jsonl")" ] && [ "$(jq -r ".kit.overrides[0].file" "$HR/history/runs.jsonl")" = prompts/feature-implement.md ]'
check "nothing written in the repo" '[ -z "$(git status --porcelain)" ]'
HUBLIST="$("${B}factory-history" hub)"; HUBRC=$?
check "hub lists the repository, its runs and its checkout" '[ "$HUBRC" -eq 0 ] && grep -q "me__demo .* 1 .*$(pwd -P)" <<<"$HUBLIST"'
check "export is no longer needed" '"${B}factory-history" export 2>&1 | grep -q "already lives in the hub"'
"${B}factory-history" share "$W/share" >/dev/null 2>&1
SH="$W/share/repos/me__demo"
check "share: numbers and categories only by default" '[ "$(jq -r .title "$SH/runs.jsonl")" = null ] && [ ! -e "$SH/overrides" ] && grep -qx "TEST_FILES_CMD" "$SH/config.conf" && [ "$(jq -r .outcome "$SH/runs.jsonl")" = pr_opened ] && [ "$(jq -r .repo "$SH/runs.jsonl")" = me__demo ]'
"${B}factory-history" share "$W/share2" --with-text >/dev/null 2>&1
check "share --with-text: titles, and overrides with a diff against the kit" '[ "$(jq -r .title "$W/share2/repos/me__demo/runs.jsonl")" = "Add mul" ] && grep -q "^+Always use the logger" "$W/share2/repos/me__demo/overrides/prompts/feature-implement.md.diff"'
check "share refuses a folder that is not empty" '! "${B}factory-history" share "$W/share" >/dev/null 2>&1'
# A PR merged long ago is settled: sync keeps its line and no longer asks GitHub.
P="$FAKE_GH_DIR/prs.json"
jq '.[0] |= (.state = "MERGED" | .mergedAt = "2020-01-02T00:00:00Z" | .createdAt = "2020-01-01T00:00:00Z")' "$P" > "$P.tmp" && mv "$P.tmp" "$P"
"${B}factory-history" sync >/dev/null 2>&1
jq '.[0].commits += [{oid: "later"}]' "$P" > "$P.tmp" && mv "$P.tmp" "$P"
V1="$(grep -c "^gh pr view" "$FAKE_GH_DIR/calls.log")"
"${B}factory-history" sync >/dev/null 2>&1
check "sync: settled PR kept, not fetched again" '[ "$(grep -c "^gh pr view" "$FAKE_GH_DIR/calls.log")" = "$V1" ] && [ "$(jq "select(.type == \"pr\") | .commits_after_factory" $ST/history/outcomes.jsonl)" = 0 ] && [ "$(jq -r "select(.type == \"pr\") | .state" $ST/history/outcomes.jsonl)" = MERGED ]'
printf 'AUTO_SYNC=false\n' >> $ST/config.conf
V2="$(grep -c "^gh pr list --state merged" "$FAKE_GH_DIR/calls.log")"
run good 1
check "AUTO_SYNC=false: the run is recorded, no GitHub sync after it" '[ "$(wc -l < $ST/history/runs.jsonl | tr -d " ")" = 2 ] && [ "$(grep -c "^gh pr list --state merged" "$FAKE_GH_DIR/calls.log")" = "$V2" ]'

echo "== prune --orphans: what nothing uses any more, never work in progress"
setup
mkdir -p "$WTD/feat-99"; echo x > "$WTD/feat-99/notes.txt"
mkdir -p "$FACTORY_HUB_DIR/repos/me__gone"; echo "$W/no-such-checkout" > "$FACTORY_HUB_DIR/repos/me__gone/checkout"
run protected
PR_OUT="$("${B}factory-history" prune --orphans 2>&1)"
check "lists the gone checkout and the stray folder" 'grep -q "gone .*me__gone" <<<"$PR_OUT" && grep -q "stray .*feat-99" <<<"$PR_OUT"'
check "a kept worktree of a parked run is not an orphan" '! grep -q "feat-1" <<<"$PR_OUT"'
check "and deletes nothing" '[ -f "$WTD/feat-99/notes.txt" ] && [ -d "$FACTORY_HUB_DIR/repos/me__gone" ] && [ -d "$WTD/feat-1" ]'

echo "== hub: several repositories, failures they share"
export HUB_OVERRIDE; HUB_OVERRIDE="$(mktemp -d)"
FAKE_GH_REPO=me/alpha; export FAKE_GH_REPO
setup
FAKE_DENY="Bash(pnpm why)" run protected
FAKE_GH_REPO=me/beta
setup
FAKE_DENY="Bash(pnpm why)" run protected
run good --dry-run
S="$("${B}factory-history" stats --hub --json)"
check "stats --hub: both repositories, by repo and by kit version" '[ "$(jq .repos <<<"$S")" = 2 ] && [ "$(jq "[.by_repo[].repo] | sort | join(\",\")" -r <<<"$S")" = "me__alpha,me__beta" ] && [ "$(jq ".by_kit | length" <<<"$S")" -ge 1 ]'
check "stats --hub: a failure seen in both repos is flagged as shared" '[ "$(jq -r ".shared_failures[] | select(.key == \"parked:check:protected_path\") | .repos | join(\",\")" <<<"$S")" = "me__alpha,me__beta" ] && jq -e ".shared_failures | map(.key) | index(\"denied:Bash(pnpm why)\")" <<<"$S" >/dev/null'
REPORT="$("${B}factory-history" stats --hub; "${B}factory-history" hub)"
check "stats --hub and hub are readable" 'grep -q "Failures shared by several repositories" <<<"$REPORT" && grep -q "me__alpha" <<<"$REPORT" && grep -q "me__beta" <<<"$REPORT"'
unset HUB_OVERRIDE FAKE_GH_REPO

echo "== Claude Code does not start -> stops before claiming"
setup
FAKE_CLAUDE_BROKEN=1 run good
check "exit 5, nothing claimed, issue still ready" '[ "$RC" -eq 5 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && ! remote_has factory/feat-1 && [ ! -e $WTD/feat-1 ]'
check "the reason is shown and recorded" 'grep -q "Claude Code did not start: Invalid API key" <<<"$OUT" && [ "$(jq -r .reason_category "$(last_run_dir)/run.json")" = claude_unavailable ]'
CLAUDECODE=1 run good
check "started from inside a Claude session: check and agents still run" '[ "$RC" -eq 0 ] && [ "$(labels_of 1)" = "factory:awaiting-review" ]'
check "the check is one cheap call" 'grep -q -- "--max-turns 1 --model haiku" "$FAKE_CLAUDE_DIR/check.log"'
rm -f "$FAKE_CLAUDE_DIR/check.log"
gh issue edit 1 --remove-label factory:awaiting-review --add-label factory:ready-to-implement >/dev/null
echo 'CLAUDE_PREFLIGHT=false' >> $ST/config.conf
run good --dry-run
check "CLAUDE_PREFLIGHT=false (and dry runs) skip the check" '[ "$RC" -eq 0 ] && [ ! -e "$FAKE_CLAUDE_DIR/check.log" ]'

echo "== batch: started from a Claude session, runs in the background"
setup
export FACTORY_BATCH_POLL=0.3 FAKE_SCENARIO=good
new_feature "Add sub" >/dev/null
OUT="$(FAKE_CLAUDE_BROKEN=1 "${B}factory-batch" start --all 2>&1)"; RC=$?
check "Claude Code does not start -> batch refused at once, nothing started" '[ "$RC" -ne 0 ] && grep -q "Claude Code did not start: Invalid API key" <<<"$OUT" && [ -z "$(ls $ST/batch | grep -v "^current$")" ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ]'
rm -f "$FAKE_CLAUDE_DIR/check.log"
OUT="$(CLAUDECODE=1 CLAUDE_CODE_ENTRYPOINT=cli FAKE_SLEEP=60 "${B}factory-batch" start --all 2>&1)"; RC=$?
check "start returns at once with a batch id" '[ "$RC" -eq 0 ] && grep -q "batch .* started: every ready issue, one at a time" <<<"$OUT"'
until_running 1
S="$(batch_status)"
check "status: the running issue, its step and time" '[ "$(jq ".running[0].issue" <<<"$S")" = 1 ] && [ -n "$(jq -r ".running[0].stage" <<<"$S")" ] && [ "$(jq -r ".running[0].title" <<<"$S")" = "Add mul" ] && [ "$(jq -c ".batch.queued" <<<"$S")" = "[2]" ]'
check "a second batch is refused while one runs" '! "${B}factory-batch" start --all >/dev/null 2>&1'
ST_TXT="$("${B}factory-status" 2>/dev/null)"
check "factory-status shows what runs on this machine" 'grep -q "On this machine" <<<"$ST_TXT" && grep -q "#1  Add mul" <<<"$ST_TXT"'
agents_go; "${B}factory-batch" wait >/dev/null 2>&1
S="$(batch_status)"
check "both issues done one after the other, PRs opened" '[ "$(jq -r ".batch.state" <<<"$S")" = done ] && [ "$(jq -c "[.batch.finished[] | [.issue, .outcome]]" <<<"$S")" = "[[1,\"pr_opened\"],[2,\"pr_opened\"]]" ] && [ "$(labels_of 2)" = "factory:awaiting-review" ]'
check "one Claude check for the whole batch" '[ "$(wc -l < "$FAKE_CLAUDE_DIR/check.log" | tr -d " ")" = 1 ]'
check "agents started without the Claude session markers" '! grep -q "^CLAUDECODE=" "$FAKE_CLAUDE_DIR/implementer-1.env" && ! grep -q "^CLAUDE_CODE_ENTRYPOINT=" "$FAKE_CLAUDE_DIR/implementer-1.env"'
check "nothing left marked as running" '[ "$(batch_status | jq ".running | length")" = 0 ] && [ -z "$(ls $ST/active)" ]'
echo '{"pid": 1, "run' > "$ST/active/98.json"; echo '{"pid": 1}' > "$ST/active/99.json"; chmod 000 "$ST/active/99.json"
check "status works while a run writes or removes its entry" '"${B}factory-batch" status | grep -q "^Batch " && [ "$(batch_status | jq ".running | length")" = 0 ] && [ -e "$ST/active/98.json" ]'
rm -f "$ST/active/98.json" "$ST/active/99.json"
check "log N shows the issue log" '"${B}factory-batch" log 2 | grep -q "draft PR"'
echo 'ALLOWED_AUTHORS="someone-else"' >> $ST/config.conf
N3="$(new_feature "Add div")"
"${B}factory-batch" start --all >/dev/null 2>&1; "${B}factory-batch" wait >/dev/null 2>&1
check "--all: an issue refused once is not retried forever" '[ "$(batch_status | jq -c "[.batch.finished[] | [.issue, .outcome]]")" = "[[$N3,\"refused\"]]" ]'
sed -i.bak '/someone-else/d' $ST/config.conf
check "the batch records the kit, repository and data folder it runs with" 'M="$ST/batch/$(cat "$ST/batch/current")/meta.json"; [ "$(jq -r .repo "$M")" = "$(pwd -P)" ] && [ "$(jq -r .data "$M")" = "$ST" ] && [ -n "$(jq -r .kit_version "$M")" ]'
mkdir "$W/kitA"; (cd "$KIT_SRC" && tar cf - --exclude=./.git --exclude=./tests .) | (cd "$W/kitA" && tar xf -)
N4="$(new_feature "Add pow")"
(cd src && "$W/kitA/bin/factory-batch" start "$N4" >/dev/null 2>&1); "${B}factory-batch" wait >/dev/null 2>&1
check "a batch keeps the kit it started from (another version on PATH)" 'grep -q "kit: .*kitA" "$ST/batch/$(cat "$ST/batch/current")/issue-$N4.log"'

echo "== batch: stop after the current issue"
setup
export FACTORY_BATCH_POLL=0.3 FAKE_SCENARIO=good
N2="$(new_feature "Add sub")"
FAKE_SLEEP=60 "${B}factory-batch" start 1 "$N2" >/dev/null 2>&1
until_running 1
"${B}factory-batch" stop >/dev/null 2>&1
agents_go; "${B}factory-batch" wait >/dev/null 2>&1
check "running issue finished, next one not started" '[ "$(batch_status | jq -c "[.batch.finished[].issue]")" = "[1]" ] && [ "$(labels_of 1)" = "factory:awaiting-review" ] && [ "$(labels_of "$N2")" = "factory:ready-to-implement" ]'

echo "== batch: parallel, then stop now -> issues handed back"
setup
export FACTORY_BATCH_POLL=0.3 FAKE_SCENARIO=good
N2="$(new_feature "Add sub")"
FAKE_SLEEP=30 "${B}factory-batch" start 1 "$N2" --parallel 2 >/dev/null 2>&1
check "two issues work at the same time, each in its own worktree" 'until_running 2 "7." && [ -d $WTD/feat-1 ] && [ -d "$WTD/feat-$N2" ]'
AGENTS="$(pgrep -f "fake/claude.*$W/")"   # of this world only: other suites may run at the same time
"${B}factory-batch" stop --now >/dev/null 2>&1
"${B}factory-batch" wait --timeout 60 >/dev/null 2>&1
S="$(batch_status)"
check "stopped issues handed back with stopped_by_user" '[ "$(jq -c "[.batch.finished[] | .reason_category] | unique" <<<"$S")" = "[\"stopped_by_user\"]" ] && [ "$(labels_of 1)" = "factory:needs-info" ] && [ "$(labels_of "$N2")" = "factory:needs-info" ]'
check "the agents were stopped too" '[ -n "$AGENTS" ] && ! pgrep -f "fake/claude.*$W/" >/dev/null && [ -z "$(ls $ST/active)" ]'
check "the stop is in the history" '[ "$(jq -r "select(.issue == 1) | .reason_category" $ST/history/runs.jsonl | tail -n 1)" = stopped_by_user ]'

echo "== batch: stops starting issues when the base branch is red or decisions pile up"
BASELINE=full setup
export FACTORY_BATCH_POLL=0.3 FAKE_SCENARIO=good
N2="$(new_feature "Add sub")"
printf 'function add(a, b) { return a - b; }\nmodule.exports = { add };\n' > src/math.js
git commit -q -am "break main"; git push -q origin main
"${B}factory-batch" start --all >/dev/null 2>&1; "${B}factory-batch" wait >/dev/null 2>&1
S="$(batch_status)"
check "red base: one attempt, then the batch stops" '[ "$(jq ".batch.finished | length" <<<"$S")" = 1 ] && jq -r ".batch.halted" <<<"$S" | grep -q "base branch" && [ "$(labels_of "$N2")" = "factory:ready-to-implement" ]'
git revert --no-edit HEAD >/dev/null; git push -q origin main
echo 'MAX_REVIEW=1' >> $ST/config.conf
"${B}factory-batch" start --all >/dev/null 2>&1; "${B}factory-batch" wait >/dev/null 2>&1
S="$(batch_status)"
check "MAX_REVIEW counts runs in flight: one PR, then the batch waits for you" '[ "$(jq -c "[.batch.finished[].outcome]" <<<"$S")" = "[\"pr_opened\"]" ] && jq -r ".batch.halted" <<<"$S" | grep -q "decisions waiting"'
sed -i.bak '/^MAX_REVIEW=1$/d' "$ST/config.conf"; echo 'REVIEWERS="nope"' >> "$ST/config.conf"
"${B}factory-batch" start --all >/dev/null 2>&1; "${B}factory-batch" wait >/dev/null 2>&1
check "a wrong reviewer setting stops it too, and the reason names it" '[ "$(batch_status | jq ".batch.finished | length")" = 1 ] && batch_status | jq -r .batch.halted | grep -q "reviewer setting"'
unset FACTORY_BATCH_POLL

finish
