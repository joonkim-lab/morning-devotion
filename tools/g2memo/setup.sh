#!/bin/bash
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
PY="$(command -v python3)"
STATE="$HOME/.g2memo"
URL="https://joonkim-lab.github.io/morning-devotion/g2memo/"
PLIST="$HOME/Library/LaunchAgents/com.joonkim.g2memo.plist"

echo "1/5 필요한 파이썬 꾸러미 설치"
"$PY" -m pip install --user -q cryptography qrcode pillow 2>/dev/null || "$PY" -m pip install --user -q --break-system-packages cryptography qrcode pillow

echo "2/5 열쇠 만들기"
mkdir -p "$STATE"; chmod 700 "$STATE"
if [ ! -f "$STATE/key" ]; then
  "$PY" -c "import os,base64;print(base64.urlsafe_b64encode(os.urandom(32)).decode().rstrip('='))" > "$STATE/key"
  chmod 600 "$STATE/key"
fi

echo "3/5 메모 앱 읽기 시험 (허용 창이 뜨면 「허용」을 누르세요)"
"$PY" "$HERE/sync.py"

echo "4/5 5분마다 자동 실행 등록"
cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.joonkim.g2memo</string>
  <key>ProgramArguments</key><array><string>$PY</string><string>$HERE/sync.py</string></array>
  <key>StartInterval</key><integer>300</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>$STATE/sync.log</string>
  <key>StandardErrorPath</key><string>$STATE/sync.log</string>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string></dict>
</dict></plist>
PL
launchctl bootout "gui/$(id -u)/com.joonkim.g2memo" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"

echo "5/5 안경용 QR 만들기"
KEY="$(cat "$STATE/key")"
mkdir -p "$HOME/옮김"
"$PY" -c "import qrcode,sys;qrcode.make(sys.argv[1],box_size=12,border=3).save(sys.argv[2])" "$URL#k=$KEY" "$HOME/옮김/G2 메모 QR.png"
echo
echo "끝. 맥북의 「옮김」 폴더에 「G2 메모 QR.png」가 생깁니다."
echo "기록 보기: tail $STATE/sync.log"
