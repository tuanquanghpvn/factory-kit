# shellcheck shell=bash disable=SC2034,SC2120,SC2154
# What the suites steward-people, steward-loop share.
rj() { jq -r "$1" "$(last_run_dir)/run.json"; }
AR=factory:awaiting-review
called_off() { [ "$RC" -eq 0 ] && [ "$(rj .outcome)" = called_off ] && [ "$(labels_of 1)" = "$AR" ] && [ ! -d "$(rj .worktree)" ]; }
