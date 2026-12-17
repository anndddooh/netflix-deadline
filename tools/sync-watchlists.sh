#!/bin/bash
# Chrome で Netflix / Prime Video のマイリストを順に開き、MIOSAME 拡張機能に同期させる。
# Chrome が起動していなければ起動し、終わったら開いたウィンドウ（と起動した Chrome）を閉じる。
#
#   tools/sync-watchlists.sh            両方
#   tools/sync-watchlists.sh prime      片方だけ（netflix / prime）
#
# 完了は、拡張機能がタブのタイトルに出す「MIOSAME:<ok|hold|error> <内容>」で検知する。
# 終了コード: 0=すべて同期済み / 1=保留・失敗あり（該当ウィンドウは開いたまま残す） / 2=実行できず

set -u

HASH='#miosame-sync'
NETFLIX_URL="${MIOSAME_NETFLIX_URL:-https://www.netflix.com/browse/my-list}"
PRIME_URL="${MIOSAME_PRIME_URL:-https://www.amazon.co.jp/gp/video/mystuff/watchlist}"
# 拡張機能を入れてあるプロフィールのフォルダ名（chrome://version の「プロフィール パス」の末尾）。
# 指定しないと、起動時のプロフィール選択画面で止まったり、別の人のプロフィールで開いたりする
PROFILE="${MIOSAME_CHROME_PROFILE:-Default}"
TIMEOUT="${MIOSAME_TIMEOUT:-240}"            # 1 サービスあたりの待ち時間（秒）
UNLOCK_WAIT="${MIOSAME_UNLOCK_WAIT:-43200}"  # 画面ロックの解除を待つ上限（秒）
LOCK_DIR="${TMPDIR:-/tmp}/miosame-sync.lock"
# 画面ロックの解除待ちを LINE で知らせるときの API と、拡張機能のペアリングトークンを書いたファイル。
# ファイルが無ければ知らせない
API_URL="${MIOSAME_API_URL:-https://netflix-deadline-api.annndddddooooooo.workers.dev}"
TOKEN_FILE="${MIOSAME_TOKEN_FILE:-$HOME/Library/Application Support/miosame/token}"

log() { echo "$(date '+%F %T') $*"; }
# 画面ロック中や許可待ちでは応答が返らないことがあるため、待たずに進む
notify() {
  osascript -e 'on run a' -e 'with timeout of 10 seconds' \
    -e 'display notification (item 1 of a) with title "MIOSAME 同期"' \
    -e 'end timeout' -e 'end run' "$1" >/dev/null 2>&1 &
}
fail() { log "$1"; notify "$1"; exit 2; }

# LINE に解除待ちを知らせる。トークンが他のプロセスから見えないよう、引数ではなく標準入力で curl に渡す
notify_line() {
  local token res
  [ -r "$TOKEN_FILE" ] || return 0
  token=$(tr -d '[:space:]' < "$TOKEN_FILE")
  [ -n "$token" ] || return 0
  if res=$(printf 'header = "Authorization: Bearer %s"\n' "$token" |
    curl -sS -m 15 -K - -X POST "$API_URL/api/line/notify-unlock" -w ' (%{http_code})' 2>&1) &&
    [ "${res##* }" = '(200)' ]; then
    log 'LINE に画面ロックの解除待ちを知らせました。'
  else
    log "LINE に知らせられませんでした: ${res//$'\n'/ }"
  fi
}

chrome_running() { pgrep -x 'Google Chrome' >/dev/null; }
screen_locked() { ioreg -n Root -d1 -a | grep -A1 CGSSessionScreenIsLocked | grep -q '<true/>'; }

# 画面ロックの解除を待つ（1 回のロックで UNLOCK_WAIT を超えて待ったら終了）。
# ロック中は Chrome がページを描かないため、拡張機能がマイリストを読み進められない
wait_unlock() {
  local waited=0
  screen_locked || return 0
  log '画面ロックの解除を待っています。'
  notify_line
  while screen_locked; do
    [ $waited -ge "$UNLOCK_WAIT" ] && fail '画面がロックされたままのため同期できませんでした。'
    sleep 30; waited=$((waited + 30))
  done
  log '画面ロックが解除されました。'
  caffeinate -u -t 5 # 消えていたディスプレイを点ける
}

tab_count() {
  osascript -e 'tell application "Google Chrome"' -e 'set n to 0' \
    -e 'repeat with w in windows' -e 'set n to n + (count of tabs of w)' -e 'end repeat' \
    -e 'return n' -e 'end tell' 2>/dev/null
}

# 起動中の Chrome に渡しても、そのプロフィールで新しいウィンドウが開く
chrome_open() { open -na 'Google Chrome' --args --profile-directory="$PROFILE" "$@"; }

window_ids() {
  osascript -e 'tell application "Google Chrome" to set x to id of windows' \
    -e "set AppleScript's text item delimiters to \" \"" -e 'return x as text' 2>/dev/null
}

# 専用ウィンドウで URL を開き、ウィンドウ ID を返す。
# AppleScript の make new window はプロフィールを選べないので、空のウィンドウを開いてから探す。
# 裏に隠れたページは描画が進まず同期できないため、Chrome を最前面に出す。
open_window() {
  local before id
  before=" $(window_ids) " || return 1
  chrome_open --new-window about:blank || return 1
  for _ in $(seq 1 40); do
    sleep 0.5
    for id in $(window_ids); do
      case "$before" in *" $id "*) continue ;; esac
      navigate "$id" "$1" && { echo "$id"; return 0; }
    done
  done
  return 1
}

