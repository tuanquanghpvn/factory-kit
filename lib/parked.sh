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

# The lock of issue N is the folder bugs/N.lock, with the process id of its run in `pid` and
# its process group in `pgid` (under caffeinate the run does not lead its group). Older
# versions wrote no pgid, or neither.
# lock_abandoned LOCK : its run is gone, and so is every process it started (the agent works
# on in the run's process group when only the run was killed). Not so without a readable
# pid, with a pgid that cannot be read, or when either number now belongs to another
# process: what is not known is in use.
lock_abandoned() {
  local pid group; pid="$(cat "$1/pid" 2>/dev/null)" || return 1
  case "$pid" in ''|0*|*[!0-9]*) return 1 ;; esac
  if [ -e "$1/pgid" ]; then
    group="$(cat "$1/pgid" 2>/dev/null)" || return 1
    case "$group" in ''|0*|*[!0-9]*) return 1 ;; esac
    ! kill -0 -- "-$group" 2>/dev/null || return 1
  fi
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
  # The group first: with the new pid the old one would be wrong.
  local group; group="$(ps -o pgid= -p "$$" 2>/dev/null | tr -d ' ')" || group=""
  if [ -n "$group" ]; then
    { echo "$group" > "$1/pgid.tmp" && mv -f "$1/pgid.tmp" "$1/pgid"; } || { rm -rf "$1"; return 1; }
  else rm -f "$1/pgid"; fi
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

# question_run N : the run whose question waits on issue N: the one that last refused to
# continue it, else the one that handed it back. 1 without saved state, and while another run
# works on N: a run sets the label before it saves, so this is still the question before.
question_run() {
  local f rid active
  f="$(resume_env "$1")" || return 1
  # shellcheck source=/dev/null
  if [ -s "$(dirname "$f")/refused" ]; then rid="$(sed -n 1p "$(dirname "$f")/refused")"
  else rid="$(. "$f"; printf '%s' "$PARKED_RUN")" || return 1; fi
  active="$(factory_state_dir)/active/$1.json"
  if jq -e --arg r "$rid" '.dry_run != true and .run_id != $r' "$active" >/dev/null 2>&1 \
     && pid_running "$(jq -r .pid "$active")"; then return 1; fi
  printf '%s\n' "$rid"
}

# unseen_questions SEEN : "N RUN" for each issue whose question_run is not in the list SEEN.
# Local files only.
unseen_questions() {
  local st f n rid; st="$(factory_state_dir)"
  for f in "$st"/parked/*/state.env "$st"/bugs/*/investigation.env; do
    [ -f "$f" ] || continue
    n="$(basename "$(dirname "$f")")"
    rid="$(question_run "$n")" || continue
    word_in_list "$rid" "$1" || printf '%s %s\n' "$n" "$rid"
  done
}

# questions_json SEEN : what waits for the human's answer, oldest issue first, as a JSON
# array; without the runs in the list SEEN. 1 when GitHub could not be asked, which happens
# only when a saved run is not in SEEN.
questions_json() {
  local list n rid q out="[]"
  [ -n "$(unseen_questions "$1")" ] || { echo "[]"; return 0; }
  # Title and link come along: one call, however many questions there are.
  list="$(gh issue list --state open --label "$LABEL_NEEDS_INFO" --limit 100 --json number,title,url,createdAt 2>/dev/null)" || return 1
  for n in $(jq -r 'sort_by(.createdAt) | .[].number' <<<"$list" | with_saved_work); do
    # Looked up again: its run can have saved a newer question since.
    rid="$(question_run "$n")" || continue
    ! word_in_list "$rid" "$1" || continue
    q="$(question_json "$n" "$rid" "$(jq -c --argjson n "$n" '.[] | select(.number == $n)' <<<"$list")")" \
      || { log "could not read the saved question of #$n"; continue; }
    out="$(jq -c --argjson q "$q" '. + [$q]' <<<"$out")"
  done
  printf '%s\n' "$out"
}

