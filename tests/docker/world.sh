#!/usr/bin/env bash
# Inside a container of tests/docker/run.sh: a repository with two ready issues in the volumes, with the
# loop on. The fake GitHub and the fake Claude keep what they know in /data/repos/world.
# shellcheck disable=SC2154
# shellcheck source=../lib.sh
export TMPDIR=/data/repos HUB_OVERRIDE=/data/hub
. "$(dirname "$0")/../lib.sh"
setup
ln -s "$W" /data/repos/world
echo WATCH=true >> "$ST/config.conf"
echo WATCH_INTERVAL=60 >> /data/hub/config.conf
new_feature two
