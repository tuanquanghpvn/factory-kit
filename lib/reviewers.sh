# shellcheck shell=bash
# Independent reviewers: which ones a repository uses, where each comes from, and what they
# found. Sourced at the end of common.sh, never executed. Bash 3.2 compatible, like common.sh.

# reviewer_names : the names in REVIEWERS, one per line, as written (a * stays a *).
reviewer_names() { awk '{ for (i = 1; i <= NF; i++) print $i }' <<<"$REVIEWERS"; }

# reviewer_name NAME : small letters, digits and - only, so that no name is a path, and none
# finds another one's script on a disk that ignores case.
reviewer_name() {
  local LC_ALL=C   # elsewhere a-z can include capitals
  case "$1" in ''|*[!a-z0-9-]*) return 1 ;; esac
}

# reviewer_source NAME : where this reviewer comes from: "built in", or the path of its
# script. 1 when there is none.
reviewer_source() {
  local f
  reviewer_name "$1" || return 1
  [ "$1" != claude ] || { echo "built in"; return 0; }
  f="$(kit_file "reviewers/$1.sh")"
  [ -f "$f" ] || return 1
  printf '%s\n' "$f"
}

# at_least_one VALUE : a whole number of 1 or more, without leading zeros (bash would read
# those as octal).
at_least_one() { case "$1" in ''|0*|*[!0-9]*) return 1 ;; esac; }

# check_reviewers : prints the first problem with the reviewer settings and returns 1.
# Without reviewers the other settings do not matter.
check_reviewers() {
  local names name seen=""
  names="$(reviewer_names)"
  [ -n "$names" ] || return 0
  while IFS= read -r name; do
    reviewer_name "$name" || { echo "REVIEWERS: '$name' is not a name (small letters, digits and - only)"; return 1; }
    if word_in_list "$name" "$seen"; then echo "REVIEWERS names $name twice"; return 1; fi
    seen="$seen $name"
    reviewer_source "$name" >/dev/null \
      || { echo "REVIEWERS: there is no reviewer '$name' (no reviewers/$name.sh in $FACTORY_STATE_DIR or in the kit)"; return 1; }
  done <<<"$names"
  at_least_one "$REVIEWER_ROUNDS" || { echo "REVIEWER_ROUNDS must be a whole number of at least 1, not '$REVIEWER_ROUNDS'"; return 1; }
  at_least_one "$REVIEWER_TIMEOUT" || { echo "REVIEWER_TIMEOUT must be a whole number of at least 1 (seconds), not '$REVIEWER_TIMEOUT'"; return 1; }
  case "$REVIEWER_CODEX_EFFORT" in *[!a-z]*) echo "REVIEWER_CODEX_EFFORT must be one word in small letters, such as high, not '$REVIEWER_CODEX_EFFORT'"; return 1 ;; esac
}

# reviewers_json : [{name, source}] for every name in REVIEWERS; source is null without one.
reviewers_json() {
  local name
  reviewer_names | while IFS= read -r name; do
    jq -n --arg n "$name" --arg s "$(reviewer_source "$name" || true)" '{name: $n, source: (if $s == "" then null else $s end)}'
  done | jq -s -c .
}

# --- Findings --------------------------------------------------------------------------
# The store is one JSON file per run; a missing file is an empty store. An array of
#   {id, reviewer, pass, severity, introduced, in_task, path, line, title, body, evidence,
#    asked, open, declines, answer}
# asked: the agent has to answer it. open: an answer is due. answer: the latest one,
# {status: "fixed"|"declined", text}, or null. in_task: the approved task itself causes it, so it
# is for the human and the agent is not asked. pass 0: it comes from an earlier run on the same
# pull request (findings_carried). Findings are never removed, so F1, F2, ...
# run on over the whole run.

# clean_text MAX < text : what another model wrote, as it is stored: scrubbed, sanitized,
# without control characters, at most MAX characters. Scrubbed before the cut, so that no half
# of a secret is left; cut before sanitize_agent_text, which drops a line that is too long.
clean_text() {
  LC_ALL=C tr -d '\000-\010\013-\037\177' | scrub_secrets | jq -Rrs --argjson max "$1" '.[:$max]' \
    | sanitize_agent_text 2>/dev/null
}

