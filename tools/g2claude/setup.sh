#!/bin/bash
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
STATE="$HOME/.g2claude"
PORT=8646
LABEL="com.joonkim.g2claude"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
PY="$(command -v python3)"

echo "1/4 클로드 코드와 Tailscale 확인"
CLAUDE="$(command -v claude || true)"
if [ -z "$CLAUDE" ]; then echo "멈춤: 맥미니에 클로드 코드가 없습니다. 이 줄을 클로드에게 알려 주세요."; exit 1; fi
if ! "$CLAUDE" --help | grep -q -- --restricted; then
  echo "클로드 코드를 새 판으로 올립니다"
  "$CLAUDE" update || true
  if ! "$CLAUDE" --help | grep -q -- --restricted; then echo "멈춤: 클로드 코드가 옛 판입니다($("$CLAUDE" --version)). 이 줄을 클로드에게 알려 주세요."; exit 1; fi
fi
TS="$(command -v tailscale || true)"
[ -z "$TS" ] && TS="/Applications/Tailscale.app/Contents/MacOS/Tailscale"
IP="$("$TS" ip -4 2>/dev/null | head -1 || true)"
case "$IP" in
  100.*) ;;
  *) echo "멈춤: Tailscale이 없거나 꺼져 있습니다. https://tailscale.com/download 에서 설치하고 로그인한 뒤 이 명령을 다시 실행해 주세요."; exit 1;;
esac

echo "2/4 토큰 만들기"
mkdir -p "$STATE/work"; chmod 700 "$STATE"
if [ ! -s "$STATE/token" ]; then
  (umask 077; "$PY" -c "import secrets;a='abcdefghjkmnpqrstuvwxyz23456789';print('-'.join(''.join(secrets.choice(a) for _ in range(5)) for _ in range(4)))" > "$STATE/token")
fi

echo "3/4 늘 켜 두도록 등록"
mkdir -p "$HOME/Library/LaunchAgents"
cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$PY</string><string>$HERE/server.py</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$STATE/server.log</string>
  <key>StandardErrorPath</key><string>$STATE/server.log</string>
  <key>EnvironmentVariables</key><dict>
    <key>PATH</key><string>$(dirname "$CLAUDE"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
    <key>G2CLAUDE_BIN</key><string>$CLAUDE</string>
    <key>G2CLAUDE_PORT</key><string>$PORT</string>
  </dict>
</dict></plist>
PL
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
sleep 1
launchctl bootstrap "gui/$(id -u)" "$PLIST"

echo "4/4 클로드에게 시험 질문 (허락 창이 뜨면 「항상 허용」을 누르세요)"
sleep 3
"$PY" - "$STATE/token" "http://$IP:$PORT/v1/chat/completions" <<'T'
import json, sys, urllib.request
req = urllib.request.Request(sys.argv[2], data=json.dumps({'messages': [{'role': 'user', 'content': '연결 시험입니다. 한 문장으로 인사해 주세요.'}]}).encode(),
    headers={'Content-Type': 'application/json', 'Authorization': 'Bearer ' + open(sys.argv[1]).read().strip()})
opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
print('답:', json.load(opener.open(req, timeout=120))['choices'][0]['message']['content'])
T

mkdir -p "$HOME/옮김"
NOTE="$HOME/옮김/헤이 이븐 연결.txt"
(umask 077; printf 'Name\nClaude\n\nURL\nhttp://%s:%s/v1/chat/completions\n\nToken\n%s\n' "$IP" "$PORT" "$(cat "$STATE/token")" > "$NOTE")
echo
echo "끝. Even 앱에 넣을 것은 「옮김」 폴더의 「헤이 이븐 연결.txt」에 있습니다. 그 파일 내용은 채팅에 올리지 마세요."
echo "기록 보기: tail $STATE/server.log"
