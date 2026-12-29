#!/usr/bin/env bash
# weight: 60
# covers: src/lib/news.ts src/lib/news-text.ts src/lib/loop.ts src/loop/** src/commands/telegram.ts bin/factory-telegram
# shellcheck disable=SC2034,SC2154
# shellcheck source=../lib.sh
. "$(dirname "$0")/../lib.sh"
export FACTORY_BATCH_POLL=0.3
news() { "${B}factory-loop" wait --news "$@" 2>/dev/null; }

echo "== news: what sessions tell by themselves"
setup; echo WATCH=true >> "$ST/config.conf"
J="$(news --now)"
check "nothing happened yet: no news, and nothing makes the checks" 'jq -e ".news == [] and .questions == [] and .cursor == 0 and .loop.on and .loop.runner == null and (.ended | not)" <<<"$J" >/dev/null'
news --timeout 60 > "$W/n1.json" & LW=$!
until_so "[ -n \"\$(ls \"$ST/listeners\" 2>/dev/null)\" ]"; run good; wait "$LW"
check "a listening session is told that the issue started" 'jq -e ".news[0] | .kind == \"started\" and (.title | test(\"#1 started\")) and .message == \"Add mul\" and (.link | endswith(\"/issues/1\"))" "$W/n1.json" >/dev/null'
check "...and it leaves no listener behind" '[ -z "$(ls "$ST/listeners")" ]'
check "its line says what goes on with which issue, and keeps the title" 'head -n 1 "$ST/news.jsonl" | jq -e ".state == \"running\" and .issue == 1 and .title == \"Factory: #1 started\"" >/dev/null'
J="$(news --now)"
check "then that the draft PR is ready, with its link" 'jq -e ".news | length == 2 and (.[1].title | test(\"draft PR ready\")) and (.[1].link | test(\"/pull/\"))" <<<"$J" >/dev/null'
check "printed is not told: a session that was closed in between misses nothing" '[ "$(news --now | jq .cursor)" = 2 ] && [ "$(news --now | jq ".news | length")" = 2 ]'
news --now --after 2 >/dev/null
check "told: not repeated, in any session" '[ "$(news --now | jq -c .news)" = "[]" ]'
news --now --after 1 >/dev/null; news --now --after 99 >/dev/null
check "the place never goes back, nor past the end" '[ "$(cat "$ST/news-told")" = 2 ]'
printf '{"at":"x","kind":"news","title":"half' >> "$ST/news.jsonl"
check "a line that is still being written is not news yet" '[ "$(news --now | jq -c .news)" = "[]" ]'
sed -i.bak '3d' "$ST/news.jsonl"

N2="$(new_feature two)"; rm -f "$FAKE_CLAUDE_DIR/implementer.count"; run ask "$N2"
J="$(news --now)"; R="$(jq -r '.questions[0].run_id' <<<"$J")"
check "a question comes with the news that the issue needs you, and its text is not in the news" 'jq -e --argjson n "$N2" "(.news | last | .title | test(\"needs you\")) and .questions[0].issue == \$n and (.questions[0].question | test(\"half up\")) and (.news | tostring | test(\"half up\") | not)" <<<"$J" >/dev/null'
C="$(jq .cursor <<<"$J")"
check "told and seen: it waits again" 'news --after "$C" --seen "$R" --timeout 2 | jq -e ".news == [] and .questions == []" >/dev/null'
for i in $(seq 1 25); do jq -n -c --arg t "n$i" '{at: "x", kind: "news", title: $t, message: "", link: null}' >> "$ST/news.jsonl"; done
check "a long absence: the last 20, and how many before" 'news --now | jq -e ".older == 5 and (.news | length) == 20 and .news[19].title == \"n25\"" >/dev/null'
check "wrong arguments are refused" '! news --after x && ! "${B}factory-loop" wait --now >/dev/null 2>&1'

