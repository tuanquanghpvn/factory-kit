# shellcheck shell=bash
# shellcheck disable=SC2034,SC2154  # variables are shared with the scripts that source this file
# What an issue body holds: marker blocks, the approved hash, tests that may change, templates.
# Sourced by lib/common.sh, never executed. Bash 3.2 compatible.

# extract_block BEGIN END < text : the lines strictly between the first BEGIN
# line and the next END line, CR stripped. Prints nothing if BEGIN is absent.
extract_block() {
  awk -v b="$1" -v e="$2" '
    { sub(/\r$/, "") }
    !f && $0 == b { f = 1; next }
    f && $0 == e  { exit }
    f             { print }'
}

# has_block BEGIN END < text : both markers present, in order.
has_block() {
  awk -v b="$1" -v e="$2" '
    { sub(/\r$/, "") }
    !f && $0 == b { f = 1; next }
    f && $0 == e  { ok = 1; exit }
    END { exit ok ? 0 : 1 }'
}

# The hash pins what the human approved: spec + plan for a feature, the bug
# report for a bug, and the list of existing tests that may change when there
# is one. Any later edit to those blocks in the issue body changes it, and the
# runner refuses the issue. (An issue without the tests block hashes exactly as
# before the block existed.)
content_hash_of_body() { # $1 = kind (feature|bug), $2 = body file
  { if [ "$1" = bug ]; then
      extract_block "$BUG_BEGIN" "$BUG_END" < "$2"
    else
      extract_block "$SPEC_BEGIN" "$SPEC_END" < "$2"
      printf '\n--factory-plan--\n'
      extract_block "$PLAN_BEGIN" "$PLAN_END" < "$2"
    fi
    if has_block "$CONTRACT_BEGIN" "$CONTRACT_END" < "$2"; then
      printf '\n--factory-contract--\n'
      extract_block "$CONTRACT_BEGIN" "$CONTRACT_END" < "$2"
    fi
    if has_block "$TESTS_BEGIN" "$TESTS_END" < "$2"; then
      printf '\n--factory-tests--\n'
      extract_block "$TESTS_BEGIN" "$TESTS_END" < "$2"
    fi; } | sha256_stdin
}

# ---- existing tests the approved issue allows to change ---------------------
# With TESTS_ARE_LOAD_BEARING=true no run may modify, rename or delete an existing
# test file, except the ones listed in the issue's tests block, which the human
# approved with the spec (or bug report) and which the hash pins:
#   - `path/to/file.test.ts`: why it changes
# One line per file; the reason says how far the change may go.

# test_changes_parse < block : "path<TAB>reason" per entry. Returns 1 on a line that
# is neither empty nor an entry (the line goes to stderr).
test_changes_parse() {
  awk '
    { sub(/\r$/, "") }
    /^[[:space:]]*$/ { next }
    match($0, /^- `[^`]+`: /) {
      p = substr($0, 4); p = substr(p, 1, index(p, "`") - 1)
      r = substr($0, RLENGTH + 1)
      if (r ~ /^[[:space:]]*$/) { print "no reason: " $0 > "/dev/stderr"; bad = 1; next }
      printf "%s\t%s\n", p, r; next
    }
    { print "not an entry: " $0 > "/dev/stderr"; bad = 1 }
    END { exit bad ? 1 : 0 }'
}

