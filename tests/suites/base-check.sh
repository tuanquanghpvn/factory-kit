#!/usr/bin/env bash
# weight: 110
# covers: src/run/base-check.ts src/run/side.ts src/lib/merges.ts
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

# bw [SETTING...] : a world with these settings.
bw() { setup; C="$FAKE_CLAUDE_DIR"; [ $# -eq 0 ] || printf '%s\n' "$@" >> "$ST/config.conf"; }
# meanwhile WHAT : the run, and WHAT happens on origin while the implementer works.
meanwhile() { during "$@"; RJ="$(last_run_dir)/run.json"; }
tries() { find "$(last_run_dir)" -name 'gates-base-[0-9]*.log' | wc -l | tr -d ' '; }
at_tip() { printf '`main`@`%s`' "$(cut -c1-12 <<<"$M")"; }
ALSO="Gates also green when merged with"
# A test of the base that is red with mul, until the author's next commit (extra-commit-N of the fake).
needs_extra() {
  also_on_main test/extra.test.js "const src = require('node:fs').readFileSync(require.resolve('../src/math.js'), 'utf8');
require('node:test')('mul comes with an extra', () => require('node:assert').ok(!src.includes('mul') || src.includes('// extra')));"
}

echo "== the base did not move, or the change is not to be tried on it"
bw; git worktree add -q --detach "$WTD/feat-1-side" HEAD; go good
check "the base did not move: nothing is tried, and nothing is said" 'accepted && [ "$(tries)" = 0 ] && ! pr_body | grep -q "$ALSO" && [ "$(rjq ".rounds[-1].base_checked")" = null ] && [ ! -e "$WTD/feat-1-side" ]'
check "a side worktree that a killed run left is dropped when the worktree is opened" 'accepted && ! git worktree list | grep -q -- "-side"'
bw BASE_CHECK=false; meanwhile also_on_main NOTES.md "a note"
check "BASE_CHECK=false: the same with a base that moved" 'accepted && [ "$(tries)" = 0 ] && ! pr_body | grep -q "$ALSO"'
stack_setup; C="$FAKE_CLAUDE_DIR"; run good "$T1"; gh issue edit 1 --remove-label factory:ready-to-implement >/dev/null; T=""
# A commit on the branch that the second task builds on.
first_moves() { T="$(git -C "$ORIGIN" -c user.name=t -c user.email=t@t commit-tree "factory/feat-$T1^{tree}" -p "factory/feat-$T1" -m mine)"; git -C "$ORIGIN" update-ref "refs/heads/factory/feat-$T1" "$T"; }
SCENARIO=pow; meanwhile first_moves; SCENARIO=""
check "a stacked pull request, whose base moved: not tried" 'accepted && [ -n "$T" ] && [ "$(rjq .base)" = "factory/feat-$T1" ] && [ "$(tries)" = 0 ] && ! pr_body | grep -q "$ALSO"'

echo "== green with the base as it is now"
bw; meanwhile also_on_main NOTES.md "a note"
check "tried once, and run.json has the commit" 'accepted && [ "$(tries)" = 1 ] && [ "$(rjq ".rounds[-1].base_checked")" = "$M" ] && [ "$(calls implementer)" = 1 ]'
check "the pull request says so, under How it was checked" 'section "How it was checked" | grep -qxF -- "- $ALSO $(at_tip)"'
check "the branch got no merge commit, and nothing of the base" 'git fetch -q origin && [ -z "$(git rev-list --merges origin/factory/feat-1)" ] && ! git cat-file -e origin/factory/feat-1:NOTES.md 2>/dev/null'
check "the side worktree is gone" '[ ! -e "$WTD/feat-1-side" ] && ! git worktree list | grep -q -- "-side"'

bw 'REVIEWERS="codex"'; f important true null "" | result 1; says_in findings-reply-1 "F1: declined — the spec asks for it"; touch "$C/findings-nocommit-1"
meanwhile also_on_main NOTES.md "a note"
check "a findings turn that changes nothing: not tried again, and still said" 'accepted && [ "$(calls implementer)" = 2 ] && [ "$(tries)" = 1 ] && [ "$(rjq ".rounds[1].base_checked")" = "$M" ] && pr_body | grep -qF "$ALSO"'

echo "== red only together with the base"
bw; touch "$C/extra-commit-2"; meanwhile needs_extra
P="$C/implementer-2.prompt"
check "the author gets it back, with the commit and the output" '[ "$(calls implementer)" = 2 ] && grep -q "red once" "$P" && grep -q "Do not merge or rebase" "$P" && grep -qF "$(at_tip)" "$P" && grep -qF "git diff HEAD...$M" "$P" && grep -q "mul comes with an extra" "$P"'
check "its fix is tried again, and accepted in round 2" 'accepted && [ "$(rjq ".rounds | length")" = 2 ] && [ "$(rjq "[.rounds[] | .base_checked // \"-\"] | join(\" \")")" = "- $M" ] && [ "$(tries)" = 2 ] && pr_body | grep -qF "$ALSO"'
check "the base alone was checked once" '[ -e "$(last_run_dir)/gates-base-alone-1.log" ] && [ ! -e "$(last_run_dir)/gates-base-alone-2.log" ]'
bw; touch "$C/extra-commit-3"; meanwhile needs_extra
check "a turn that changes nothing gets it back again, without another try" 'accepted && [ "$(calls implementer)" = 3 ] && [ ! -e "$(last_run_dir)/gates-base-2.log" ] && grep -q "Do not merge or rebase" "$C/implementer-3.prompt"'

echo "== it cannot be tried: the run goes on, and the pull request says why"
bw; meanwhile also_on_main test/broken.test.js "throw new Error('the base is broken');"
check "the base is red by itself" 'accepted && [ "$(calls implementer)" = 1 ] && section "What to check" | grep -qxF -- "- $(at_tip) is red by itself (\`test\`), so this change was not tried on it." && ! pr_body | grep -q "$ALSO"'
check "what the verifier flagged is still there" 'section "What to check" | grep -q "no overflow handling" && ! section "What to check" | grep -q "Nothing flagged"'
bw; meanwhile on_main other
check "a conflict" 'accepted && [ "$(tries)" = 0 ] && section "What to check" | grep -qxF -- "- This branch conflicts with $(at_tip) in \`src/math.js\`, so it was not tried on it."'
bw; meanwhile git -C "$ORIGIN" update-ref -d refs/heads/main
check "the base cannot be fetched" 'accepted && [ "$(tries)" = 0 ] && section "What to check" | grep -qxF -- "- This change was not tried on the current base: \`main\` could not be fetched."'
# The first fetch of step 8a fails; the others of a run name the branch in another way.
bw; mkdir "$W/bin"; printf '#!/usr/bin/env bash\ncase "$*" in *"fetch -q origin +refs/heads/main:"*) if (set -C; : > "%s") 2>/dev/null; then exit 1; fi ;; esac\nexec "%s" "$@"\n' "$W/away" "$(command -v git)" > "$W/bin/git"
chmod +x "$W/bin/git"; PATH="$W/bin:$PATH"; meanwhile also_on_main NOTES.md "a note"
check "the fetch fails for a moment: tried once more, and nothing is said" 'accepted && [ -e "$W/away" ] && [ "$(tries)" = 1 ] && pr_body | grep -qF "$ALSO $(at_tip)" && ! pr_body | grep -q "could not be fetched"'
bw; meanwhile also_on_main package-lock.json "not a lockfile"
check "the setup fails there" 'accepted && [ "$(tries)" = 0 ] && section "What to check" | grep -q "was not tried on the current base: the setup of the side worktree failed (setup-side.log)"'
# The setup of the side worktree fails the first time only.
bw 'REVIEWERS="codex"'; echo "SETUP_CMD='case \$PWD in *-side) [ -e \"$C/once\" ] || { touch \"$C/once\"; exit 1; } ;; esac'" >> "$ST/config.conf"
f important true null "" | result 1; says_in findings-reply-1 "F1: declined — the spec asks for it"; touch "$C/findings-nocommit-1"
meanwhile also_on_main NOTES.md "a note"
check "what could not be told is tried again, with the same commits" 'accepted && [ -e "$C/once" ] && [ "$(calls implementer)" = 2 ] && [ "$(rjq "[.rounds[] | .base_checked // \"-\"] | join(\" \")")" = "- $M" ] && [ "$(tries)" = 1 ] && ! section "What to check" | grep -q "was not tried"'

finish
