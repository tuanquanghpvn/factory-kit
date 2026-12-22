# shellcheck shell=bash
# What decides whether a change passes: lint, type and test configuration, and the parts of
# package.json, pyproject.toml and Cargo.toml that do the same. An agent may not change it on its
# own, or it could pass by checking less. Sourced by lib/common.sh.

# is_check_file PATH : it configures the checks (CHECK_GLOBS).
is_check_file() {
  local g
  set -f
  for g in ${CHECK_GLOBS:-}; do
    if glob_match "$1" "$g"; then set +f; return 0; fi
  done
  set +f
  return 1
}

# is_manifest PATH : a file of which only a part decides the checks.
is_manifest() { case "${1##*/}" in package.json|pyproject.toml|Cargo.toml) return 0 ;; esac; return 1; }

# manifest_changed NAME OLD_FILE NEW_FILE : what changed in that part, on one line; else nothing.
manifest_changed() {
  local re
  case "$1" in
    package.json)
      # The scripts that gates.sh runs count also when they are new: they replace its own choice.
      jq -rn --slurpfile o "$2" --slurpfile n "$3" '
        ["typecheck", "lint", "test", "build"] as $gates
        | ($o[0].scripts // {}) as $os | ($n[0].scripts // {}) as $ns
        | [ ($os | keys[] | select($ns[.] != $os[.]) | "script " + .),
            ($ns | keys[] | . as $k | select($os | has($k) | not)
              | select(any($gates[]; . == $k)
                  or any((($os | keys) + $gates)[]; $k == "pre" + . or $k == "post" + .)) | "script " + .),
            ("jest", "vitest", "mocha", "ava", "nyc", "c8", "eslintConfig", "eslintIgnore", "prettier"
              | select($o[0][.] != $n[0][.])) ] | join(", ")' 2>/dev/null || echo "not readable as JSON" ;;
    *)
      case "$1" in
        pyproject.toml) re='^[[]+ *tool[.](pytest|ruff|mypy|pyright|basedpyright|pylint|flake8|coverage|black|isort)[] .]' ;;
        *)              re='^[[]+ *(workspace[.])?lints[] .]' ;;
      esac
      [ "$(toml_sections "$re" < "$2")" = "$(toml_sections "$re" < "$3")" ] || echo "check settings" ;;
  esac
}

# toml_sections REGEX < toml : the tables whose header matches, without comments and empty lines.
toml_sections() {
  awk -v re="$1" '{ sub(/\r$/, "") } /^[[:space:]]*(#|$)/ { next } /^[[]/ { on = ($0 ~ re) } on'
}

# check_changes DIR BASE HEAD : one line for each change to what decides the checks,
# "refused|noted<TAB>status<TAB>path<TAB>what". Noted: it came or went with its whole folder, so it
# rules over no code that was there before.
check_changes() {
  local dir="$1" base="$2" head="$3" st p at what kind old new
  old="$(mktemp)"; new="$(mktemp)"
  while IFS="$(printf '\t')" read -r st p; do
    [ -n "$p" ] || continue
    at="$(dirname "$p")"; kind=refused; what=""
    if is_manifest "$p"; then
      case "$st" in
        A) continue ;;
        D) what="deleted" ;;
        *) git -C "$dir" show "$base:$p" > "$old"; git -C "$dir" show "$head:$p" > "$new"
           what="$(manifest_changed "${p##*/}" "$old" "$new")" ;;
      esac
      [ -n "$what" ] || continue
    elif is_check_file "$p"; then
      # The rule for existing tests already covers one that is also a test file.
      if [ "$TESTS_ARE_LOAD_BEARING" = true ] && [ "$st" != A ] && is_test_file "$p"; then continue; fi
      what="configuration file"
    else continue; fi
    case "$st" in
      A) [ "$at" = . ] || git -C "$dir" cat-file -e "$base:$at" 2>/dev/null || kind=noted ;;
      D) [ "$at" = . ] || git -C "$dir" cat-file -e "$head:$at" 2>/dev/null || kind=noted ;;
    esac
    printf '%s\t%s\t%s\t%s\n' "$kind" "$st" "$p" "$what"
  done < <(git -C "$dir" -c core.quotePath=false diff --name-status --no-renames "$base" "$head")
  rm -f "$old" "$new"
}

# suppressions_added DIR BASE HEAD : "path:line: text" for each added line that switches a check off.
suppressions_added() {
  git -C "$1" -c core.quotePath=false diff -U0 --no-color --no-ext-diff --no-textconv --no-renames "$2" "$3" -- . ':!*.md' \
    | perl -ne '
      if (m{^\+\+\+ (?:b/)?(.*?)\t?$}) { $f = $1; next }
      if (/^@@ -\S+ \+(\d+)/) { $n = $1; next }
      next unless s/^\+//;
      my $l = $n++;
      next unless /eslint-disable|\@ts-(?:ignore|nocheck|expect-error)|biome-ignore|(?:istanbul|c8|v8) ignore|#\s*type:\s*ignore|#\s*noqa|pylint:\s*disable|\/\/\s*nolint|#!?\[(?:allow|ignore)\b|\b(?:it|test|describe|suite)\.(?:skip|only|todo)\b|\bx(?:it|describe)\s*\(|pytest\.mark\.(?:skip|xfail)|\bt\.Skip/;
      s/^\s+|\s+$//g; tr/`//d;
      print "$f:$l: ", substr($_, 0, 140), "\n";'
}
