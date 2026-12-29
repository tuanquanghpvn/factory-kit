#!/usr/bin/env bash
# weight: 90
# covers: src/lib/reviewers.ts src/run/review.ts prompts/review-change-claude.md settings/reviewer.json
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

echo "== reviewers: claude"
saved() { (. "$ST/parked/1/state.env"; [ "$PARKED_REASON" = "$1" ] && [ "$PARKED_SESSION" = sess-fake ]) && grep -q "^Changed src/math\.js" "$ST/parked/1/summary.md"; }   # CATEGORY : with the author's own session and summary

with_claude claude; f important true null "" | claude_result 1; go good
check "one finding, fixed: reviewed again, then accepted" 'accepted && [ "$(calls reviewer) $(calls implementer) $(calls codex)" = "2 2 0" ] && [ "$(answers)" = "F1 fixed done" ] && [ "$(reviewed)" = "claude reviewed null; claude reviewed null" ]'
check "a new session each pass, with settings of its own and no MCP server" '! grep -q -- "--resume" "$C"/reviewer-*.args && grep -q "reviewer-settings\.json" "$C/reviewer-2.args" && grep -q -- "--strict-mcp-config" "$C/reviewer-2.args" && ! grep -q -- "--mcp-config" "$C/reviewer-2.args"'
check "in the side worktree, which is gone after the run" '[ "$(cat "$C"/reviewer-*.cwd | sed "s|.*/||" | sort -u)" = feat-1-side ] && [ ! -e "$WTD/feat-1-side" ]'
check "told to call the code-review skill, at high" 'cmp -s "$C/reviewer-2.prompt" "$(last_run_dir)/reviewers/2/prompt-claude.md" && grep -qF "\`skill: \"code-review\"\` and \`args: \"high\"\`" "$C/reviewer-2.prompt" && ! grep -q "Run no tests" "$C/reviewer-2.prompt"'
check "in pass 2 it can read the finding of pass 1 there" '[ ! -e "$C/reviewer-1.findings" ] && grep -q "^### F1 " "$C/reviewer-2.findings" && grep -qF ".factory-context/findings.md" "$C/reviewer-2.prompt"'
check "the author goes on in its own session" 'grep -q -- "--resume sess-fake" "$C/implementer-2.args"'
check "its calls are in run.json with their cost and transcript" '[ "$(rjq ".claude.calls | map(select(.role == \"reviewer\") | \"\(.session) \(.ok) \(.cost_usd) \(.transcript)\") | join(\"; \")")" = "sess-review true 0.25 reviewer-1.stream.jsonl.gz; sess-review true 0.25 reviewer-2.stream.jsonl.gz" ] && [ -s "$(last_run_dir)/reviewer-2.stream.jsonl.gz" ] && [ "$(rjq .claude.cost_usd)" = 1.5 ]'

# another_run : a new issue in the same world; LAST is the number of its call of the reviewer.
another_run() { local n; n="$(new_feature "Another $(calls reviewer)")"; go good "$n"; LAST="$(calls reviewer)"; }
echo 'REVIEWER_CLAUDE_LEVEL=low' >> "$ST/config.conf"; another_run
check "the level of the skill is a setting" 'accepted && grep -qF "args: \"low\"" "$C/reviewer-$LAST.prompt"'
echo 'VERIFY_MODEL=y' >> "$ST/config.conf"; says_in review-result-4 "Nothing to report: no rate limit, no quota."; another_run
check "the model of the verifier, when it has none of its own" 'grep -q -- "--model y" "$C/reviewer-$LAST.args"'
check "no valid result: failed, and what it says is no usage limit" 'accepted && [ "$(reviewed)" = "claude failed its result was not valid" ]'
echo 'REVIEWER_CLAUDE_MODEL=x' >> "$ST/config.conf"; another_run
check "its own model" 'accepted && grep -q -- "--model x" "$C/reviewer-$LAST.args" && grep -q -- "--model y" "$C/verifier-$(calls verifier).args"'
echo 'REVIEWER_TIMEOUT=2' >> "$ST/config.conf"; FAKE_SLEEP=20 FAKE_SLEEP_ROLE=reviewer another_run
check "it takes too long: ended, and the run goes on" 'accepted && [ "$(reviewed)" = "claude failed timed out after 2 s" ]'

