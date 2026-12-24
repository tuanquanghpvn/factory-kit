#!/usr/bin/env bash
# weight: 120
# shellcheck disable=SC2016,SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"

tried() { rjq '[.tester[]? | .result] | join(",")'; }
# png TEXT : the smallest whole picture, with TEXT (10 characters) as its data.
png() { printf '\211PNG\r\n\032\n\000\000\000\015IHDR1234567890123crc.\000\000\000\012IDAT%scrc.\000\000\000\000IENDcrc.' "$1"; }
# on_github : origin is git@github.com:me/demo.git, through an ssh that takes github.com to the remote of this world,
# and any other host to $W/elsewhere.
on_github() {
  git init -q --bare "$W/elsewhere/me/demo.git"
  printf '#!/bin/sh\ncase "$1" in *@github.com) cd "%s/remote" ;; *) cd "%s/elsewhere" ;; esac && eval "git ${2#git-}"\n' "$W" "$W" > "$W/ssh"; chmod +x "$W/ssh"
  git config core.sshCommand "$W/ssh"; git config ssh.variant simple; git remote set-url origin git@github.com:me/demo.git
}
# shoot FILE... : what the tester does: it takes these pictures and names them in its reply.
shoot() {
  local f list=""
  for f in "$@"; do list="$list,{\"file\":\"$f\",\"shows\":\"What $f shows @someone\",\"how\":\"Open /$f\"}"; done
  says_in tester-do "for f in $*; do cp \"\$D/after.png\" \"\$FACTORY_SCREENSHOTS/\$f\"; done"; png "after 1234" > "$C/after.png"; png "before 123" > "$C/before.png"
  says_in tester-result-1 "{\"criteria\":[{\"number\":1,\"result\":\"pass\",\"saw\":\"It.\"}],\"pictures\":[${list#,}]}"
}
BEFORE='cp "$D/before.png" "$FACTORY_SCREENSHOTS/list.png"; echo junk > "$FACTORY_SCREENSHOTS/new.png"; echo stray > stray.txt; echo "// changed" >> src/math.js'
refs() { git ls-remote "$ORIGIN" 'refs/factory/*' | cut -f2; }
in_ref() { git --git-dir="$ORIGIN" show "$(refs):$1"; }
shots() { ls "$(last_run_dir)/tester/1/$1" 2>/dev/null | paste -sd" " -; }
stays() { accepted && [ -z "$(refs)" ] && pr_body | grep -qx "[0-9]* screenshots\{0,1\} in the run's folder on the machine that ran it\." && ! pr_body | grep -q '!\['; }

echo "== pictures stay on this machine"
tw; shoot list.png; go good
check "by default: no second session, nothing pushed, nothing shown" 'stays && [ "$(calls tester) $(starts) $(shots screenshots)$(shots before)" = "1 1 list.png" ] && ! grep -q "pictures stay" <<<"$OUT"'
check "the run knows them" '[ "$(rjq ".tester[0].pictures | [.after, .before] | join(\" \")")" = "1 0" ] && [ "$(jq -r ".pictures[0].shows" "$(last_run_dir)/tester/1/report.json")" = "What list.png shows @someone" ]'
for v in PUBLIC INTERNAL ""; do
  tw PR_PICTURES=true; on_github; shoot list.png; FAKE_GH_VISIBILITY="${v:-UNKNOWN}" go good
  check "PR_PICTURES=true, but the repository is ${v:-of unknown visibility}" 'stays && grep -q "the pictures stay on this machine: the repository is" <<<"$OUT"'
done
tw; echo PR_PICTURES=true >> .factory/config.conf; echo BEFORE_PICTURES=true >> .factory/config.conf; git commit -qam x; git push -q origin main; shoot list.png; go good
check "the repository cannot turn either on" 'stays && [ "$(calls tester)" = 1 ]'
tw PR_PICTURES=true; on_github; git init -q --bare "$W/remote/other/place.git"; git remote set-url --push origin git@github.com:other/place.git; shoot list.png; go good
check "origin pushes to another repository: not there either" '[ -z "$(refs)" ] && [ -z "$(git ls-remote "$W/remote/other/place.git" "refs/factory/*")" ] && grep -q "origin does not push to github.com/me/demo alone" <<<"$OUT"'
tw PR_PICTURES=true; on_github; git remote set-url --push origin git@evil.test:me/demo.git; shoot list.png; go good
check "to the same name on another host: not there either" 'git --git-dir="$W/elsewhere/me/demo.git" rev-parse -q --verify "refs/heads/$(rjq .branch)" >/dev/null && [ -z "$(refs)" ] && [ -z "$(git ls-remote "$W/elsewhere/me/demo.git" "refs/factory/*")" ] && grep -q "origin does not push to github.com/me/demo alone" <<<"$OUT"'
tw PR_PICTURES=true; shoot list.png; go good
check "a remote without a host: not there either" 'stays && grep -q "origin does not push to" <<<"$OUT"'
tw PR_PICTURES=true; on_github; shoot list.png; printf '#!/bin/sh\nwhile read -r _ _ ref; do case "$ref" in refs/factory/*) exit 1 ;; esac; done\n' > "$ORIGIN/hooks/pre-receive"; chmod +x "$ORIGIN/hooks/pre-receive"; go good
check "origin refuses them: the pull request opens without" 'stays && grep -q "origin did not take refs/factory/pictures/" <<<"$OUT"'

