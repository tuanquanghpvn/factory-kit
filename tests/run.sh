#!/usr/bin/env bash
# Runs the end-to-end tests: the suites in tests/suites, several at a time.
#   bash tests/run.sh                   all of them: before a release. One such run at a time on a machine,
#                                       the next one waits for it (its lock: $FACTORY_TESTS_LOCK)
#   bash tests/run.sh bugs watch        only these
#   bash tests/run.sh --changed [REF]   what a change needs, in less than five minutes: the files that differ
#                                       from REF (default: origin/main), also those not committed yet, and
#                                       the suites whose "# covers:" names them. It says what it left out
#   bash tests/run.sh --jobs 1          one at a time, shown while it runs (default: one for
#                                       every two cores)
#   bash tests/run.sh --shard 2/4       the second of four parts of about the same length
#   bash tests/run.sh --list            the names only (also with --shard)
# Each suite starts with "# weight: N", about the seconds it takes; CI's parts
# and the order come from it.
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
die() { echo "tests/run.sh: $*" >&2; exit 2; }

# --one OUT SUITE : how run.sh starts a suite through xargs. A suite's output is shown in one
# piece when it ends, so that suites at the same time do not mix.
if [ "${1:-}" = --one ]; then
  OUT="$2"; n="$3"; t="$(date +%s)"
  if [ -e "$OUT/live" ]; then bash "$HERE/suites/$n.sh" 2>&1 | tee "$OUT/$n.log"
  else bash "$HERE/suites/$n.sh" > "$OUT/$n.log" 2>&1; fi
  until (set -C; : > "$OUT/.print") 2>/dev/null; do sleep 0.1; done   # not mkdir: see tests/fake/gh
  [ -e "$OUT/live" ] || { printf '\n#### %s\n' "$n"; cat "$OUT/$n.log"; }
  printf -- '---- %s: %s s\n' "$n" "$(( $(date +%s) - t ))"
  rm -f "$OUT/.print"
  exit 0   # the log says how it went
fi

JOBS=""; SHARD=1/1; LIST=0; NAMES=""; CHANGED=""; NOTES=""
while [ $# -gt 0 ]; do
  case "$1" in
    --jobs) JOBS="${2:-}"; case "$JOBS" in ''|0|*[!0-9]*) die "--jobs needs a number" ;; esac; shift 2 ;;
    --shard) SHARD="${2:-}"; [[ "$SHARD" =~ ^[1-9][0-9]*/[1-9][0-9]*$ ]] && [ "${SHARD%/*}" -le "${SHARD#*/}" ] || die "--shard needs PART/PARTS, such as 2/4"; shift 2 ;;
    --list) LIST=1; shift ;;
    --changed) CHANGED=origin/main; shift; case "${1:-}" in ''|-*) ;; *) CHANGED="$1"; shift ;; esac ;;
    -*) die "unknown option: $1" ;;
    *) [ -f "$HERE/suites/$1.sh" ] || die "no suite $1 in tests/suites"; NAMES="$NAMES $1"; shift ;;
  esac
done
if [ -z "$JOBS" ]; then
  JOBS=$(( $(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 2) / 2 )); [ "$JOBS" -ge 1 ] || JOBS=1
fi
if [ -n "$CHANGED" ]; then
  [ -z "$NAMES" ] && [ "$SHARD" = 1/1 ] || die "--changed goes with neither --shard nor the names of suites"
  ROOT="$(cd "$HERE/.." && pwd)"
  BASE="$(git -C "$ROOT" merge-base "$CHANGED" HEAD 2>/dev/null)" || die "no commit $CHANGED that this branch comes from: name another one (--changed REF)"
  PICKED="$({ git -C "$ROOT" diff --name-only -z --no-renames "$BASE" && git -C "$ROOT" ls-files -z --others --exclude-standard; } | node --disable-warning=ExperimentalWarning "$HERE/unit/pick.ts" "$JOBS")" \
    && [ -n "$PICKED" ] || die "could not tell what the change needs"
  [ "$PICKED" != nothing ] || { echo "nothing changed since $CHANGED"; exit 0; }
  NAMES="$(sed -n 's/^run //p' <<<"$PICKED")"
  LEFT="$(sed -n 's/^left //p' <<<"$PICKED" | tr '\n' ' ')"
  NOTES="$(sed -n 's/^uncovered /no suite covers /p' <<<"$PICKED"
    [ -z "$LEFT" ] || printf 'not run, for lack of time: %s\n  bash tests/run.sh %s\n' "${LEFT% }" "${LEFT% }")"
