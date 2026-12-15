#!/bin/bash
# sync-watchlists.sh を毎週決まった時刻に実行する launchd ジョブを登録する。
#
#   tools/install-sync-schedule.sh [曜日 0-6(日-土)] [時] [分]   既定は日曜 20:40
#   tools/install-sync-schedule.sh uninstall
#
# launchd からは ~/Documents 配下を読めないことがあるため、スクリプトを ~/Library にコピーする。
# sync-watchlists.sh を更新したら、もう一度実行すること。

set -eu

LABEL=com.hironori.miosame-sync
DEST="$HOME/Library/Application Support/miosame"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/miosame-sync.log"
DOMAIN="gui/$(id -u)"

launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
if [ "${1:-}" = uninstall ]; then
  rm -f "$PLIST" "$DEST/sync-watchlists.sh"
  echo '定期同期を解除しました。'
  exit 0
fi

weekday=${1:-0} hour=${2:-20} minute=${3:-40}
for v in "$weekday" "$hour" "$minute"; do
  case "$v" in '' | *[!0-9]*) echo '曜日・時・分は数字で指定してください。' >&2; exit 2 ;; esac
done

mkdir -p "$DEST" "$(dirname "$PLIST")" "$(dirname "$LOG")"
install -m 755 "$(cd "$(dirname "$0")" && pwd)/sync-watchlists.sh" "$DEST/sync-watchlists.sh"
cat > "$PLIST" <<XML
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>$DEST/sync-watchlists.sh</string></array>
  <key>EnvironmentVariables</key>
  <dict><key>LANG</key><string>ja_JP.UTF-8</string></dict>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Weekday</key><integer>$weekday</integer>
    <key>Hour</key><integer>$hour</integer>
    <key>Minute</key><integer>$minute</integer>
  </dict>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
XML
plutil -lint -s "$PLIST"
launchctl bootstrap "$DOMAIN" "$PLIST"
echo "登録しました（曜日 $weekday の $hour:$(printf %02d "$minute")）。ログ: $LOG"
