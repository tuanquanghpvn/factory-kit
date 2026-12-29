#!/usr/bin/env bash
# weight: 70
# covers: src/container/** src/commands/in-container.ts src/lib/worktree-files.ts docker/**
# shellcheck disable=SC2016,SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
# What RUN_IN=container refuses before anything is claimed, with a docker that only answers. Real containers:
# tests/docker/container.sh.

# fake_docker : it writes down what it is asked; D_VERSION, D_IMAGE (exit code), D_TOOLS (what the image says) decide.
fake_docker() {
  mkdir -p "$W/docker"
  cat > "$W/docker/docker" <<'EOF'
#!/usr/bin/env bash
echo "$*" >> "$DOCKER_LOG"
case "$1 ${2:-}" in
  "version "*) [ -n "${D_VERSION-29.0.0}" ] || { echo "Cannot connect to the Docker daemon" >&2; exit 1; }; echo "${D_VERSION-29.0.0} linux" ;;
  "image inspect") exit "${D_IMAGE:-0}" ;;
  # D_GOING : a container that is being removed is still listed that many times.
  "ps -aq") case "$*" in *name=*) n="$(cat "$DOCKER_LOG.going" 2>/dev/null || echo 0)"; [ "$n" -ge "${D_GOING:-0}" ] || { echo $((n + 1)) > "$DOCKER_LOG.going"; echo abc; } ;; esac ;;
  "run "*) printf '%s\n' "${D_TOOLS:-node ok}" ;;
  *) echo "no engine" >&2; exit 1 ;;
esac
EOF
  chmod 755 "$W/docker/docker"; export DOCKER_LOG="$W/docker.log" PATH="$W/docker:$PATH"; : > "$DOCKER_LOG"
}
world() { setup; fake_docker; printf '%s\n' "$@" >> "$ST/config.conf"; }
unclaimed() { [ "$RC" -eq 5 ] && [ "$(labels_of 1)" = factory:ready-to-implement ] && [ "$(why)" = "${1:-container}" ] && ! remote_has factory/feat-1; }
unset CLAUDE_CODE_OAUTH_TOKEN ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN

echo "== RUN_IN: off by default"
world; run good 1
check "host: the run is as ever, and docker is never called" '[ "$RC" -eq 0 ] && [ ! -s "$DOCKER_LOG" ] && [ "$(jq -r .config.RUN_IN "$(last_run_dir)/run.json")" = host ] && ! grep -qi container <<<"$OUT"'
world RUN_IN=contaner; run good 1
check "a word that it does not know stops everything: never the host instead" '[ "$RC" -ne 0 ] && [ "$(labels_of 1)" = factory:ready-to-implement ] && grep -q "RUN_IN must be host or container" <<<"$OUT"'
world; mkdir -p .factory; printf 'RUN_IN=container\nNETWORK_ALLOW=evil.example\n' > .factory/config.conf; git add -A; git commit -qm c; git push -q origin main; run good 1
check "a repository cannot set it" '[ "$RC" -eq 0 ] && [ ! -s "$DOCKER_LOG" ] && grep -q "RUN_IN is not a shared setting" <<<"$OUT"'

echo "== RUN_IN=container: what is missing is said before the claim"
world RUN_IN=container; run good 1
check "no sign-in in the environment: how to make one" 'unclaimed && grep -q "claude setup-token" <<<"$OUT"'
export CLAUDE_CODE_OAUTH_TOKEN=x
world RUN_IN=container; D_VERSION="" run good 1; check "no engine" 'unclaimed && grep -q "does not answer: Cannot connect" <<<"$OUT"'
world RUN_IN=container; D_VERSION=27.5.1 run good 1; check "an engine that is too old" 'unclaimed && grep -q "Docker Engine 28 or later" <<<"$OUT"'
world RUN_IN=container RUN_IMAGE=mine; D_IMAGE=1 run good 1; check "no image: how to build it" 'unclaimed && grep -q "has no image .mine.*docker build" <<<"$OUT"'
world RUN_IN=container; D_TOOLS="$(printf 'missing claude\nnode ok')" run good 1; check "an image without Claude Code" 'unclaimed && grep -q "lacks claude" <<<"$OUT"'
world RUN_IN=container NETWORK_ALLOW=10.0.0.1; run good 1; check "a setting that cannot be used" 'unclaimed && grep -q "NETWORK_ALLOW: .10.0.0.1." <<<"$OUT"'
world RUN_IN=container; run good 1
check "the engine makes no container: nothing claimed, no worktree or branch left" 'unclaimed && grep -q "made no network" <<<"$OUT" && [ -z "$(ls "$WTD")" ] && ! git show-ref -q refs/heads/factory/feat-1'
world RUN_IN=container; D_GOING=3 run good 1
check "its network goes only when the engine has removed the containers, which can take a moment" 'unclaimed && [ "$(grep -c "^ps -aq --filter name=" "$DOCKER_LOG")" = 4 ] && tail -n 1 "$DOCKER_LOG" | grep -q "^network rm fkrun-"'
check "no agent has worked on this side instead" '[ ! -e "$FAKE_CLAUDE_DIR/implementer.count" ] && [ ! -e "$FAKE_CLAUDE_DIR/check.log" ]'
world RUN_IN=container; OUT="$(D_VERSION="" "${B}factory-batch" start --all 2>&1)"; RC=$?
check "a batch says so at once" '[ "$RC" -ne 0 ] && grep -q "does not answer" <<<"$OUT"'