fi
WHOLE=0; [ -n "$NAMES" ] || [ "$SHARD" != 1/1 ] || WHOLE=1
[ -n "$NAMES" ] || for f in "$HERE"/suites/*.sh; do n="${f##*/}"; NAMES="$NAMES ${n%.sh}"; done

# The longest first, each to the part that is the shortest so far.
NAMES="$(for n in $NAMES; do
    w="$(sed -n 's/^# weight: \([0-9][0-9]*\)$/\1/p' "$HERE/suites/$n.sh")"; echo "${w:-60} $n"
  done | sort -k1,1nr -k2,2 | awk -v part="${SHARD%/*}" -v parts="${SHARD#*/}" '
    { m = 1; for (k = 2; k <= parts; k++) if (load[k] + 0 < load[m] + 0) m = k
      load[m] += $1; if (m == part) print $2 }')"
[ -n "$NAMES" ] || die "nothing to run in part $SHARD"
if [ "$LIST" -eq 1 ]; then printf '%s\n' "$NAMES"; [ -z "$NOTES" ] || printf '%s\n' "$NOTES" >&2; exit 0; fi

# Two whole runs at once, such as from two worktrees, only slow each other until tests that measure time fail.
# The system drops the lock when this process is gone, however it ends. Without perl or the file: no waiting.
LOCK="${FACTORY_TESTS_LOCK:-/tmp/factory-kit-tests-$(id -u).lock}"
if [ "$WHOLE" -eq 1 ] && (: >> "$LOCK") 2>/dev/null && exec 9>> "$LOCK"; then
  perl -MFcntl=:flock -e 'open my $f, ">>&=9" or exit; exit if flock $f, LOCK_EX | LOCK_NB; $| = 1;
    print "another whole run is going on on this machine: waiting for it to end\n"; flock $f, LOCK_EX' 2>/dev/null
fi

OUT="$(mktemp -d)"; trap 'rm -rf "$OUT"' EXIT
[ "$JOBS" -gt 1 ] || : > "$OUT/live"
start="$(date +%s)"
printf '%s\n' "$NAMES" | xargs -P "$JOBS" -n 1 bash "$HERE/run.sh" --one "$OUT" 9>&-   # what a suite leaves running does not keep the lock

PASS=0; FAIL=0; BROKEN=0; printf '\n'
for n in $NAMES; do
  grep -h '^  FAIL ' "$OUT/$n.log" 2>/dev/null | sed "s/^  FAIL /  FAIL  $n:/"
  sum="$(tail -n 1 "$OUT/$n.log" 2>/dev/null)"
  if [[ "$sum" =~ ^([0-9]+)\ passed,\ ([0-9]+)\ failed$ ]]; then
    PASS=$((PASS + BASH_REMATCH[1])); FAIL=$((FAIL + BASH_REMATCH[2]))
  else echo "  FAIL  $n: did not finish"; BROKEN=$((BROKEN + 1)); fi
done
printf '%d passed, %d failed' "$PASS" "$FAIL"
[ "$BROKEN" -eq 0 ] || printf ', %d suite(s) did not finish' "$BROKEN"
printf ' (%d s, %d at a time)\n' "$(( $(date +%s) - start ))" "$JOBS"
[ -z "$NOTES" ] || printf '%s\n' "$NOTES"
[ "$FAIL" -eq 0 ] && [ "$BROKEN" -eq 0 ]
