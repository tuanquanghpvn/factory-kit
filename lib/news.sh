# shellcheck shell=bash
# shellcheck disable=SC2034,SC2154  # variables are shared with the scripts that source this file
# News for the sessions that listen, Telegram and the webhook.
# Sourced by lib/common.sh, never executed. Bash 3.2 compatible.

# What the sessions that listen (factory loop wait --news) tell the human. <data>/news.jsonl gets
# one line for each piece of news and is never rewritten: the number of a line is its id.
# <data>/news-told holds the last id that a session told.
news_count() { local n=0; [ ! -f "$1/news.jsonl" ] || n="$(wc -l < "$1/news.jsonl" | tr -d ' ')"; echo "$n"; } # DATA
news_told() { # DATA ; from the start again when the file was removed
  local n; n="$(cat "$1/news-told" 2>/dev/null)" || n=0
  case "$n" in ''|*[!0-9]*) n=0 ;; esac
  [ "$n" -le "$(news_count "$1")" ] || n=0
  echo "$n"
}
news_mark_told() { # DATA ID : never backwards, since several sessions can listen
  [ "$2" -gt "$(news_told "$1")" ] && [ "$2" -le "$(news_count "$1")" ] || return 0
  printf '%s\n' "$2" > "$1/news-told"
}
news_after() { # DATA ID : JSON array; a last line that is still being written is left out
  [ -f "$1/news.jsonl" ] || { echo '[]'; return 0; }
  jq -R -s -c --argjson after "$2" 'split("\n")[:-1] | to_entries | map(select(.key >= $after)
    | (.key + 1) as $id | .value | (fromjson? // empty) | {id: $id} + .)' "$1/news.jsonl"
}
# news_add KIND TITLE MESSAGE [LINK] : for this repository; with NEWS_SCOPE=all also for every
# other one where the loop is on. Never stops a run.
news_add() {
  local line dirs="$FACTORY_STATE_DIR" key co d
  line="$(jq -n -c --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg k "$1" --arg t "$(printf '%s' "$2" | scrub_secrets)" \
      --arg m "$(printf '%s' "$3" | scrub_secrets)" --arg l "${4:-}" '
    def clean: explode | map(if . < 32 or (. >= 127 and . <= 159) then 32 else . end) | implode;
    {at: $at, kind: $k, title: ($t | clean), message: ($m | clean), link: (if $l == "" then null else ($l | clean) end)}')" || return 0
  if [ "${NEWS_SCOPE:-}" = all ]; then
    while IFS="$(printf '\t')" read -r key co; do
      d="$HUB_DIR/repos/$key"
      if [ "$d" != "$FACTORY_STATE_DIR" ] && loops_in "$key"; then dirs="$dirs
$d"; fi
    done < <(hub_repos)
  fi
  while IFS= read -r d; do
    [ -n "$d" ] && [ -d "$d" ] || continue
    printf '%s\n' "$line" >> "$d/news.jsonl" || true
  done <<<"$dirs"
}
# news_started TITLE MESSAGE [LINK] : work began. Only for the sessions, and Telegram without a sound.
news_started() { news_add started "$@"; telegram_send "$1" "$2" "${3:-}" quiet; }

# Telegram, set up by factory telegram setup: <hub>/telegram.conf holds the bot's token and the
# chat, a line each, for this user only.
# telegram_api TOKEN METHOD SECONDS < JSON : the token stays out of curl's arguments, which every
# user of the machine can see.
telegram_api() {
  curl -sS -m "$3" -H 'Content-Type: application/json' --data-binary @- \
    --config <(printf 'url = "https://api.telegram.org/bot%s/%s"\n' "$1" "$2") 2>/dev/null
}
# telegram_send TITLE MESSAGE [LINK] [quiet] : 1 when it was not delivered and Telegram is set up.
telegram_send_now() {
  local token chat
  token="$(sed -n 1p "$HUB_DIR/telegram.conf")"; chat="$(sed -n 2p "$HUB_DIR/telegram.conf")"
  jq -n --arg c "$chat" --arg t "$(printf '%s\n%s' "$1" "$2" | scrub_secrets)" --arg r "${FACTORY_REPO_KEY/__//}" --arg l "${3:-}" --arg q "${4:-}" \
      '{chat_id: $c, text: ([$t, $r, $l] | map(select(. != "")) | join("\n") | .[:4000]), disable_notification: ($q == "quiet")}' \
    | telegram_api "$token" sendMessage 10 | jq -e '.ok == true' >/dev/null 2>&1
}
telegram_send() {
  [ -f "$HUB_DIR/telegram.conf" ] && command -v curl >/dev/null 2>&1 || return 0
  telegram_send_now "$@" || true
}

notify() { # $1 title $2 message [$3 link] ; NEWS_OFF=1: not for the sessions and Telegram
  if [ -z "${NEWS_OFF:-}" ]; then news_add news "$@"; telegram_send "$@"; fi
  notify_webhook "$@"
  [ "${NOTIFY:-true}" = true ] || return 0
  command -v osascript >/dev/null 2>&1 || return 0
  osascript -e "display notification \"${2//\"/\'}\" with title \"${1//\"/\'}\"" >/dev/null 2>&1 || true
}

# notify_webhook TITLE MESSAGE [LINK] : POST to NOTIFY_WEBHOOK, for a phone. A Slack
# incoming webhook gets {"text": ...}; anything else (ntfy.sh, a self-hosted ntfy) gets
# the plain text, with the title and link as ntfy headers. Secrets are scrubbed; a
# failure never stops a run.
notify_webhook() {
  [ -n "${NOTIFY_WEBHOOK:-}" ] || return 0
  command -v curl >/dev/null 2>&1 || return 0
  local title msg link="${3:-}"
  title="$(printf '%s' "$1" | scrub_secrets)"; msg="$(printf '%s' "$2" | scrub_secrets)"
  case "$NOTIFY_WEBHOOK" in
    https://hooks.slack.com/*)
      jq -n --arg t "*$title*  $msg${link:+  $link}" '{text: $t}' \
        | curl -fsS -m 10 -H 'Content-Type: application/json' --data-binary @- "$NOTIFY_WEBHOOK" >/dev/null 2>&1 || true ;;
    *)
      printf '%s%s' "$msg" "${link:+
$link}" | curl -fsS -m 10 -H "Title: $title" ${link:+-H "Click: $link"} --data-binary @- "$NOTIFY_WEBHOOK" >/dev/null 2>&1 || true ;;
  esac
}
