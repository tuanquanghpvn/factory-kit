# shellcheck shell=bash
# shellcheck disable=SC2034  # variables here are used by the scripts that source this file
# What a hand-back leaves behind so the same work can continue: the agent's question and
# the saved state. Sourced at the end of common.sh, never executed.
#
#   <data>/parked/N/state.env            a feature, or a bug's fix
#   <data>/bugs/N/investigation.env      a bug's investigation
# with question.md, reason.md and summary.md next to either. Bash 3.2 compatible, like common.sh.

# Around the question in the hand-back comment.
QUESTION_REGION_BEGIN='<!-- factory-question:begin -->'
QUESTION_REGION_END='<!-- factory-question:end -->'

# save_env FILE KEY=VALUE... : writes KEY=VALUE lines to be read back with `.`; the file
# is never there half written.
save_env() {
  local out="$1" kv; shift
  mkdir -p "$(dirname "$out")" || return 1
  for kv in "$@"; do printf '%s=%q\n' "${kv%%=*}" "${kv#*=}"; done > "$out.tmp" && mv -f "$out.tmp" "$out"
}

# resume_env N : the saved state of issue N, or 1 when there is none.
resume_env() {
  local st f; st="$(factory_state_dir)"
  for f in "$st/parked/$1/state.env" "$st/bugs/$1/investigation.env"; do
    if [ -f "$f" ]; then printf '%s\n' "$f"; return 0; fi
  done
  return 1
}

# with_saved_work < numbers : those of them that have saved state on this machine.
with_saved_work() {
  local n
  while IFS= read -r n; do
    if [ -n "$n" ] && resume_env "$n" >/dev/null; then printf '%s\n' "$n"; fi
  done
}

# saved_with_label LABEL : the open issues with LABEL and saved state on this machine, oldest
# first. Without any saved state GitHub is not asked.
saved_with_label() {
  local st f; st="$(factory_state_dir)"
  for f in "$st"/parked/*/state.env "$st"/bugs/*/investigation.env; do
    [ -f "$f" ] || continue
    gh_issue_numbers_with_label "$1" | with_saved_work
    return
  done
}

# The lock of issue N is the folder bugs/N.lock, with the process id of its run in `pid`. An
# older version wrote no pid.
# lock_abandoned LOCK : its run is gone, and so is every process it started (the agent works
# on in the run's process group when only the run was killed). Not so without a readable
# pid, or when the pid now belongs to another process: what is not known is in use.
lock_abandoned() {
  local pid; pid="$(cat "$1/pid" 2>/dev/null)" || return 1
  case "$pid" in ''|0*|*[!0-9]*) return 1 ;; esac
  ! pid_running "$pid" && ! kill -0 "$pid" 2>/dev/null && ! kill -0 -- "-$pid" 2>/dev/null
}

# claim_issue_lock LOCK TAKE_OVER : takes the lock for this process; with TAKE_OVER=1 also an
# abandoned one. Only through with_lock: of several runs that find the same abandoned lock
# one gets it, and the others then see a live process in it.
claim_issue_lock() {
  if ! mkdir "$1" 2>/dev/null; then
    [ "$2" -eq 1 ] && lock_abandoned "$1" || return 1
    log "taking over $1 from process $(cat "$1/pid"), which is gone"
  fi
  # One that does not say whose it is would never be taken over.
  { echo "$$" > "$1/pid.tmp" && mv -f "$1/pid.tmp" "$1/pid"; } || { rm -rf "$1"; return 1; }
}

# not_locked < numbers : those of them that a run with saved work can take now.
not_locked() {
  local n l
  while IFS= read -r n; do
    l="$(factory_state_dir)/bugs/$n.lock"
    if [ ! -e "$l" ] || lock_abandoned "$l"; then printf '%s\n' "$n"; fi
  done
}

# resumable_ready : the issues whose saved work continues with the next run.
# open_questions : those that wait for the human first.
resumable_ready() { saved_with_label "$LABEL_READY" | not_locked; }
open_questions() { saved_with_label "$LABEL_NEEDS_INFO"; }

# decisions_waiting : how many decisions wait for the human, the number MAX_REVIEW limits:
# draft PRs, root causes and open questions.
decisions_waiting() {
  local q; q="$(open_questions | grep -c . || true)"
  echo $(( $(gh_count_label "$LABEL_REVIEW") + $(gh_count_label "$LABEL_FIX_REVIEW") + q ))
}

# drop_parked N : forgets the saved state of a feature or a fix.
drop_parked() { rm -rf "$(factory_state_dir)/parked/${1:?}"; }