# findings_read FILE : the findings in a reviewer's result (reviewers/findings.schema.json),
# as one compact array with clean texts; the first 50. The result is plain JSON, or a reply
# whose last fenced json block holds it. 1 when it does not follow the schema.
findings_read() {
  local json finding key
  [ -f "$1" ] || return 1
  if jq -e . "$1" >/dev/null 2>&1; then json="$(cat "$1")"
  else json="$(awk '/^```json[[:space:]]*$/ { b = ""; f = 1; next } f && /^```[[:space:]]*$/ { last = b; f = 0; next } f { b = b $0 "\n" } END { printf "%s", last }' "$1")"
  fi
  jq -e -s 'def text: type == "string";
    length == 1 and (.[0] | type == "object" and keys == ["findings"]) and (.[0].findings | type == "array" and all(.[];
      type == "object" and (.in_task | . == null or type == "boolean") and (keys - ["in_task"]) == ["body", "introduced", "line", "new_evidence", "path", "repeats", "severity", "title"]
      and (.severity | IN("critical", "important", "minor")) and (.introduced | type == "boolean")
      and (.line | type == "number" and . == floor) and (.repeats | . == null or text)
      and (.path | text) and (.title | text) and (.body | text) and (.new_evidence | text)))' <<<"$json" >/dev/null 2>&1 || return 1
  # One text at a time, so the JSON stays valid. Title and path are one line.
  jq -c '.findings[:50][] | (.title, .path) |= ([splits("\\s+")] | map(select(. != "")) | join(" "))' <<<"$json" | while IFS= read -r finding; do
    for key in title:200 path:300 body:4000 new_evidence:4000; do
      finding="$(jq -c --arg k "${key%:*}" --arg v "$(jq -r --arg k "${key%:*}" '.[$k]' <<<"$finding" | clean_text "${key#*:}")" '.[$k] = $v' <<<"$finding")"
    done
    printf '%s\n' "$finding"
  done | jq -s -c .
}

stored_findings() { if [ -e "$1" ]; then cat "$1"; else echo '[]'; fi; }

# findings_merge STORE PASS REVIEWER < findings_read : adds what this reviewer found in this
# pass. A repeat of an earlier finding is never a new one: it opens that finding again when the
# answer was "fixed", or when there is new evidence against the first "declined". One that needed
# no answer (minor, or older than the change) becomes what the new report says, when that needs
# one. What the task itself causes needs none, nor does a declined one that turns out to be that.
# One of an earlier run that is opened again is from then on a finding of this pass. A number first
# given in this pass is one the reviewer cannot know, so that is no repeat. It has no answer yet;
# one with an answer comes from the run that this one continues, whose passes also began at 1.
findings_merge() {
  { stored_findings "$1"; cat; } | jq -s --argjson pass "$2" --arg reviewer "$3" '
    def again: if .pass == 0 then .pass = $pass else . end;
    reduce .[1][] as $new (.[0];
      ($new.in_task == true) as $in_task
      | ($new.introduced and $new.severity != "minor" and ($in_task | not)) as $asked
      | ($new | {severity, introduced, in_task: $in_task, path, line, title, body, evidence: .new_evidence, asked: $asked, open: $asked}) as $report
      | (map(.id == $new.repeats and (.pass != $pass or .answer != null)) | index(true)) as $i
      | if $i == null then
          . + [{id: "F\(length + 1)", reviewer: $reviewer, pass: $pass} + $report + {declines: 0, answer: null}]
        elif $asked and (.[$i].asked | not) then .[$i] |= (. + $report | again)
        elif .[$i].answer.status == "fixed" then .[$i] |= (. + {open: true, body: $new.body, evidence: $new.new_evidence} | again)
        elif .[$i].answer.status == "declined" and ($in_task | not) and ($new.new_evidence | test("\\S")) and .[$i].declines < 2 then
          .[$i] |= (. + {open: true, evidence: $new.new_evidence} | again)
        else . end)' > "$1.tmp" && mv "$1.tmp" "$1"
}

# findings_open STORE : the numbers of the findings that wait for an answer, one per line.
findings_open() { stored_findings "$1" | jq -r '.[] | select(.open) | .id'; }