tw; shoot list.png closed.png; echo 'chmod 0 "$FACTORY_SCREENSHOTS/closed.png"' >> "$C/tester-do"; go good
check "one that cannot be read is left out, and the run goes on" 'accepted && [ "$(tried) $(shots screenshots)" = "pass list.png" ] && [ "$(rjq ".tester[0] | [.screenshots, .pictures.after] | join(\" \")")" = "1 1" ] && grep -q "closed.png cannot be read" <<<"$OUT"'

echo "== in a private repository, turned on"
tw PR_PICTURES=true BEFORE_PICTURES=true; on_github; shoot list.png new.png; says_in before-do "$BEFORE"; go good
check "the same pictures from the app before the change, in a short session of its own" 'accepted && [ "$(calls tester) $(starts)" = "2 2" ] && grep -q "^no mul on " "$C/before.app" && grep -q "^mul 6 on " "$C/tester-1.app" && [ "$(shots before)" = "list.png new.png" ] && app_gone'
check "its prompt has what to take, nothing unfilled" 'grep -q "^list.png: What list.png shows" "$C/before.prompt" && grep -q "how to get there: Open /list.png" "$C/before.prompt" && ! grep -q "{{" "$C/before.prompt"'
check "what it leaves in the worktree is no part of the change" '! git show "origin/$(rjq .branch):stray.txt" >/dev/null 2>&1 && ! git show "origin/$(rjq .branch):src/math.js" | grep -q changed && ! git worktree list | grep -q -- "-base"'
check "on a ref of the run, no branch, only the pictures" '[ "$(refs)" = "refs/factory/pictures/$(rjq .run_id)" ] && [ "$(rjq .pictures_ref)" = "$(refs)" ] && [ "$(git --git-dir="$ORIGIN" ls-tree -r --name-only "$(refs)" | paste -sd" " -)" = "1-after.png 1-before.png 2-after.png" ] && in_ref 1-before.png | grep -aq "before 123" && in_ref 1-after.png | grep -aq "after 1234"'
SHA="$(git ls-remote "$ORIGIN" 'refs/factory/*' | cut -f1)"
check "the pull request shows both, and says where there is none" 'pr_body | grep -qF "](https://github.com/me/demo/blob/$SHA/1-before.png?raw=true) |" && pr_body | grep -qF "](https://github.com/me/demo/blob/$SHA/1-after.png?raw=true) |" && pr_body | grep "2-after.png" | grep -qF "| no picture |" && pr_body | grep -q "Who can read this repository can see them" && ! pr_body | grep -q "@someone"'
check "the commit names nobody" '[ "$(git --git-dir="$ORIGIN" log --format="%an %ae %P" "$(refs)" --)" = "factory factory@localhost " ]'
check "the run counts them" '[ "$(rjq ".tester[0].pictures | [.after, .before] | join(\" \")")" = "2 1" ]'

echo "== the pictures before the change never decide anything"
tw BEFORE_PICTURES=true; go good
check "nothing to compare: no second session" 'accepted && [ "$(calls tester) $(starts)" = "1 1" ]'
tw BEFORE_PICTURES=true MAX_ROUNDS=1; shoot list.png; says_in tester-result-1 '{"criteria":[{"number":1,"result":"fail","steps":["a"],"expected":"b","actual":"c"}],"pictures":[{"file":"list.png","shows":"x"}]}'; go good
check "something failed: none either" '[ "$RC" -eq 6 ] && [ "$(calls tester)" = 1 ]'
tw BEFORE_PICTURES=true; shoot list.png; says_in before-do "$BEFORE"; touch "$C/before-error"; go good
check "its session fails: the result stands, without them" 'accepted && [ "$(tried)" = pass ] && [ "$(shots screenshots)|$(shots before)" = "list.png|" ] && [ "$(rjq ".tester[0].pictures.before")" = 0 ]'
tw BEFORE_PICTURES=true 'APP_START_CMD="[ -e test/mul.test.js ] || exit 1; exec node app.js"'; shoot list.png; go good
check "the app does not start on the base commit: the same" 'accepted && [ "$(tried) $(calls tester)" = "pass 1" ] && grep -q "no pictures of it" <<<"$OUT" && app_gone'
tw BEFORE_PICTURES=true; shoot list.png; says_in before-do 'git -c user.name=t -c user.email=t@t commit -q --allow-empty -m "by the tester"'; go good
check "a commit of its own is undone" 'accepted && ! git log --format=%s "origin/$(rjq .branch)" | grep -q "by the tester"'

