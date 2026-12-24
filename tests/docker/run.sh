#!/usr/bin/env bash
# The container for real: builds the image, runs tests inside it, and kills and stops a container that
# works, with the fake gh and claude. Needs Docker. What it makes is gone afterwards.
#   bash tests/docker/run.sh [SUITE...]     the suites to run inside (default: unit and loop-watched)
#   KEEP_IMAGE=1                            leave the image, to look into it
# shellcheck disable=SC2016,SC2034
set -uo pipefail
cd "$(dirname "$0")/../.." || exit 1
[ $# -gt 0 ] || set -- unit loop-watched

P="factory-kit-test-$$"; export FACTORY_IMAGE="$P"
SECRETS="$(mktemp -d)"
dc() { docker compose -p "$P" -f docker/compose.yaml -f tests/docker/compose.yaml "$@"; }
trap 'rm -rf "$SECRETS" "docker/$P.env" ".env.$P"; dc down -v --timeout 5 >/dev/null 2>&1; [ -n "${KEEP_IMAGE:-}" ] || docker image rm "$P" >/dev/null 2>&1' EXIT
PASS=0; FAIL=0
check() { if eval "$2"; then echo "  ok    $1"; PASS=$((PASS + 1)); else echo "  FAIL  $1"; FAIL=$((FAIL + 1)); fi; }
until_so() { local i; for i in $(seq 1 120); do eval "$1" && return 0; sleep 1; done; return 1; }
box() { dc exec -T factory bash -c "$1"; }
label() { [ "$(box "jq -r --argjson n $1 '.[] | select(.number == \$n).labels[].name' world/gh/issues.json" | grep -v feature)" = "factory:$2" ]; }
state() { docker inspect -f '{{.State.Health.Status}}' "$BOX"; }
working() { box "jq -e '.pid' /data/hub/repos/me__demo/active/$1.json" >/dev/null 2>&1 && box "ls world/claude/implementer-*.args" >/dev/null 2>&1; }

echo "== docker: the image"
echo secret > "docker/$P.env"; echo secret > ".env.$P"
docker build -q -f docker/Dockerfile -t "$P" . >/dev/null || exit 1
inside() { docker run --rm "$P" "$@"; }
check "not root, and no token in it" '[ "$(inside id -u)" != 0 ] && ! docker image inspect -f "{{.Config.Env}}" "$P" | grep -Ei "token|api_key" >/dev/null'
check "no env file of this checkout in it, only the example" '[ "$(inside bash -c "cd /opt/factory-kit && ls -A | grep -c ^.env; ls docker/*.env*" | tr "\n" " ")" = "0 docker/factory.env.example " ]'
check "the agents cannot write to the kit and the plugins" '[ -z "$(inside find /opt -writable -not -type l)" ] && ! inside bash -c "echo >> /opt/factory-kit/hooks/guard.sh" 2>/dev/null'
for s in "" "{" "[]"; do
  check "a settings file with '$s' in the volume: it warns, leaves it, and goes on" 'docker run --rm --entrypoint bash "$P" -c "printf %s \"\$1\" > /data/claude/settings.json; /opt/factory-kit/docker/entrypoint.sh echo went on; printf %s \"\$1\" | cmp - /data/claude/settings.json && echo same" - "$s" 2>&1 | tr "\n" " " | grep "empty or broken.* went on same" >/dev/null'
done
check "the plugin, superpowers and the tools are there" 'inside bash -c "command -v git gh claude ps flock tini && cd /tmp && git init -q r && cd r && git remote add origin https://github.com/me/demo.git && factory status --paths | jq -e .superpowers.found" >/dev/null'
check "Claude Code loads the plugin in the volume config" 'inside claude plugin list | grep "factory@factory-kit" >/dev/null'
docker run --rm -w /opt/factory-kit "$P" bash tests/run.sh --jobs 2 "$@" > "/tmp/$P.log" 2>&1; RC=$?
check "in the container: the suites $*" '[ "$RC" -eq 0 ]'; [ "$RC" -eq 0 ] || grep -v "^  ok" "/tmp/$P.log" | tail -n 60; rm -f "/tmp/$P.log"

echo "== docker: tokens as files"
echo not-a-gh-token > "$SECRETS/gh_token"; echo not-a-claude-token > "$SECRETS/claude_token"; chmod 644 "$SECRETS"/*; chmod 755 "$SECRETS"
sc() { FACTORY_SECRETS="$SECRETS" docker compose -p "$P-s" -f docker/compose.yaml -f docker/compose.secrets.yaml "$@"; }
sc up -d >/dev/null 2>&1; BOX="$(sc ps -q factory)"
loop_has() { sc exec -T factory bash -c 'cat "/proc/$(pgrep -o node)/environ"' | tr '\0' '\n' | grep -x "$1" >/dev/null; }
shell_has() { sc exec -T factory bash -ic 'env' 2>/dev/null | grep -x "$1" >/dev/null; }
check "the loop and a shell have them" 'until_so "loop_has CLAUDE_CODE_OAUTH_TOKEN=not-a-claude-token" && loop_has GH_TOKEN=not-a-gh-token && shell_has GH_TOKEN=not-a-gh-token'
check "docker inspect shows none" '[ -n "$BOX" ] && ! docker inspect "$BOX" | grep not-a- >/dev/null'
sc down -v --timeout 20 >/dev/null 2>&1

echo "== docker: a container that works"
dc run --rm -T --no-deps factory bash /opt/factory-kit/tests/docker/world.sh >/dev/null 2>&1
dc up -d >/dev/null 2>&1; BOX="$(dc ps -q factory)"
check "it starts the loop by itself, and an agent works" 'until_so "working 1" && label 1 in-progress'
check "healthy" 'until_so "[ \"\$(state)\" = healthy ]"'
check "a second container on the same volumes is refused" '! dc run --rm -T --no-deps factory loop > "/tmp/$P.txt" 2>&1 && grep -q "another container works" "/tmp/$P.txt"'; rm -f "/tmp/$P.txt"
check "whatever it runs, and the first one's work goes on" '! dc run --rm -T --no-deps factory true >/dev/null 2>&1 && working 1 && label 1 in-progress'

PIDS="$(box "jq .pid /data/hub/repos/me__demo/active/1.json; cat /data/hub/repos/me__demo/loop-runner/pid /data/hub/repos/me__demo/batch/worker.lock/pid")"
docker kill "$BOX" >/dev/null; docker run --rm --volumes-from "$BOX" "$P" bash -c 'touch world/claude/go; rm -rf world/gh/.lock; ls /data/hub/repos/me__demo/active/1.json /data/hub/repos/me__demo/batch/worker.lock/pid' >/dev/null
LEFT=$?; docker start "$BOX" >/dev/null
check "killed in the middle of a run, and started again: the issue is handed back" '[ "$LEFT" -eq 0 ] && until_so "label 1 needs-info" && box "grep -q \"The run was killed\" world/gh/comments/1.md"'
check "no lock of before stands in the way: the other issue becomes a pull request" 'until_so "label 2 awaiting-review"'
USED=0; for p in $PIDS; do box "kill -0 $p" 2>/dev/null && USED=$((USED + 1)); done; echo "        (of its $(wc -w <<<"$PIDS" | tr -d ' ') process ids $USED are in use again)"
check "healthy again" 'until_so "[ \"\$(state)\" = healthy ]"'

echo "== docker: checks that stop, and a stop"
box 'echo WATCH_STALE_AFTER=1 >> /data/hub/config.conf; kill -STOP "$(cat /data/hub/repos/me__demo/loop-runner/pid)"'
check "the loop hangs: unhealthy, and told once" 'until_so "[ \"\$(state)\" = unhealthy ]" && sleep 12 && [ "$(box "grep -c \"loop has stopped\" /data/hub/repos/me__demo/news.jsonl")" = 1 ]'
box 'sed -i /WATCH_STALE_AFTER/d /data/hub/config.conf; kill -CONT "$(cat /data/hub/repos/me__demo/loop-runner/pid)"'
check "it goes on: healthy" 'until_so "[ \"\$(state)\" = healthy ]"'
box 'rm world/claude/go world/claude/implementer*; cd world/repo && gh issue edit 1 --remove-label factory:needs-info --add-label factory:in-progress && FACTORY_REPO="$PWD" factory release 1 --yes' >/dev/null 2>&1
check "released: an agent works on it again" 'until_so "working 1"'
START="$(date +%s)"; dc stop >/dev/null 2>&1; TOOK=$(( $(date +%s) - START ))
SAVED="$(docker run --rm --volumes-from "$BOX" "$P" bash -c 'ls /data/hub/repos/me__demo/parked/1/state.env; jq -r ".[0].labels[].name" world/gh/issues.json')"
check "docker compose stop: handed back with its work saved, in time ($TOOK s)" 'grep -q state.env <<<"$SAVED" && grep -q needs-info <<<"$SAVED" && [ "$TOOK" -lt 100 ]'

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