# findings_answers STORE COMMITTED < reply : takes the agent's answers from its reply, lines
# like "F1: fixed — what" or "F2: declined — why", also as items of a list ("- " or "* "). The
# last line for a number wins, and a later reply can change an answer. Not an answer: "declined"
# without a reason, and "fixed" when COMMITTED is 0 (no commit since the last pass), for an open
# or a declined finding.
findings_answers() {
  local answers answer
  answers="$(jq -Rrs -c '[split("\n")[] | rtrimstr("\r") | capture("^([-*] )?(?<id>F[0-9]+): (?<status>fixed|declined)(?<text> .*)?$")]
      | group_by(.id)[] | last | .text |= ((. // "") | sub("^\\s*(—|–|-+)?\\s*"; ""))' \
    | while IFS= read -r answer; do
        jq -c --arg t "$(jq -r .text <<<"$answer" | clean_text 500)" '.text = $t' <<<"$answer"
      done)"
  [ -n "$answers" ] && [ -e "$1" ] || return 0
  { stored_findings "$1"; printf '%s\n' "$answers"; } | jq -s --argjson committed "$2" '
    reduce .[1:][] as $a (.[0]; map(
      if .id != $a.id or (.asked | not) then .
      elif $a.status == "fixed" and $committed == 0 and (.open or .answer.status == "declined") then .
      elif $a.status == "declined" and $a.text == "" then .
      else (if $a.status == "declined" and .open then .declines += 1 else . end)
        | .open = false | .answer = ($a | {status, text}) end))' > "$1.tmp" && mv "$1.tmp" "$1"
}

# findings_asked STORE : true when there is a finding that the agent had to answer in this run, or
# in the one that it continues.
findings_asked() { stored_findings "$1" | jq -e 'any(.asked and .pass > 0)' >/dev/null; }

# findings_carried < STORE : the findings of an earlier run on the same pull request, for a review
# round: known to its reviewers, but not counted or shown as its own.
findings_carried() { jq 'map(.pass = 0 | .open = false)'; }

# findings_md STORE : the findings as Markdown, for agents, reviewers and the verifier. What
# the reviewer wrote is quoted, so that no line of it passes for one of the kit's own.
findings_md() {
  stored_findings "$1" | jq -r '
    def quoted: split("\n") | map(if . == "" then ">" else "> " + . end) | join("\n");
    def place: if .path == "" then "" else " \(.path)\(if .line > 0 then ":\(.line)" else "" end)" end;
    def given: .answer.status + (if .answer.text == "" then "" else " — " + .answer.text end);
    def seen: if .pass == 0 then "an earlier run" else "pass \(.pass)" end;
    def answer_text: if .answer == null then "none" elif .open then "none since it was raised again (before: \(given))" else given end;
    (map(select(.asked)) | select(length > 0) | "## Findings to answer",
      (.[] | "### \(.id) [\(.severity)]\(place) (\(.reviewer), \(seen))", ("\(.title)\n\n\(.body)" | quoted),
        (select(.evidence != "") | "New evidence:", (.evidence | quoted)), "Answer so far: \(answer_text)")
      | ., ""),
    (map(select(.asked | not)) | select(length > 0) | "## Other findings (no answer needed)", "",
      (.[] | "- \(.id) [\(.severity)]\(place) (\(.reviewer), \(seen)\(if .in_task then ", for the human: the task itself" elif .introduced then "" else ", older problem" end)): \(.title)"))'
}

# notes_add OLDER ROUND REPLY : the implementer's notes of several turns, with those of REPLY
# below the OLDER ones. At most about 20000 characters, as one reply (sanitize_agent_text): the
# older text loses its beginning, never half of a code block, whose end would open a new one.
notes_add() {
  printf '%s\n' "$1" | NEWEST="**Round $2:**"$'\n\n'"$3" awk '
    { line[NR] = $0; size += length($0) + 1 }
    END {
      max = 20000 - length(ENVIRON["NEWEST"]); i = 1
      if (size > max) print "_(The beginning of these notes was cut: they were too long.)_\n"
      while (i <= NR && (size > max || fence)) {
        if (line[i] ~ /^ *(```|~~~)/) fence = !fence
        size -= length(line[i++]) + 1
      }
      for (; i <= NR; i++) print line[i]
      print "\n" ENVIRON["NEWEST"]
    }'
}

# findings_pr STORE PASSES HEAD : the section "Reviewers" of the pull request with HEAD, or
# nothing without passes and findings. PASSES: a JSON line for each reviewer and pass of this run
# (review_pass); the store can also hold findings of the run that this one continues. Those of an
# earlier run on the pull request (pass 0) are left out. What the reviewers and the agent wrote is one line each, without HTML, images or links, and mentions
# nobody and no issue ("fixes #12" would close it), also not as an HTML entity ("&#64;name"). At
# most 30 findings in a list, and about 20000 characters in all, since GitHub limits a description.
findings_pr() {
  { stored_findings "$1"; [ ! -e "$2" ] || cat "$2"; } | jq -s -r --arg head "$3" '
    def line($max): gsub("\\s+"; " ") | sub("^ "; "") | sub(" $"; "") | if length > $max then .[:$max - 3] + "..." else . end
      | gsub("&"; "&amp;") | gsub("<"; "&lt;") | gsub("(?<a>[@#]|gh-|://)(?=\\w)|(?<b>!)(?=\\[)|(?<c>\\])(?=\\()|(?<d>www)(?=\\.)"; (.a // .b // .c // .d) + "\u200b"; "i");
    # sentence: without its full stop, since the text goes on after it; several become one sign.
    def sentence($max): line($max) | sub("\\.\\.+$"; "…") | sub("\\.$"; "");
    def place: if .path == "" then "" else " `\(.path | gsub("`"; "") | line(200))\(if .line > 0 then ":\(.line)" else "" end)`" end;
    def status($s): map(select(.answer.status == $s));
    def answers: (status("fixed") | length) as $fixed | (status("declined") | length) as $declined
      | if length == 0 then "no findings"
        elif $fixed + $declined == 0 then "no findings to answer"
        else [select($fixed > 0) | "\($fixed) finding\(if $fixed == 1 then "" else "s" end) fixed"]
          + [select($declined > 0) | "\($declined) \(if $fixed > 0 then "" elif $declined == 1 then "finding " else "findings " end)declined"]
          | join(", ") end;
    # entry($above) : $above holds the numbers whose reason is listed above.
    def entry($above): "- \(.id) [\(.severity)]\(place) (\(.reviewer)) \(.title | sentence(200)): \(.body | sentence(300))" +
      (if .answer == null then "" elif .answer.status == "declined" then ". Answer: declined" + (if .id | IN($above[]) then ", see above" else "" end)
       else ". Answer: fixed\(if .answer.text == "" then "" else " — " + (.answer.text | line(500)) end)" end);
    # limited($lines) : .out is the lines that fit into .left, and how many do not.
    def limited($lines): .out = [] | .more = 0
      | reduce $lines[] as $l (.; if .more > 0 or (.out | length) == 30 or ($l | length) > .left then .more += 1
          else .out += [$l] | .left -= ($l | length) end)
      | if .more > 0 then .out += ["- ... and \(.more) more in the run'"'"'s logs"] else . end;
    def folded($title; $lines): if ($lines | length) == 0 then . else limited($lines)
      | .text += ["<details><summary>\($title) (\($lines | length))</summary>\n\n\(.out | join("\n"))\n\n</details>"] end;

    (.[0] | map(select(.pass > 0))) as $all | .[1:] as $passes
    # What the task itself causes, unless the agent has answered it and it is listed with that.
    | ($all | map(select(.in_task and .answer == null and .severity != "minor"))) as $human
    | ($all | map(select(.id | IN($human[].id) | not))) as $rest
    | select(($all + $passes | length) > 0)
    | (reduce ($passes[].name, $all[].reviewer) as $n ([]; if index($n) then . else . + [$n] end)) as $names
    | ($passes | map(select(.status == "reviewed"))) as $seen
    | [$names[] as $n
        | ($all | map(select(.reviewer == $n)) | answers) as $answers
        | ($passes | map(select(.name == $n))) as $mine
        | ($mine | map(select(.status == "reviewed"))) as $read
        | ($mine | map(select(.status == "failed"))) as $failed
        | (if ($failed | length) > 0 then $failed[-1].reason | sentence(200) else "" end) as $why
        | "- `\($n)`: " +
          if ($read | length) > 0 then
            "\($mine | length) pass\(if ($mine | length) == 1 then "" else "es" end), \($answers)" +
            (if $why == "" then "" else ", failed \($failed | length) time\(if ($failed | length) == 1 then "" else "s" end): \($why)" end) +
            ". Last saw `\($read[-1].sha[:12])`."
          else
            (if $why == "" then "no pass in this run" else "did not review: \($why)" end) +
            (if any($all[]; .reviewer == $n) then ". From the run before: \($answers)." else "" end)
          end] as $lines
    | {left: 18000, text: ["## Reviewers", ($lines | join("\n"))]}
    | if ($seen | length) > 0 and all($seen[]; .sha != $head) then .text += ["The last fixes were not seen by a reviewer."] else . end
    | if ($human | length) == 0 then . else
        limited([$human[] | entry([])])
        | .text += ["**For you to decide:** the approved task itself causes these, so the factory did not change them.", (.out | join("\n"))] end
    | ($all | status("declined")) as $declined
    | .above = []
    | if ($declined | length) == 0 then . else
        limited([$declined[] | "- \(.id) [\(.severity)]\(place) \(.title | sentence(200)). Reason: \(.answer.text | line(500))"])
        | .above = ($declined[:($declined | length) - .more] | map(.id))
        | .text += ["**Declined findings:**", (.out | join("\n"))] end
    | .above as $above
    | folded("All findings"; [$rest[] | select(.introduced) | entry($above)])
    | folded("Older problems it noticed"; [$rest[] | select(.introduced | not) | entry($above)])
    | .text | join("\n\n")'
}