tw BEFORE_PICTURES=true; shoot list.png; says_in before-do ': > "$D/before-runs"; sleep 60'
FAKE_SCENARIO=good "${B}factory-run" > "$W/out" 2>&1 & RUN=$!
until_so() { local i; for i in $(seq 1 300); do eval "$1" && return 0; sleep 0.2; done; return 1; }
until_so '[ -e "$C/before-runs" ]'; kill -TERM "$RUN"; wait "$RUN"; RC=$?
check "stopped while it works: the app and the worktree of the base commit go too" '[ "$RC" -ne 0 ] && app_gone && ! git worktree list | grep -q -- "-base" && [ "$(calls verifier)" = 0 ]'

echo "== the flow before and after, from the verifier"
setup; C="$FAKE_CLAUDE_DIR"; go good
check "most changes have none" 'accepted && ! pr_body | grep -q "mermaid\|How the flow" && grep -q "alters a flow or a structure" "$C/verifier-1.prompt"'
setup; C="$FAKE_CLAUDE_DIR"; says_in flow '## Flow
Orders wait in a queue now.
Before:
- API -> Database: saves "it"
After:
- API -> Queue: hands over
- Queue -> Database: saves "it"'; go good
check "two diagrams that the runner wrote, and the words" 'accepted && pr_body | grep -qx "## How the flow changes" && pr_body | grep -qx "Orders wait in a queue now\." && [ "$(pr_body | grep -c "^flowchart LR")" = 2 ] && pr_body | grep -qF "n1 -->|\"saves '"'it'"'\"| n2"'
setup; C="$FAKE_CLAUDE_DIR"; says_in flow '## Flow
Words.
Before:
- A -> B
After:
```mermaid
flowchart LR
click n1 "https://x.test"
```'; go good
check "anything else is left out, and the log says why" 'accepted && ! pr_body | grep -q "mermaid\|x\.test\|How the flow" && grep -q "flow is left out: not a step" <<<"$OUT" && pr_body | grep -q "^## What to check"'

echo "== factory explain"
tw BEFORE_PICTURES=true; shoot list.png; says_in before-do "$BEFORE"; go good; git ls-remote "$ORIGIN" > "$W/refs"; cp "$FAKE_GH_DIR/prs.json" "$W/prs"
J="$(factory-explain 100)"; PAGE="$(jq -r .page <<<"$J")"
check "what is known here: the run, the report, the pictures by name" '[ "$(jq -r "[.number, (.runs | length), ([.pictures[].name] | join(\",\")), .page_exists] | join(\" \")" <<<"$J")" = "100 1 1-before,1-after false" ] && [ -f "$(jq -r .tester.report <<<"$J")" ] && [ "$(jq -r .tester.sha <<<"$J")" = "$(rjq .head_sha)" ]'
printf '<p>New.</p><img alt="now" src="picture:1-after">' > "$W/body.html"
OUT="$(factory-explain 100 --page "$W/body.html" 2>&1)"; RC=$?
check "a page of its own in the hub, with the picture in it, only for this user" '[ "$RC" -eq 0 ] && [ "$OUT" = "$PAGE" ] && [ "${PAGE%/*}" = "$(cd "$FACTORY_HUB_DIR" && pwd -P)/pages" ] && grep -q "<img src=\"data:image/png;base64,iVBOR[^>]* alt=\"now\">" "$PAGE" && [ "$(ls -l "$PAGE" | cut -c1-10)" = "-rw-------" ]'
for good in "<img src=picture:1-after>" "<img src = 'picture:1-after' alt='src=x'>" '<img alt="a > src=b" src="picture:1-after">'; do
  printf '<p>New.</p>%s' "$good" > "$W/good.html"; check "filled in: $good" 'factory-explain 100 --page "$W/good.html" >/dev/null 2>&1 && grep -q "src *= *\"data:image/png;base64,iVBOR" "$PAGE" && ! grep -q "picture:" "$PAGE"'
done
check "it loads nothing and runs nothing" 'grep -q "Content-Security-Policy\" content=\"default-src '"'none'"'" "$PAGE"'
check "nothing was published" 'git ls-remote "$ORIGIN" | cmp -s - "$W/refs" && cmp -s "$FAKE_GH_DIR/prs.json" "$W/prs"'
for bad in '<script>x</script>' '<META http-equiv=refresh>' '< iframe src=x>' '</body>' '<img src="picture:9-after">' '<img alt="x">' '<img src="https://x.test/a.png">' '<img alt="a > b" src="1-after">' '<svg><image href="picture:1-after"/></svg>'; do
  printf '%s' "$bad" > "$W/bad.html"; check "refused: $bad" '! factory-explain 100 --page "$W/bad.html" >/dev/null 2>&1 && grep -q "New\." "$PAGE"'
done
check "a number that is no pull request, or none" '! factory-explain 1 >/dev/null 2>&1 && ! factory-explain x >/dev/null 2>&1 && factory-explain --help | grep -q -- "--page FILE"'

finish