with_claude "codex claude"; f important true null "" | result 1; f important true null "" | claude_result 1; go good
check "next to codex, each finds one: numbered in order, one turn answers both" 'accepted && [ "$(rjq ".findings | map(\"\(.id) \(.reviewer) \(.answer)\") | join(\"; \")")" = "F1 codex fixed; F2 claude fixed" ] && [ "$(calls implementer) $(calls codex) $(calls reviewer)" = "2 2 2" ]'
check "codex is asked as ever: read only, no tests" 'grep -q "Run no tests and no builds" "$(last_run_dir)/reviewers/1/prompt.md" && ! grep -q "code-review" "$(last_run_dir)/reviewers/1/prompt.md"'

# It may run code, and code leaves files behind.
with_claude "codex claude"; says_in reviewer-do 'echo x > stray.txt; echo "// changed" >> src/math.js; git add -A'; go good
check "what it writes voids no pass, and is not in the worktree of the run" 'accepted && [ "$(reviewed)" = "codex reviewed null; claude reviewed null" ] && [ "$(calls implementer)" = 1 ] && git fetch -q origin && ! git cat-file -e origin/factory/feat-1:stray.txt 2>/dev/null && ! git show origin/factory/feat-1:src/math.js | grep -q "// changed"'

# Code that it runs in its copy finds the worktree of the run next to it.
with_claude "codex claude"; f minor true null "" | result 1; f minor true null "" | claude_result 1; says_in reviewer-do 'echo x > "${PWD%-side}/stray.txt"'; go good
check "code that it runs changes the worktree of the run: codex is not blamed, and what claude found counts" 'accepted && [ "$(reviewed)" = "codex failed the worktree of the run changed during the pass; claude reviewed null" ] && [ "$(rjq ".findings | map(.reviewer) | join(\" \")")" = claude ] && git fetch -q origin && ! git cat-file -e origin/factory/feat-1:stray.txt 2>/dev/null'

with_claude "codex claude"; f important true null "" | result 1
echo "SETUP_CMD='case \$PWD in *-side) echo no network; exit 1 ;; esac'" >> "$ST/config.conf"; go good
check "its worktree cannot be set up: failed with the reason, and what codex found counts" 'accepted && [ "$(calls reviewer)" = 0 ] && [ "$(answers)" = "F1 fixed done" ] && [ "$(reviewed)" = "codex reviewed null; claude failed the setup of the side worktree failed (side-setup.log); codex reviewed null; claude failed the setup of the side worktree failed (side-setup.log)" ]'
check "what the setup said is kept" 'grep -q "no network" "$(last_run_dir)/reviewers/1/side-setup.log"'
with_claude claude; echo "SETUP_CMD='case \$PWD in *-side) exit 1 ;; esac'" >> "$ST/config.conf"; go good
check "without another reviewer: the pull request says that none read it, and the verifier is asked" 'accepted && [ "$(calls reviewer) $(calls verifier)" = "0 1" ] && section "Still open" | grep -qxF -- "- No reviewer read this change: \`claude\`: the setup of the side worktree failed (side-setup.log)."'

# The gates run before the reviewers: they leave a file in the context folder that cannot be read.
with_claude "codex claude"; f important true null "" | result 1
echo 'GATE_CMD_LINT="touch .factory-context/locked; chmod 000 .factory-context/locked"' >> "$ST/config.conf"; go good
check "the context folder cannot be copied: failed with the reason, and the run goes on" 'accepted && [ "$(calls reviewer)" = 0 ] && [ "$(answers)" = "F1 fixed done" ] && [ "$(rjq ".reviewers[1] | \"\(.name) \(.status) \(.reason)\"")" = "claude failed the context folder could not be copied to the side worktree (side-setup.log)" ] && grep -q EACCES "$(last_run_dir)/reviewers/1/side-setup.log"'