# question_json N RUN ISSUE_JSON : one entry of questions_json. Titles, questions and reasons
# come from GitHub and from agents: they lose their control characters, which a terminal
# would obey.
question_json() {
  local env dir
  env="$(resume_env "$1")" || return 1; dir="$(dirname "$env")"
  saved_text() { cat "$dir/$1" 2>/dev/null || true; }
  (
    # shellcheck source=/dev/null
    . "$env"   # PARKED_* SAVED_* INVESTIGATE_BASE
    phase="${PARKED_PHASE:-investigate}"   # an older version saved only investigations, without it
    if [ "$phase" = feature ]; then kind=feature; branch="$FEATURE_BRANCH_PREFIX$1"; wt="feat-$1"
    else kind=bug; branch="$BUG_BRANCH_PREFIX$1"; wt="fix-$1"; fi
    jq -n -c --argjson n "$1" --argjson issue "$3" --arg kind "$kind" --arg phase "$phase" --arg run "$2" \
      --arg category "${PARKED_REASON:-}" --arg question "$(saved_text question.md)" \
      --arg refused "$(saved_text refused | sed 1d)" --arg summary "$(saved_text summary.md)" \
      --arg commits "$(git -C "$FACTORY_REPO" log --oneline --no-decorate "${SAVED_IMPL_BASE:-${INVESTIGATE_BASE:-}}..$PARKED_SHA" 2>/dev/null || true)" \
      --arg branch "$branch" --arg wt "$(worktree_for "$branch" "$FACTORY_WORKTREES/$wt")" '
      def clean: explode | map(select(. == 9 or . == 10 or (. >= 32 and (. < 127 or . > 159)))) | implode;
      {issue: $n, title: $issue.title, url: $issue.url, kind: $kind, phase: $phase, run_id: $run,
       reason_category: $category, question: $question, refused: (if $refused == "" then null else $refused end),
       summary: $summary, commits: ($commits | split("\n") | map(select(. != ""))), branch: $branch, worktree: $wt}
      | map_values(if type == "string" then clean elif type == "array" then map(clean) else . end)'
  )
}

# The lines under an issue that waits for an answer. Text of agents is quoted, so that no line
# of it can pass for one of ours.
# shellcheck disable=SC2016  # a jq program
JQ_QUESTION='
def question_lines($command):
  def quoted: split("\n") | map("      > " + .) | .[];
  (.refused | strings | "      it did not continue:", quoted),
  # A state saved by an older version can have no question.
  (if .question | test("\\S") then
     (if .refused then "      what it asked before that (you may have answered it already):" else "      it asks:" end), (.question | quoted)
   else "      what it needs from you is in the hand-back comment on the issue" end),
  "      answer: \($command) \(.issue)\(if .repo then " --repo \(.repo)" else "" end) \"your answer\"";
'
# questions_text < array of questions_json : the same as text.
questions_text() {
  jq -r --arg c "$(fcmd factory-batch) answer" "$JQ_QUESTION"'
    .[] | "\(if .repo then .repo + " " else "" end)#\(.issue)  \(.title | gsub("\\s+"; " "))  (\(.reason_category), run \(.run_id))", "      \(.url)", question_lines($c), ""'
}

# look_for_questions SEEN [now] : sets QUESTIONS to questions_json; 0 when it has one. For
# commands that look again and again: that GitHub cannot be asked is said once, and after a
# look that found nothing or failed GitHub is asked again when the unseen runs are others
# than then, or after a minute (a label can come late). With "now", in any case.
QUESTIONS="[]"; QUESTIONS_UNREAD=0; NOTHING_FOR=""; NOTHING_AT=0
look_for_questions() {
  local unseen; unseen="$(unseen_questions "$1")"
  if [ -z "${2:-}" ] && [ -n "$unseen" ] && [ "$unseen" = "$NOTHING_FOR" ] \
     && [ $(( $(date +%s) - NOTHING_AT )) -lt "${FACTORY_QUESTIONS_RECHECK:-60}" ]; then return 1; fi
  NOTHING_FOR="$unseen"; NOTHING_AT="$(date +%s)"
  if ! QUESTIONS="$(questions_json "$1")"; then
    QUESTIONS="[]"
    [ "$QUESTIONS_UNREAD" -eq 1 ] || log "could not read the open questions on GitHub"
    QUESTIONS_UNREAD=1
  fi
  [ "$QUESTIONS" != "[]" ] || return 1
  NOTHING_FOR=""
}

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