# worktree_print DIR : one hash of everything uncommitted in DIR: the diff against HEAD, and
# path and content of each untracked file that is not ignored. A clean tree gives the hash
# of empty input. The options keep it apart from the user's git config and object count.
# It decides whether work may be resumed: whatever cannot be read returns 1 and prints
# nothing, with each status checked here (set -e is off under `||` and `if`).
worktree_print() {
  local tmp f h="" rc=0
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/factory-print.XXXXXX")" || return 1
  git -C "$1" diff --binary --full-index --no-color --no-ext-diff --no-textconv HEAD > "$tmp/print" || rc=1
  LC_ALL=C git -C "$1" ls-files -z --others --exclude-standard > "$tmp/new" 2> "$tmp/err" || rc=1
  # For a folder it cannot open, git only warns, and leaves its files out.
  if grep -q 'could not open directory' "$tmp/err"; then rc=1; fi
  cat "$tmp/err" >&2
  while [ "$rc" -eq 0 ] && IFS= read -r -d '' f; do
    if [ -L "$1/$f" ]; then h="$(readlink "$1/$f")" || rc=1
    elif [ -f "$1/$f" ]; then h="$(sha256_stdin < "$1/$f")" || rc=1
    else h="-"; fi
    [ -n "$h" ] || rc=1
    printf '%s %s\n' "$f" "$h" >> "$tmp/print" || rc=1
  done < "$tmp/new"
  if [ "$rc" -eq 0 ]; then h="$(sha256_stdin < "$tmp/print")" || rc=1; [ -n "$h" ] || rc=1; fi
  rm -rf "$tmp"
  [ "$rc" -eq 0 ] || return 1
  printf '%s\n' "$h"
}

# question_block < reply : the last complete question block, without its markers.
question_block() {
  perl -0777 -ne 'my @b = /^FACTORY_QUESTION: begin[ \t]*\r?\n(.*?)^FACTORY_QUESTION: end[ \t]*\r?$/msg; print $b[-1] if @b' || true
}

# without_question < reply : the reply with every question block taken out.
without_question() {
  perl -0777 -pe 's/^FACTORY_QUESTION: begin[ \t]*\r?\n.*?^FACTORY_QUESTION: end[ \t]*\r?(\n|\z)//msg' || true
}