with_claude claude; jq -n '{mcpServers: {sentry: {command: "sentry-mcp"}}}' > "$CLAUDE_CONFIG_DIR/.claude.json"
factory-tools add-mcp mcp__sentry__get_issue >/dev/null 2>&1; factory-tools set-env AWS_PROFILE=readonly >/dev/null 2>&1; GH_TOKEN=gh-secret FAKE_DENY=WebFetch go good; RS="$(last_run_dir)/reviewer-settings.json"
check "it may run code and start agents, and not edit, commit or push" 'accepted && allows "$RS" "Bash(node:*)" Agent Skill && jq -e "[\"Edit\", \"Write\", \"Bash(git commit:*)\", \"Bash(git push:*)\"] - .permissions.deny == []" "$RS" >/dev/null'
check "of npm, pnpm, yarn and bun it may only run scripts and tests, and their installs are denied" 'jq -e "([.permissions.allow[] | select(test(\"^Bash.(npm|pnpm|yarn|bun)[^a-z]\"))] | sort) == ([\"npm\", \"pnpm\", \"yarn\", \"bun\"] | map(\"Bash(\(.) run:*)\", \"Bash(\(.) test:*)\") | sort) and [\"Bash(npm install:*)\", \"Bash(pnpm install:*)\", \"Bash(yarn install:*)\", \"Bash(bun install:*)\"] - .permissions.deny == []" "$RS" >/dev/null'
check "a granted tool and its environment are not for it, nor a token of GitHub" '! grep -q AWS_PROFILE "$C/reviewer-1.env" && grep -q AWS_PROFILE "$C/verifier-1.env" && ! grep -q mcp__ "$RS" && grep -q -- "--strict-mcp-config" "$C/reviewer-1.args" && ! grep -q -- "--mcp-config" "$C/reviewer-1.args" && ! grep -q "gh-secret" "$C/reviewer-1.env" && allows "$(last_run_dir)/verifier-settings.json" mcp__sentry__get_issue && grep -q -- "--mcp-config" "$C/verifier-1.args"'
check "a refused call names its settings file" 'grep -q "settings/reviewer\.json to .* and widen it)" <<<"$OUT"'
FACTORY_MANAGED_MCP="$ST/config.conf" another_run
check "an administrator's servers: no flag, which Claude Code would refuse" 'accepted && ! grep -q "mcp-config" "$C/reviewer-$LAST.args"'
printf '%s\n' '{"tool_name":"Bash","tool_input":{"command":"node -e 1"}}' '{"tool_name":"Bash","tool_input":{"command":"git stash"}}' '{"tool_name":"Write","tool_input":{"file_path":"src/x.js"}}' > "$C/guard-calls"; another_run
check "the guard lets it run code, and neither edit nor change the branch" '[ "$(tr "\n" " " < "$C/reviewer-$LAST.guard")" = "Bash 0 Bash 2 Write 2 " ]'

with_claude "codex claude"; f important true null "" | result 1; go review-limit
check "at its usage limit: the issue waits for the reset with its work saved" '[ "$RC" -eq 7 ] && [ "$(labels_of 1)" = "factory:ready-to-implement" ] && [ "$(rjq .reason_category)" = usage_limit ] && saved usage_limit && [ "$(calls verifier)" = 1 ]'
check "what codex found in that pass is kept" '[ "$(jq -r "map(\"\(.id) \(.reviewer)\") | join(\"; \")" "$(last_run_dir)/findings.json")" = "F1 codex" ] && [ "$(rjq ".findings | length")" = 1 ] && [ "$(reviewed)" = "codex reviewed null; claude failed Claude AI usage limit reached|1999999999" ]'

with_claude claude; echo 'MAX_COST_PER_RUN=0.6' >> "$ST/config.conf"; go good
check "its cost counts: over the budget after the pass, handed back" '[ "$RC" -eq 6 ] && [ "$(rjq .reason_category)" = budget_exceeded ] && [ "$(reviewed)" = "claude reviewed null" ] && saved budget_exceeded && [ "$(calls reviewer) $(calls verifier)" = "1 1" ]'

finish