# trusted_comments ISSUE_JSON : takes the comments out of that file that count by their author
# (someone in ALLOWED_AUTHORS, or the factory's own account ME) but were last edited by
# someone else: those are not the author's words. ME may edit its own comments. LEFT_OUT then
# says which, as markdown. GitHub is asked only about comments that were edited. To be run
# before anything reads the comments; 1 when an editor cannot be read, and then nothing may.
LEFT_OUT=""
trusted_comments() {
  local edited id author at editor drop="[]"
  LEFT_OUT=""
  edited="$(jq -r --arg ok "$ALLOWED_AUTHORS" --arg me "${ME:-}" '
    .comments // [] | .[] | select(.includesCreatedEdit != false)
    | select((.author.login // "") as $a | $a != "" and ($a == $me or ($ok | split(" ") | index($a) != null)))
    | [.id, .author.login, .createdAt] | @tsv' "$1")" || return 1
  while IFS=$'\t' read -r id author at; do
    [ -n "$id" ] || continue
    editor="$(gh_comment_editor "$id" < /dev/null)" || { log "could not read who edited the comment by $author of $at"; return 1; }
    if [ -n "$editor" ]; then
      if word_in_list "$editor" "$ALLOWED_AUTHORS" || { [ "$editor" = "${ME:-}" ] && [ "$author" = "$editor" ]; }; then continue; fi
    fi
    log "left out the comment by $author of $at: it was last edited by '${editor:-an account GitHub does not name}', who is not in ALLOWED_AUTHORS"
    LEFT_OUT="$LEFT_OUT The comment by \`$author\` of $at does not count: it was last edited by \`${editor:-an account GitHub does not name}\`, who is not in \`ALLOWED_AUTHORS\`."
    drop="$(jq -c --arg id "$id" '. + [$id]' <<<"$drop")" || return 1
  done <<<"$edited"
  [ "$drop" != "[]" ] || return 0
  jq --argjson drop "$drop" '.comments |= map(select(.id as $i | $drop | index($i) == null))' "$1" > "$1.tmp" && mv -f "$1.tmp" "$1"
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

# answers_test_changes HANDED_BACK_AT [early|fenced] < array of issue_answers : "path<TAB>reason"
# for each line of an answer that allows an existing test to change, in the form the issue's
# own list uses. Only answers after the question of the hand-back at that time count, and none
# without it: the array can start earlier, with what steered a fix. Lines in a code fence do
# not count. With "early" or "fenced": the lines that do not count for that reason.
answers_test_changes() {
  local p r
  while IFS=$'\t' read -r p r; do
    if valid_test_change_path "$p"; then printf '%s\t%s\n' "$p" "$r"; fi
  done < <(jq -r --arg at "$1" --arg which "${2:-}" '
    def lines: reduce (split("\n")[] | rtrimstr("\r")) as $l ({fence: "", out: [], fenced: []};
        (($l | capture("^ {0,3}(?<mark>`{3,}|~{3,})(?<rest>.*)$")) // null) as $m
        | if .fence != "" then .fenced += [$l]
            | .fence as $f | if $m != null and ($m.mark | startswith($f)) and ($m.rest | test("^\\s*$")) then .fence = "" else . end
          elif $m != null and (($m.mark | startswith("~")) or ($m.rest | contains("`") | not)) then .fence = $m.mark
          else .out += [$l] end);
    (map(.kind == "question" and $at != "" and .at >= $at) | index(true)) as $asked
    | (if $asked == null then length else $asked end) as $first
    | (if $which == "early" then .[:$first] else .[$first:] end)[] | select(.kind == "answer") | .body | lines
    | (if $which == "fenced" then .fenced elif $which == "early" then .out + .fenced else .out end)[]' \
    | test_changes_parse 2>/dev/null || true)
}
