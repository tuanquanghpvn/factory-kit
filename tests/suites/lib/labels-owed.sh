# shellcheck shell=bash disable=SC2034,SC2120,SC2154
# What the suites labels-owed, labels-late share.
# GitHub refuses the label that ends a run: tried again, then kept for the loop or the next command, and only while the
# issue is still this run's.
export FACTORY_BATCH_POLL=0.3
refuse() { printf '%s\n' "$1" > "$FAKE_GH_DIR/refuse"; [ -z "${2:-}" ] || echo "$2" > "$FAKE_GH_DIR/refuse-times"; }   # PATTERN [TIMES]
allow() { rm -f "$FAKE_GH_DIR/refuse" "$FAKE_GH_DIR/refuse-times"; }
A() { echo "$ST/active/${1:-1}.json"; }
owes() { [ "$(labels_of "${2:-1}")" = factory:in-progress ] && [ "$(jq -r .owed.add "$(A "${2:-1}")")" = "$1" ]; }   # LABEL [N]
settled() { [ "$(labels_of "${2:-1}")" = "$1" ] && [ ! -e "$(A "${2:-1}")" ] && [ ! -e "$ST/bugs/${2:-1}.lock" ]; }     # LABEL [N]
# A check that has no slot for new work.
tick() { cp "$ST/config.conf" "$W/conf"; echo WATCH_MAX_ACTIVE=0 >> "$ST/config.conf"; "${B}factory-watch" tick >/dev/null 2>&1; mv "$W/conf" "$ST/config.conf"; }
swap_1() { gh issue edit 1 --remove-label "factory:$1" --add-label "factory:$2" >/dev/null; }
looped() { setup; echo WATCH=true >> "$ST/config.conf"; }
parks() { [ ! -e "$FAKE_GH_DIR/comments/1.md" ] && echo 0 || grep -c "factory-park:v1" "$FAKE_GH_DIR/comments/1.md"; }
taken() { swap_1 in-progress ready-to-implement; swap_1 ready-to-implement in-progress; }
