# shellcheck shell=bash
# shellcheck disable=SC2034,SC2154  # variables are shared with the scripts that source this file
# Text: rendering prompts, scrubbing secrets, the summary of a pull request.
# Sourced by lib/common.sh, never executed. Bash 3.2 compatible.

# with_partials FILE : FILE, with each line `{{> NAME}}` replaced by prompts/partials/NAME.md (an
# override in the data folder first). Partials do not nest. Fails when one is missing.
with_partials() {
  local line name f
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      *'{{>'*)
        name="$(sed -n 's/^[[:space:]]*{{> *\([a-z0-9-]*\) *}}[[:space:]]*$/\1/p' <<<"$line")"
        [ -n "$name" ] || die "$1: a part is named on a line of its own, as {{> name}}, not: $line"
        f="$(kit_file "prompts/partials/$name.md")"
        [ -f "$f" ] || die "$1 names a part that does not exist: $name"
        printf '%s\n' "$(cat "$f")" ;;
      *) printf '%s\n' "$line" ;;
    esac
  done < "$1"
}

# render TEMPLATE_FILE KEY=VALUE... : puts the partials in, then replaces {{KEY}} with VALUE (so a
# value cannot name a partial). Done in jq because bash 5.2 treats `&` in ${var//x/y} specially.
render() {
  local tpl; tpl="$(with_partials "$1")" || return 1; shift
  local vars='{}' kv
  for kv in "$@"; do
    vars="$(jq -c --arg k "${kv%%=*}" --arg v "${kv#*=}" '. + {($k): $v}' <<<"$vars")"
  done
  jq -Rrs --argjson v "$vars" \
    'reduce ($v | to_entries[]) as $e (.; gsub("\\{\\{" + $e.key + "\\}\\}"; $e.value))' <<<"$tpl"
}

# Everything the runner posts to GitHub goes through this first: agents may
# have read production data through the read-only tools, and an issue comment
# or PR body is far more visible than a log line. Pattern-based, so it is a
# net, not a guarantee. Prints the scrubbed text; logs how many were replaced.
scrub_secrets() {
  perl -0777 -pe '
    my $n = 0;
    $n += s/-----BEGIN [A-Z ]*PRIVATE KEY-----.*?-----END [A-Z ]*PRIVATE KEY-----/[REDACTED PRIVATE KEY]/gs;
    $n += s/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/[REDACTED AWS KEY]/g;
    $n += s/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/[REDACTED TOKEN]/g;
    $n += s/\bgithub_pat_[A-Za-z0-9_]{20,}/[REDACTED TOKEN]/g;
    $n += s/\bxox[abprs]-[A-Za-z0-9-]{10,}/[REDACTED TOKEN]/g;
    $n += s/\b[0-9]{8,12}:[A-Za-z0-9_-]{35}\b/[REDACTED TOKEN]/g;
    $n += s/\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}/[REDACTED TOKEN]/g;
    $n += s/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/[REDACTED JWT]/g;
    $n += s/\b(Bearer|Basic)\s+[A-Za-z0-9._~+\/-]{16,}=*/$1 [REDACTED]/g;
    $n += s/\b((?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)["\x27]?\s*[:=]\s*["\x27]?)[^\s"\x27,;]{6,}/$1\[REDACTED]/gi;
    $n += s/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/[REDACTED EMAIL]/g;
    print STDERR "[factory]   scrubbed $n secret-like value(s)\n" if $n;
  '
}

# Text from an agent reply must not be able to forge the runner's
# machine-readable lines or close a marker block early. Also scrubbed.
sanitize_agent_text() {
  # awk reads all input, so a long reply cannot SIGPIPE the writer under pipefail.
  grep -v -E '^(FACTORY_[A-Z]+:|PROVE_TEST:|REPRODUCE:|<!-- /?factory-)' \
    | awk 'n + length($0) < 20000 { print; n += length($0) + 1 }' | scrub_secrets || true
}

# Conventional Commits title: keep one the human already wrote.
conventional_title() { # $1 type (feat|fix), $2 title
  case "$2" in
    [a-z]*:\ *|[a-z]*\(*\):\ *|[a-z]*!:\ *) printf '%s\n' "$2" ;;
    *) printf '%s: %s\n' "$1" "$2" ;;
  esac
}