# valid_test_change_path PATH : a path the list may name: relative, of a test file or of one that
# decides the checks (lib/checks.sh).
valid_test_change_path() {
  case "$1" in ''|/*|*..*|.git/*|*' '*) return 1 ;; esac
  case "$1" in "${CONTEXT_DIR:-.factory-context}"/*) return 1 ;; esac
  is_test_file "$1" || is_check_file "$1" || is_manifest "$1"
}

# test_changes_block ENTRY... : the issue section for "PATH: REASON" entries,
# empty when there are none.
test_changes_block() {
  [ $# -gt 0 ] || return 0
  local e
  printf '## Tests that may change\n\n'
  printf 'The human approved changing or deleting these existing tests, for the stated reasons\n'
  printf 'only. Every other existing test stays locked.\n\n'
  printf '%s\n' "$TESTS_BEGIN"
  for e in "$@"; do printf -- '- `%s`: %s\n' "${e%%: *}" "${e#*: }"; done
  printf '%s\n' "$TESTS_END"
}

# tests_for_people ENTRY... : the human line(s) for "PATH: REASON" entries.
tests_for_people() {
  if [ $# -eq 0 ]; then
    printf '**Existing tests that may change:** none; every existing test stays locked.\n'
    return 0
  fi
  local e
  printf '**Existing tests that may change:**\n\n'
  for e in "$@"; do printf -- '- `%s`: %s\n' "${e%%: *}" "${e#*: }"; done
}

# md_section NAME < markdown : the body of the first heading (level 2 or deeper) whose
# text equals NAME, ignoring case; it ends at the next heading of the same or a higher
# level. Lines inside a code fence never start or end a section. The body is trimmed;
# a body of only <!-- ... --> lines counts as empty. Exit 0 when the body is not empty.
md_section() {
  tr -d '\r' | awk -v name="$1" '
    BEGIN { want = tolower(name); gsub(/^[ \t]+|[ \t]+$/, "", want) }
    {
      line = $0; sub(/^[ \t]+/, "", line)
      if (match(line, /^(```+|~~~+)/)) {
        ch = substr(line, 1, 1); len = RLENGTH
        if (!fence) { fence = 1; fch = ch; flen = len; if (on) body[++n] = $0; next }
        if (ch == fch && len >= flen && substr(line, len + 1) ~ /^[ \t]*$/) { fence = 0; if (on) body[++n] = $0; next }
      }
    }
    !fence && /^#+[ \t]/ {
      lvl = 0; t = $0
      while (substr(t, 1, 1) == "#") { lvl++; t = substr(t, 2) }
      gsub(/^[ \t]+|[ \t]+$/, "", t); t = tolower(t)
      if (on && lvl <= sec) { on = 0; done = 1 }
      if (!on && !done && lvl >= 2 && t == want) { on = 1; sec = lvl; next }
    }
    on { body[++n] = $0 }
    END {
      s = 1; while (s <= n && body[s] ~ /^[[:space:]]*$/) s++
      e = n; while (e >= s && body[e] ~ /^[[:space:]]*$/) e--
      real = 0
      for (i = s; i <= e; i++) if (body[i] !~ /^[[:space:]]*<!--.*-->[[:space:]]*$/ && body[i] !~ /^[[:space:]]*$/) real = 1
      if (!real) exit 1
      for (i = s; i <= e; i++) print body[i]
    }'
}

# strip_marker_lines < text : the text without lines holding a factory marker comment.
strip_marker_lines() {
  grep -Fv -e '<!-- factory-' -e '<!-- /factory-' || true
}

# refuse_marker_text WHAT TEXT : dies when TEXT holds a factory marker comment.
refuse_marker_text() {
  case "$2" in
    *'<!-- factory-'*|*'<!-- /factory-'*) die "$1 contains a factory marker comment; remove it first" ;;
  esac
}

# details_block SUMMARY < body : a collapsed block; the empty lines keep markdown inside it working.
details_block() {
  printf '<details><summary>%s</summary>\n\n' "$1"
  cat
  printf '\n</details>\n'
}

# handback_headline REASON : the reason when its first paragraph is one short plain line,
# else a fixed sentence (the full reason follows below the headline).
handback_headline() {
  local first
  first="$(printf '%s\n' "$1" | tr -d '\r' | awk 'NF { started = 1 } started { if (!NF) exit; print }')"
  # Only a one-line paragraph is trimmed; a longer one falls back below.
  case "$first" in *$'\n'*) ;; *) first="$(printf '%s' "$first" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')" ;; esac
  case "$first" in
    ''|*$'\n'*|*'```'*|-*|'#'*|'|'*|'>'*|*:) first='' ;;
  esac
  if [ -n "$first" ] && [ "${#first}" -le 300 ]; then
    printf '%s\n' "$first"
  else
    printf 'It stopped and needs you; the reason is below.\n'
  fi
}

# rootcause_summary < report : the parts of a root cause report a person decides on, in
# order, each under a bold label; empty sections are left out. Exit 1 without a root cause.
rootcause_summary() {
  local report body label
  report="$(cat)"
  md_section "Root cause" <<<"$report" >/dev/null || return 1
  for label in "Root cause" "Proposed fix" "Files to change" "Open questions"; do
    body="$(md_section "$label" <<<"$report")" || continue
    printf '**%s**\n%s\n\n' "$label" "$body"
  done
}

# add_test_changes BODY SECTION : the tests section goes where the template has
# {{TESTS}} (already filled); a template without it gets the section at the end.
add_test_changes() {
  [ -n "$2" ] || return 0
  grep -Fxq "$TESTS_BEGIN" "$1" || printf '\n%s\n' "$2" >> "$1"
}

# check_test_change ENTRY BASE : dies unless ENTRY is "PATH: REASON" naming an
# existing test file on BASE (origin/BASE when fetched, else BASE).
check_test_change() {
  local p r ref
  case "$1" in *': '*) ;; *) die "--test-change needs \"PATH: REASON\", got: $1" ;; esac
  p="${1%%: *}"; r="${1#*: }"
  valid_test_change_path "$p" || die "--test-change $p: not a relative test file path (TEST_FILE_REGEX) nor a file that configures the checks (CHECK_GLOBS), or in a local-only folder"
  [ -n "$(printf '%s' "$r" | tr -d '[:space:]')" ] || die "--test-change $p: the reason is empty"
  case "$r" in *'<!--'*|*'`'*|*$'\n'*) die "--test-change $p: the reason must be one line, without backticks or <!--" ;; esac
  ref="$2"; git rev-parse -q --verify "origin/$2^{commit}" >/dev/null 2>&1 && ref="origin/$2"
  git cat-file -e "$ref:$p" 2>/dev/null || die "--test-change $p: not a file on $ref"
}

# handoff_field KEY < handoff-block
handoff_field() {
  awk -v k="$1" 'index($0, k ": ") == 1 { print substr($0, length(k) + 3); exit }'
}

one_line() { printf '%s' "$1" | tr '\r\n' '  ' | sed 's/  */ /g; s/^ //; s/ $//'; }

# abs_existing FILE ROOT : absolute path of an existing file (cwd first, then ROOT).
abs_existing() {
  local f="$1"
  [ -f "$f" ] || f="$2/$1"
  [ -f "$f" ] || die "no such file: $1"
  printf '%s/%s\n' "$(cd "$(dirname "$f")" && pwd -P)" "$(basename "$f")"
}

# emit_doc FILE : contents, CR stripped, guaranteed to end with a newline.
emit_doc() {
  tr -d '\r' < "$1"
  [ -z "$(tail -c 1 "$1")" ] || printf '\n'
}

refuse_marker_comments() { # files...
  local f
  for f in "$@"; do
    if grep -Fq '<!-- factory-' "$f" || grep -Fq '<!-- /factory-' "$f"; then
      die "$f contains a factory marker comment; remove it first"
    fi
  done
}

# Issue templates: templates/NAME of the kit, or the override in the data folder (kit_file).
# issue_template NAME BLOCK... : prints the template's path after checking that it
# has each block placeholder (a line `{{BLOCK}}`, exactly once) and no factory marker
# of its own: the markers and the hash come only from the placeholders.
issue_template() {
  local name="$1" f b; shift
  f="$(kit_file "templates/$name")"
  [ -f "$f" ] || die "template not found: templates/$name"
  if grep -Fq '<!-- factory-' "$f" || grep -Fq '<!-- /factory-' "$f"; then
    die "$f contains a factory marker comment; use the {{...}} placeholders instead"
  fi
  for b in "$@"; do
    [ "$(grep -c "^{{$b}}[[:space:]]*\$" "$f")" = 1 ] || die "$f must contain the line {{$b}} exactly once"
  done
  printf '%s\n' "$f"
}

# fill_template TEMPLATE KEY=VALUE... : replaces each {{KEY}} in one pass, so text
# inside a value is never expanded again. One-line values have | escaped (they may
# sit in a table cell); unknown placeholders are left as they are.
fill_template() {
  local tpl="$1" kv; shift
  local args=()
  for kv in "$@"; do args+=(--arg "${kv%%=*}" "${kv#*=}"); done
  local vars; vars="$(jq -n -c ${args[@]+"${args[@]}"} '$ARGS.named')"
  jq -Rjs --argjson v "$vars" '
    gsub("\\{\\{(?<k>[A-Z_]+)\\}\\}";
      (.k as $k | $v[$k]) as $x
      | if $x == null then "{{" + .k + "}}"
        elif ($x | test("\n")) then $x
        else ($x | gsub("\\|"; "\\|")) end)' < "$tpl"
}

# finish_issue_body BODY KIND : fill in the content hash, check the size.
finish_issue_body() {
  local hash size
  hash="$(content_hash_of_body "$2" "$1")"
  awk -v h="$hash" -v hb="$HANDOFF_BEGIN" '$0 == hb { seen = 1 } seen && !done && $0 == "content_sha256: PENDING" { print "content_sha256: " h; done = 1; next } { print }' \
    "$1" > "$1.tmp" && mv "$1.tmp" "$1"
  size="$(wc -c < "$1" | tr -d ' ')"
  [ "$size" -le 65000 ] || die "issue body is $size bytes; GitHub allows 65536. Split the work into smaller issues."
}

# create_factory_issue TITLE BODY KIND_LABEL HOLD(0|1) : prints the issue URL.
create_factory_issue() {
  local url
  require_cmd gh jq
  gh auth status >/dev/null 2>&1 || die "gh is not authenticated (gh auth login)"
  gh label list --limit 200 --json name \
    | jq -e --arg a "$LABEL_READY" --arg b "$3" 'map(.name) | (index($a) != null) and (index($b) != null)' >/dev/null \
    || die "factory labels are missing; run $(fcmd factory-labels) --apply first"
  if [ "$4" -eq 1 ]; then
    url="$(gh issue create --title "$1" --body-file "$2" --label "$3")"
    log "created (not queued): $url"
    log "queue it later with: gh issue edit ${url##*/} --add-label $LABEL_READY"
  else
    url="$(gh issue create --title "$1" --body-file "$2" --label "$3" --label "$LABEL_READY")"
    log "created and queued: $url"
    log "run it with: $(fcmd factory-run) ${url##*/}"
  fi
  printf '%s\n' "$url"
}