echo "== news: when nobody listens, and when the loop ends"
FACTORY_LISTEN_GRACE=2 "${B}factory-loop" run --session > "$W/run.txt" 2>&1; RC=$?
check "news waits and nobody listens: run --session ends and says what to start" '[ "$RC" -eq 0 ] && grep -q "no session listens" "$W/run.txt" && grep -qx "WATCH=true" "$ST/config.conf"'
news --now --after "$(news --now | jq .cursor)" >/dev/null
FACTORY_LISTEN_GRACE=2 "${B}factory-loop" run --session > "$W/run.txt" 2>&1 & LR=$!
until_so "grep -q 'loop: checks' \"$W/run.txt\""; news --seen "$R" --timeout 60 > "$W/n2.json" & LW=$!; sleep 5
check "no news: it goes on" 'kill -0 "$LR"'
kill "$LR"; wait "$LR" 2>/dev/null; wait "$LW"
check "the session that made the checks closes: another that listens is told" 'jq -e ".loop.on and .loop.runner == null and (.ended | not)" "$W/n2.json" >/dev/null'
"${B}factory-loop" stop >/dev/null 2>&1
check "the loop is off and nothing runs: said, and it ends" 'news --seen "$R" --timeout 30 | jq -e ".ended and (.loop.on | not)" >/dev/null'

echo "== news: what holds the loop back is told once"
setup; "${B}factory-loop" start >/dev/null 2>&1; run good; N2="$(new_feature two)"; echo 'MAX_REVIEW=1' >> "$ST/config.conf"
"${B}factory-watch" tick; "${B}factory-watch" tick
check "too many decisions wait: one piece of news, not one at every check" '[ "$(grep -c "starts nothing new" "$ST/news.jsonl")" = 1 ]'
unset FACTORY_BATCH_POLL

echo "== telegram"
setup; mkdir -p "$W/bin"; TOKEN="123456789:$(printf 'A%.0s' $(seq 1 35))"
# A curl that plays Telegram: a stranger presses Start first, then the human with the code of the link.
cat > "$W/bin/curl" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$FAKE_GH_DIR/curl.args"
cfg=""; while [ $# -gt 0 ]; do [ "$1" = --config ] && cfg="$(cat "$2")"; shift; done
# The body is on standard input, or in the config as curl reads it: \" and \\ are escaped.
body="$(sed -n 's/^data-binary = "\(.*\)"$/\1/p' <<<"$cfg" | sed 's/\\\(["\\]\)/\1/g')"; [ -n "$body" ] || body="$(cat)"
cfg="$(sed -n 's/^url = "\(.*\)"$/\1/p' <<<"$cfg")"; printf '%s\t%s\n' "${cfg##*/}" "$(jq -c . <<<"$body")" >> "$FAKE_GH_DIR/telegram.log"
[ ! -e "$FAKE_GH_DIR/telegram-down" ] || exit 7
case "$cfg" in
  *getMe*) echo '{"ok":true,"result":{"username":"my_factory_bot"}}' ;;
  *getUpdates*)
    if [ "$(jq .offset <<<"$body")" = 0 ]; then echo '{"ok":true,"result":[{"update_id":7,"message":{"text":"/start","chat":{"id":666,"type":"private"}}}]}'
    else code="$(sed -n 's/.*start=//p' "$FAKE_GH_DIR/setup.txt")"
      jq -n --arg c "/start $code" '{ok: true, result: [{update_id: 8, message: {text: $c, chat: {id: 42, type: "private"}}}]}'; fi ;;
  *) echo '{"ok":true}' ;;