# --- the PR summary -----------------------------------------------------------
# An accepting verifier ends its reply with a summary for the human reviewer, in
# a fixed shape, between these two lines. The last complete block wins (agents
# redraft). The runner puts what it builds from it between the region markers
# of the PR body, and rebuilds that region after every review round.
SUMMARY_BEGIN='FACTORY_SUMMARY: begin'
SUMMARY_END='FACTORY_SUMMARY: end'
PR_REGION_BEGIN='<!-- factory-summary:begin -->'
PR_REGION_END='<!-- factory-summary:end -->'

# summary_block < reply : the last complete summary block, without its markers.
summary_block() {
  perl -0777 -ne 'my @b = /^FACTORY_SUMMARY: begin[ \t]*\r?\n(.*?)^FACTORY_SUMMARY: end[ \t]*\r?$/msg; print $b[-1] if @b' || true
}

# without_summary < reply : the reply with every summary block taken out.
without_summary() {
  perl -0777 -pe 's/^FACTORY_SUMMARY: begin[ \t]*\r?\n.*?^FACTORY_SUMMARY: end[ \t]*\r?(\n|\z)//msg' || true
}

# shorten LIMIT < line : the first line, cut at a word boundary with an ellipsis.
shorten() {
  perl -CS -e 'my $l = shift; my $s = <STDIN> // ""; chomp $s; $s =~ s/\s+/ /g; $s =~ s/^ | $//g;
    if (length($s) > $l) { $s = substr($s, 0, $l - 1); $s =~ s/\s+\S*$// if $s =~ /\s/; $s .= "\x{2026}" }
    print "$s\n"' "$1"
}

# summary_title < block : the TITLE line, without a Conventional Commits type.
summary_title() {
  sed -n 's/^TITLE:[[:space:]]*//p' | head -n 1 | sed -E 's/^[a-z]+(\([^)]*\))?!?:[[:space:]]+//' | shorten 72
}

# summary_section NAME < block : the text under the heading NAME, up to the
# next heading, without leading or trailing blank lines. Headings of any level,
# or a line that is only **NAME**, match; case and a trailing colon are ignored.
summary_section() {
  awk -v want="$1" '
    function key(s) { sub(/^[ \t]*#+[ \t]*/, "", s); gsub(/\*\*/, "", s); sub(/[ \t:]+$/, "", s); sub(/^[ \t]+/, "", s); return tolower(s) }
    /^[ \t]*#+[ \t]/ || /^[ \t]*\*\*[^*]+\*\*:?[ \t]*$/ { on = (key($0) == tolower(want)); next }
    on { buf[++n] = $0 }
    END { s = 1; while (s <= n && buf[s] ~ /^[ \t]*$/) s++
          e = n; while (e >= s && buf[e] ~ /^[ \t]*$/) e--
          for (i = s; i <= e; i++) print buf[i] }'
}

# bullets MAX POINTER < text : the bullet items ("- ", "* ", "1. "), an indented
# line continuing the one before, as "- item" lines, each at most 400 characters.
# Past MAX, one last line says how many more there are and where (POINTER).
bullets() {
  awk '
    /^[ \t]*([-*+]|[0-9]+[.)])[ \t]+/ { if (cur != "") print cur; cur = $0; sub(/^[ \t]*([-*+]|[0-9]+[.)])[ \t]+/, "", cur); next }
    /^[ \t]+[^ \t]/ && cur != "" { l = $0; sub(/^[ \t]+/, "", l); cur = cur " " l; next }
    { if (cur != "") print cur; cur = "" }
    END { if (cur != "") print cur }' | {
    n=0; more=0
    while IFS= read -r item; do
      n=$((n + 1))
      if [ "$n" -le "$1" ]; then printf -- '- %s\n' "$(printf '%s' "$item" | shorten 400)"; else more=$((more + 1)); fi
    done
    [ "$more" -eq 0 ] || printf -- '- ... %s more: %s\n' "$more" "$2"
  }
}

# replace_region FILE < region : FILE with the text between the region markers
# replaced. Prints nothing (and fails) when FILE has no region.
replace_region() {
  REGION="$(cat)" perl -0777 -e '
    my $t = do { local $/; open my $f, "<", $ARGV[0] or exit 1; <$f> };
    my ($b, $e) = ("<!-- factory-summary:begin -->", "<!-- factory-summary:end -->");
    my $i = index($t, $b); my $j = index($t, $e);
    exit 1 if $i < 0 || $j < $i;
    print substr($t, 0, $i), $ENV{REGION}, substr($t, $j + length $e);' "$1"
}