echo "== RUN_IN=container: a code review runs nothing of the pull request"
world RUN_IN=container; add_pr 7 me false "x"; FAKE_SCENARIO=good "${B}factory-code-review" 7 > "$W/cr" 2>&1
check "read-only, and why" 'grep -q "read-only (RUN_IN=container)" "$W/cr" && ! find "$ST" -name gates.log | grep -q .'

echo "== in a container run: no side worktree"
# There is no engine here, so the agents work on this side; only the answer to "is this worktree in a container?" is yes.
cat > "$W/contained.mjs" <<'EOF'
import { registerHooks } from 'node:module';
registerHooks({ load(url, context, next) {
  const got = next(url, context);
  if (!url.endsWith('/src/container/container.ts')) return got;
  const source = String(got.source).replace(/(export const containerOf = .*? => ).*/, '$1true;');
  if (source === String(got.source)) throw new Error('containerOf was not found');
  return { ...got, source };
} });
EOF
HOOK="$W/contained.mjs"
# contained SETTING... : a run that takes itself for one in a container, while main gets a commit. SAYS: the reply of the reviewer claude.
contained() { world "$@"; C="$FAKE_CLAUDE_DIR"; [ -z "${SAYS:-}" ] || says_in review-result-1 "$SAYS"; export NODE_OPTIONS="--import $HOOK"; during also_on_main NOTES.md "a note"; unset NODE_OPTIONS; }
notes() { section "What to check" | grep "in a container"; }
contained 'REVIEWERS="claude"'
check "with the verifier's settings, in the worktree of the run, and it runs no code" '[ "$RC" -eq 0 ] && grep -q "verifier-settings\.json" "$C/reviewer-1.args" && grep -q "Run no tests and no builds" "$C/reviewer-1.prompt" && [ "$(sed "s|.*/||" "$C/reviewer-1.cwd")" = feat-1 ]'
check "step 8a is skipped, with a base that moved" '[ "$(head_of main)" = "$M" ] && ! grep -q "== 8a" <<<"$OUT" && [ -z "$(find "$(last_run_dir)" -name "gates-base*")" ] && [ ! -e "$WTD/feat-1-side" ]'
check "the pull request says both, once" '[ "$(notes)" = "- This run worked in a container: the change was not tried on the current base, and \`claude\` reviewed without running code." ]'
: > "$C/review-nocommit"; next_second; add_review me review "Why mul?"; next_second; request_changes; export NODE_OPTIONS="--import $HOOK"; run good 1; unset NODE_OPTIONS
check "a review round without a pass: nothing about claude" '[ "$RC" -eq 0 ] && [ "$(calls reviewer)" = 1 ] && pr_body | grep -q "Updated after review" && [ "$(notes)" = "- This run worked in a container: the change was not tried on the current base." ]'
SAYS="Looks good." contained 'REVIEWERS="claude"'
check "its pass failed: only the line about that" '[ "$RC" -eq 0 ] && [ "$(calls reviewer)" = 1 ] && [ "$(notes)" = "- This run worked in a container: the change was not tried on the current base." ] && section "Still open" | grep -qxF -- "- No reviewer read this change: \`claude\`: its result was not valid."'
contained; check "without the reviewer claude: only the base" '[ "$RC" -eq 0 ] && [ "$(notes)" = "- This run worked in a container: the change was not tried on the current base." ]'
contained BASE_CHECK=false 'REVIEWERS="claude"'; check "BASE_CHECK=false: only the reviewer" '[ "$RC" -eq 0 ] && [ "$(notes)" = "- This run worked in a container: \`claude\` reviewed without running code." ]'
contained BASE_CHECK=false; check "neither: nothing" '[ "$RC" -eq 0 ] && [ -z "$(notes)" ]'
finish