esac
SH
chmod +x "$W/bin/curl"; export PATH="$W/bin:$PATH"; CONF="$FACTORY_HUB_DIR/telegram.conf"
check "not set up: test says how, and nothing is sent" '! "${B}factory-telegram" test > "$W/t.txt" 2>&1 && grep -q "telegram setup" "$W/t.txt" && [ ! -e "$FAKE_GH_DIR/telegram.log" ]'
check "what is no token is refused" '! "${B}factory-telegram" setup <<<"hello" >/dev/null 2>&1 && [ ! -e "$CONF" ]'
"${B}factory-telegram" setup <<<"$TOKEN" > "$FAKE_GH_DIR/setup.txt" 2>&1; RC=$?
check "setup: a link with a code, and the chat that sent the code, not the stranger's" '[ "$RC" -eq 0 ] && grep -Eq "https://t.me/my_factory_bot\?start=[0-9a-f]{24}$" "$FAKE_GH_DIR/setup.txt" && [ "$(sed -n 2p "$CONF")" = 42 ] && grep -q "Connected" "$FAKE_GH_DIR/telegram.log"'
check "the icon says who it is from: no prefix" '! grep -q "Factory:" "$FAKE_GH_DIR/telegram.log"'
check "the token: readable by you only, never printed nor in curl's arguments" '[ "$(ls -l "$CONF" | cut -c1-10)" = "-rw-------" ] && ! grep -q "$TOKEN" "$FAKE_GH_DIR/setup.txt" "$FAKE_GH_DIR/curl.args"'
: > "$FAKE_GH_DIR/telegram.log"; run good
sent() { cut -f2 "$FAKE_GH_DIR/telegram.log" | jq -s -e "$1" >/dev/null; }
# msg N SILENT LINE... : message N (-1: the last) went to the human's chat, as these lines and no other, SILENT or with a sound.
msg() { local n="$1" s="$2"; shift 2; cut -f2 "$FAKE_GH_DIR/telegram.log" | jq -s -e --argjson n "$n" --argjson s "$s" '.[$n] | .chat_id == "42" and .disable_notification == $s and (.text | split("\n")) == $ARGS.positional' --args "$@" >/dev/null; }
GH=https://github.com/me/demo; ISSUE="🔗 $GH/issues/1"; PR="🔗 $GH/pull/100"
check "an issue that starts, line by line, comes without a sound" 'sent "length == 2" && msg 0 true "🟢 Running — building the feature" "#1 Add mul" "" "👤 You: nothing to do" "⏭ Next: a message when the draft PR is ready, or when it needs you" "📦 me/demo" "$ISSUE"'
check "the draft PR comes with one, and says what you do" 'msg 1 false "🟡 Your turn — the draft PR is ready" "#1 Add mul" "" "👤 You: review it, then merge, request changes, or close" "📦 me/demo" "$PR"'
next_second; add_review me comment "Rename add."; request_changes; run usage-limit; rm -f "$FACTORY_HUB_DIR/watch/paused-until"
check "a review round: it runs again, without a sound" 'msg 2 true "🔁 Running again — addressing your review" "#1 Add mul" "" "👤 You: nothing to do" "⏭ Next: a message when the answers are on the PR, or when it needs you" "📦 me/demo" "$ISSUE"'
check "a usage limit: paused, without a sound" 'msg 3 true "⏸ Paused — Claude usage limit" "#1 Add mul" "" "👤 You: nothing to do" "⏭ Next: the loop starts it again around $(jq -nr "1999999999 | strflocaltime(\"%Y-%m-%d %H:%M\")")" "📦 me/demo" "$ISSUE"'
gh issue edit 1 --remove-label factory:changes-requested --add-label factory:awaiting-review
N2="$(new_feature "two $TOKEN")"; rm -f "$FAKE_CLAUDE_DIR/implementer.count"; run ask "$N2"
check "a question: with a sound, only that there is one and where to answer, and secrets are scrubbed" 'msg -1 false "🔴 Stopped — it has a question for you" "#$N2 two [REDACTED TOKEN]" "" "👤 You: answer on the issue, then put factory:ready-to-implement back" "📦 me/demo" "🔗 $GH/issues/$N2" && ! grep -q "$TOKEN\|half up" "$FAKE_GH_DIR/telegram.log" "$ST/news.jsonl"'
echo WATCH=true >> "$ST/config.conf"; for _ in 1 2; do FACTORY_STOPPED_GRACE=0 "${B}factory-loop" health >/dev/null 2>&1; done
check "the loop has stopped: about no issue, and red, as you must act on it" 'sent "last | (.disable_notification | not) and (.text | startswith(\"🔴 The loop has stopped\n\"))"'
N3="$(new_feature three)"; cp "$ST/config.conf" "$W/conf"; echo MAX_REVIEW=1 >> "$ST/config.conf"; "${B}factory-watch" tick >/dev/null 2>&1; mv "$W/conf" "$ST/config.conf"
check "it starts nothing new, as decisions wait for you: red too" 'sent "last.text | startswith(\"🔴 The loop starts nothing new\nwaiting for you: \")"'
: > "$FAKE_GH_DIR/telegram-down"; run good "$N3"
check "Telegram cannot be reached: the run goes on; test says so" '[ "$RC" -eq 0 ] && [ "$(labels_of "$N3")" = factory:awaiting-review ] && ! "${B}factory-telegram" test >/dev/null 2>&1'
"${B}factory-telegram" off >/dev/null
check "off: forgotten" '[ ! -e "$CONF" ]'

finish