# 空のウィンドウのときだけ URL を開く（同時にユーザーが開いたウィンドウは触らない）
navigate() {
  osascript - "$1" "$2" <<'AS' >/dev/null 2>&1
on run argv
  tell application "Google Chrome"
    set w to first window whose id is ((item 1 of argv) as integer)
    if URL of active tab of w is not "about:blank" then error "not blank"
    set URL of active tab of w to item 2 of argv
    set index of w to 1
    activate
  end tell
end run
AS
}

window_title() {
  osascript - "$1" <<'AS' 2>/dev/null
on run argv
  tell application "Google Chrome" to return title of active tab of (first window whose id is ((item 1 of argv) as integer))
end run
AS
}

close_window() {
  osascript - "$1" <<'AS' >/dev/null 2>&1
on run argv
  tell application "Google Chrome" to close (first window whose id is ((item 1 of argv) as integer))
end run
AS
}

# 1 サービスを同期する。結果を STATUS / DETAIL / WIN に入れる
sync_once() {
  local title deadline
  STATUS=error DETAIL=''
  WIN=$(open_window "$1$HASH") || { WIN=''; DETAIL='Chrome を操作できませんでした。'; return; }
  deadline=$((SECONDS + TIMEOUT))
  while [ $SECONDS -lt $deadline ]; do
    sleep 2
    # 途中でロックされたら、読みかけのページは捨てて解除後にやり直す
    if screen_locked; then STATUS=locked; return; fi
    title=$(window_title "$WIN") || { WIN=''; DETAIL='ウィンドウが閉じられました。'; return; }
    case "$title" in
      MIOSAME:*)
        title=${title#MIOSAME:}
        STATUS=${title%% *}
        DETAIL=${title#* }
        return ;;
    esac
  done
  DETAIL="${TIMEOUT}秒待っても完了しませんでした（ログイン切れ・拡張機能が無効などの可能性）。"
}

sync_service() {
  local name=$1 url=$2 attempt=1
  while [ $attempt -le 2 ]; do
    sync_once "$url"
    if [ "$STATUS" = locked ]; then
      log "$name: 同期中に画面がロックされたため、解除後にやり直します。"
      [ -n "$WIN" ] && close_window "$WIN"
      wait_unlock
      continue # ロックによる中断はやり直しの回数に数えない
    fi
    log "$name [$STATUS] $DETAIL"
    if [ "$STATUS" = ok ]; then close_window "$WIN"; return 0; fi
    [ "$STATUS" = hold ] && break
    # 操作による中断などは 1 回だけやり直す
    if [ $attempt = 1 ] && [ -n "$WIN" ]; then close_window "$WIN"; sleep 3; else break; fi
    attempt=$((attempt + 1))
  done
  notify "$name: $DETAIL"
  return 1
}

case "${1:-all}" in
  all | netflix | prime) ;;
  *) echo "usage: $0 [all|netflix|prime]" >&2; exit 2 ;;
esac

if ! mkdir "$LOCK_DIR" 2>/dev/null; then
  # 前回が強制終了してロックだけ残った場合は引き継ぐ
  if kill -0 "$(cat "$LOCK_DIR/pid" 2>/dev/null)" 2>/dev/null; then
    log '別の同期が実行中です。'; exit 2
  fi
fi
echo $$ > "$LOCK_DIR/pid"
trap 'rm -rf "$LOCK_DIR"' EXIT

wait_unlock

# 同期中にディスプレイが消えると止まるので、このスクリプトが終わるまで点けておく
caffeinate -u -t 5
caffeinate -d -w $$ & CAFFEINATE=$!
disown
trap 'kill $CAFFEINATE 2>/dev/null; rm -rf "$LOCK_DIR"' EXIT

launched=0
if ! chrome_running; then
  [ -d "$HOME/Library/Application Support/Google/Chrome/$PROFILE" ] || fail "Chrome のプロフィール $PROFILE がありません。"
  log 'Chrome を起動します。'
  chrome_open || fail 'Chrome を起動できませんでした。'
  launched=1
  for _ in $(seq 1 30); do [ "$(tab_count || echo 0)" -gt 0 ] 2>/dev/null && break; sleep 1; done
  sleep 5 # 拡張機能の読み込みと前回のタブの復元を待つ
fi
tabs_before=$(tab_count) || fail 'Chrome を操作できません。システム設定の「オートメーション」で許可してください。'

result=0
case "${1:-all}" in all | netflix) sync_service Netflix "$NETFLIX_URL" || result=1 ;; esac
case "${1:-all}" in all | prime) sync_service 'Prime Video' "$PRIME_URL" || result=1 ;; esac

# 自分で起動した Chrome は、問題がなく、その間にユーザーが使い始めてもいなければ終了する
if [ $launched = 1 ] && [ $result = 0 ] && [ "$(tab_count)" = "$tabs_before" ]; then
  log 'Chrome を終了します。'
  osascript -e 'tell application "Google Chrome" to quit' >/dev/null 2>&1
fi
exit $result
