#!/usr/bin/env bash
# The factory in a container with an engine of its own (docker/compose.engine.yaml), and a run of it in a
# container there, with the fake gh and claude. What it makes is gone afterwards.
#   bash tests/docker/engine.sh
# shellcheck disable=SC2016,SC2034
set -uo pipefail
cd "$(dirname "$0")/../.." || exit 1
P="fkrun-engine-$$"; export FACTORY_IMAGE="$P" FACTORY_ENGINE_IMAGE="$P-factory"
dc() { docker compose -p "$P" -f docker/compose.yaml -f docker/compose.engine.yaml -f tests/docker/compose.yaml "$@"; }
trap 'dc down -v --timeout 5 > /dev/null 2>&1; docker image rm -f "$P-factory" "$P-agent" "$P" > /dev/null 2>&1' EXIT
PASS=0; FAIL=0
check() { if eval "$2"; then echo "  ok    $1"; PASS=$((PASS + 1)); else echo "  FAIL  $1"; FAIL=$((FAIL + 1)); fi; }
in_factory() { dc run --rm -T -e CLAUDE_CODE_OAUTH_TOKEN=fake factory "$@"; }

echo "== docker: the factory in a container, each run in one of a separate engine"
docker build -q -f docker/Dockerfile -t "$P" . > /dev/null || exit 1
docker build -q -f tests/docker/fkrun/Dockerfile -t "$P-agent" . > /dev/null || exit 1
dc build -q factory || exit 1
dc up -d --wait engine > /dev/null 2>&1
docker save "$P-agent" | in_factory docker load > /dev/null
OUT="$(in_factory bash -c '
  export TMPDIR=/data/worktrees HUB_OVERRIDE=/data/hub; . /opt/factory-kit/tests/lib.sh; setup
  printf "%s\n" RUN_IN=container RUN_IMAGE="$1" RUN_MEMORY=1g >> "$ST/config.conf"
  run good 1; echo "$OUT"; echo "exit $RC $(labels_of 1)"; echo "left $(docker ps -aq | wc -l)"' - "$P-agent" 2>&1)"
check "a draft pull request, by a run in a container of that engine" 'grep -q "exit 0 factory:awaiting-review" <<< "$OUT" && grep -q "container fkrun-" <<< "$OUT"' || true
grep -q "exit 0" <<< "$OUT" || tail -n 30 <<< "$OUT"
check "nothing of the run is left in it" 'grep -Eq "^left +0$" <<< "$OUT"'
ENGINE="$(dc ps -q engine)"
check "neither of the two has the socket of this machine, or a port" '! docker inspect "$ENGINE" | grep -q "\"Source\": \"[^\"]*docker.sock" && [ "$(docker inspect -f "{{len .HostConfig.PortBindings}}" "$ENGINE")" = 0 ] && ! dc config | grep -q "source: .*docker.sock"'
printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