# The jq side of reading a hand-back's questions and answers from an issue: who counts, and
# the question between the markers of a hand-back comment (null without one).
# shellcheck disable=SC2016  # a jq program
JQ_ANSWERS="$JQ_FACTORY_COMMENT"'
def by: .author.login // "";
def from_human: by as $a | $ok | split(" ") | index($a) != null;
def from_factory: factory_park and (from_human or (by != "" and by == $me));
def region: (.body // "") | split("\n") | map(rtrimstr("\r")) | . as $l
  | (rindex([$b])) as $s
  | if $s == null then null else $l[$s + 1:] | .[:(index([$e]) // length)] | join("\n") end;
'

# handback_at ISSUE_JSON RUN : GitHub's time of the comment with which RUN handed back; empty
# without one.
handback_at() {
  jq -r --arg run "$2" --arg ok "$ALLOWED_AUTHORS" --arg me "${ME:-}" \
     --arg b "$QUESTION_REGION_BEGIN" --arg e "$QUESTION_REGION_END" "$JQ_ANSWERS"'
    [.comments // [] | .[] | select($run != "" and from_factory and (.body | contains($run))) | .createdAt] | min // ""' "$1"
}

# answers_from ISSUE_JSON RUN AT : the time from which comments answer RUN, which was handed
# back at AT: the earlier of AT (this Mac's clock) and GitHub's time of RUN's hand-back.
answers_from() {
  local at
  at="$(handback_at "$1" "$2")" || return 1
  if [ -n "$at" ] && [ "$at" \< "$3" ]; then printf '%s\n' "$at"; else printf '%s\n' "$3"; fi
}

# issue_answers ISSUE_JSON RUN AT [TO] : what the factory asked since RUN was handed back at
# AT and what people in ALLOWED_AUTHORS wrote, up to TO, oldest first: a JSON array of
# {kind: "question"|"answer", at, by, body}. An answer that opens with the question before
# it, quoted (a "<!--" in it may be escaped), loses that quote; nothing else of it changes.
issue_answers() {
  local from
  from="$(answers_from "$1" "$2" "$3")" || return 1
  jq -c --arg from "$from" --arg to "${4:-}" --arg ok "$ALLOWED_AUTHORS" --arg me "${ME:-}" \
     --arg b "$QUESTION_REGION_BEGIN" --arg e "$QUESTION_REGION_END" "$JQ_ANSWERS"'
    def bare: map(sub("\\s+$"; "") | gsub("<!--"; "&lt;!--"));
    def without_quote($q): split("\n") as $l | ($q | split("\n")) as $ql | $l[:($ql | length)] as $top
      | if ($top | all(startswith(">"))) and ($top | map(sub("^> ?"; "")) | bare) == ($ql | bare)
        then $l[($ql | length):] | join("\n") | sub("^([ \\t\\r]*\\n)+"; "") else . end;
    [.comments // [] | to_entries | sort_by(.value.createdAt, .key) | .[].value
     | select(.createdAt >= $from and ($to == "" or .createdAt <= $to))
     | if factory_comment then select(from_factory) | {kind: "question", at: .createdAt, by: by, body: region} | select(.body != null)
       else select(from_human) | {kind: "answer", at: .createdAt, by: by, body: (.body // "")} end]
    | reduce .[] as $c ({asked: null, out: []};
        if $c.kind == "question" then .asked = $c.body | .out += [$c]
        else .asked as $q | .out += [$c | if $q == null then . else .body |= without_quote($q) end] end)
    | .out | map(select(.kind == "question" or (.body | test("\\S"))))' "$1"
}

# answers_md < array of issue_answers : the same as markdown, for an agent. A question is
# agent text: quoted, so nothing in it can pass for an answer.
answers_md() {
  jq -r '
    "# Questions of the factory and answers of the human, from the issue, oldest first\n\n"
    + (map(if .kind == "question" then "## The factory asked, \(.at)\n\n" + (.body | split("\n") | map("> " + .) | join("\n"))
           else "## @\(.by) answered, \(.at)\n\n\(.body)" end) | join("\n\n"))
    + (if any(.kind == "answer") then "" else "\n\nNo answer was written on the issue: continue the work." end)'
}

# answers_pr ISSUE < array of issue_answers : the same for the pull request, each answer after
# the question it follows. Each text is in a code fence longer than any in it: nothing in it
# can pass for a part of the description, break it or close an issue. At most about 20000
# characters, since GitHub limits a description; the last line then says where the rest is.
answers_pr() {
  jq -r --arg n "$1" '
    def fenced($head; $text):
      ("`" * ([2, ($text | scan("`+") | length)] | max + 1)) as $f | "\($head)\n\n\($f)text\n\($text)\n\($f)";
    (reduce .[] as $c ({q: null, out: []};
        if $c.kind == "question" then .q = $c.body
        else .out += (if .q == null then [] else [["**Q:**", .q]] end) + [["**A** (@\($c.by)):", ($c.body | rtrimstr("\n"))]] | .q = null end)
     | .out) as $texts
    | reduce $texts[] as $t ({left: 20000, out: [], cut: false};
        if .cut then . else
          .left as $left | fenced($t[0]; $t[1]) as $all
          | if ($all | length) <= $left then .out += [$all] | .left -= ($all | length)
            else .cut = true
              | .out += [select($left > 100) | fenced($t[0]; $t[1][:($left - 100)]) | select(length <= $left)] end end)
    | .out + (if .cut then ["_Too long to repeat here in full: the rest is on #\($n)._"] else [] end) | join("\n\n")'
}

# is_utc_time TEXT : a full time as GitHub writes it, YYYY-MM-DDTHH:MM:SSZ.
is_utc_time() { [[ "$1" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ ]]; }

# valid_answers_range TEXT : FROM..TO, two full times, FROM not after TO. An open end would
# make every comment of an allowed author an answer.
valid_answers_range() {
  local from="${1%%..*}" to="${1#*..}"
  [ "$1" = "$from..$to" ] && is_utc_time "$from" && is_utc_time "$to" && [ ! "$from" \> "$to" ]
}

# answers_test_changes HANDED_BACK_AT < array of issue_answers : "path<TAB>reason" for each line
# of an answer that allows an existing test to change, in the form the issue's own list uses.
# Only answers after the question of the hand-back at that time count, and none without it:
# the array can start earlier, with what steered a fix. Lines in a code fence do not count.
answers_test_changes() {
  local p r
  while IFS=$'\t' read -r p r; do
    if valid_test_change_path "$p"; then printf '%s\t%s\n' "$p" "$r"; fi
  done < <(jq -r --arg at "$1" '
    def unfenced: reduce (split("\n")[] | rtrimstr("\r")) as $l ({fence: "", out: []};
        (($l | capture("^ {0,3}(?<mark>`{3,}|~{3,})(?<rest>.*)$")) // null) as $m
        | if .fence != "" then
            .fence as $f | if $m != null and ($m.mark | startswith($f)) and ($m.rest | test("^\\s*$")) then .fence = "" else . end
          elif $m != null and (($m.mark | startswith("~")) or ($m.rest | contains("`") | not)) then .fence = $m.mark
          else .out += [$l] end)
      | .out[];
    (map(.kind == "question" and $at != "" and .at >= $at) | index(true)) as $asked
    | if $asked == null then empty else .[$asked + 1:][] | select(.kind == "answer") | .body | unfenced end' \
    | test_changes_parse 2>/dev/null || true)
}
