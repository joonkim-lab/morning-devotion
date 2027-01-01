#!/bin/bash
# bash setup.sh chatgpt  → ChatGPT가 답함
# bash setup.sh chatgpt browser → 기기 코드 로그인이 안 될 때. 맥북에서 ssh -L 1455:localhost:1455 mini 로 들어와 실행
# bash setup.sh claude   → 클로드가 답함
# 이름 없이 실행하면 지난번에 고른 것 그대로
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
STATE="$HOME/.g2claude"
PORT=8646
LABEL="com.joonkim.g2claude"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
PY="$(command -v python3)"

ENGINE="${1:-$(cat "$STATE/engine" 2>/dev/null || echo claude)}"
case "$ENGINE" in chatgpt|claude) ;; *) echo "멈춤: chatgpt 나 claude 로 적어 주세요."; exit 1;; esac
mkdir -p "$STATE/work"; chmod 700 "$STATE"

CLAUDE="$(command -v claude || true)"
if [ "$ENGINE" = claude ]; then
  echo "1/4 클로드 코드와 Tailscale 확인"
  if [ -z "$CLAUDE" ]; then echo "멈춤: 맥미니에 클로드 코드가 없습니다. 이 줄을 클로드에게 알려 주세요."; exit 1; fi
  if ! "$CLAUDE" --help | grep -q -- --restricted; then
    echo "클로드 코드를 새 판으로 올립니다"
    "$CLAUDE" update || true
    if ! "$CLAUDE" --help | grep -q -- --restricted; then echo "멈춤: 클로드 코드가 옛 판입니다($("$CLAUDE" --version)). 이 줄을 클로드에게 알려 주세요."; exit 1; fi
  fi
else
  echo "1/4 ChatGPT 프로그램(Codex)과 Tailscale 확인"
  V=0.180.0
  export CODEX_HOME="$STATE/codex"
  CODEX="$STATE/codex-app/bin/codex"
  if [ "$("$CODEX" --version 2>/dev/null)" != "codex-cli $V" ]; then
    case "$(uname -m)" in
      arm64) P=darwin-arm64; SUM='19IG8fNGmwNPqdkP9EusfDJKCP1iexr+WqpgUMSBD5fSstK25p4G+g4w43G1Mlu286PI+nFEDWyA1bjVSTxAJA==';;
      *) P=darwin-x64; SUM='ActayWiZ1sOVQCZkZEMFzRB5eEYi8Baiesav+QLZSkwjH8ZTPMRVVM/9mRkHRXv0LYdsjYrEr8okKSPNiqmHCA==';;
    esac
    echo "Codex $V 을 내려받습니다 (1~2분 걸릴 수 있음)"
    TMP="$(mktemp -d)"
    curl -fL --progress-bar -o "$TMP/codex.tgz" "https://registry.npmjs.org/@openai/codex/-/codex-$V-$P.tgz"
    if [ "$(openssl dgst -sha512 -binary "$TMP/codex.tgz" | openssl base64 -A)" != "$SUM" ]; then echo "멈춤: 내려받은 파일이 맞지 않습니다. 다시 실행해 주세요."; exit 1; fi
    tar xzf "$TMP/codex.tgz" -C "$TMP"
    rm -rf "$STATE/codex-app"
    mv "$TMP"/package/vendor/* "$STATE/codex-app"
    rm -rf "$TMP"
  fi
  mkdir -p "$CODEX_HOME"; chmod 700 "$CODEX_HOME"
  echo "안경용 지침" > "$CODEX_HOME/instructions.md"
  cat > "$CODEX_HOME/config.toml" <<CF
model_instructions_file = "$CODEX_HOME/instructions.md"
cli_auth_credentials_store = "file"
approval_policy = "never"
sandbox_mode = "read-only"
web_search = "live"
model_reasoning_effort = "low"
project_doc_max_bytes = 0
${G2CLAUDE_TEST_CONFIG:-}
[agents]
enabled = false
[skills]
include_instructions = false
bundled = { enabled = false }
[features]
shell_tool = false
unified_exec = false
apps = false
plugins = false
hooks = false
image_generation = false
view_image = false
goals = false
browser_use = false
computer_use = false
in_app_browser = false
tool_suggest = false
sleep_tool = false
memories = false
skill_mcp_dependency_install = false
model_catalog_in_context = false
model_catalog_lookup = false
CF
  if ! "$CODEX" login status >/dev/null 2>&1; then
    echo
    if [ "${2:-}" = browser ]; then
      # 맥북에서 ssh -L 1455:localhost:1455 mini 로 들어왔을 때만 됨
      echo "ChatGPT 로그인이 필요합니다. 아래 https://auth.openai.com 으로 시작하는 주소를 맥북 브라우저에서 열어 로그인해 주세요."
      "$CODEX" login || { echo "멈춤: 로그인하지 못했습니다. 이 줄과 위의 오류 문구를 클로드에게 알려 주세요(긴 주소는 빼고)."; exit 1; }
    else
      echo "ChatGPT 로그인이 필요합니다. 아래 주소를 맥북이나 폰 브라우저에서 열고 번호를 넣어 주세요."
      echo "그 번호는 채팅에 올리지 마세요."
      "$CODEX" login --device-auth || { echo "멈춤: 기기 코드 로그인이 안 됩니다. ssh -L 1455:localhost:1455 mini 로 다시 들어와 끝에 chatgpt browser 를 붙여 실행해 주세요."; exit 1; }
    fi
  fi
fi
TS="$(command -v tailscale || true)"
[ -z "$TS" ] && TS="/Applications/Tailscale.app/Contents/MacOS/Tailscale"
IP="$("$TS" ip -4 2>/dev/null | head -1 || true)"
case "$IP" in
  100.*) ;;
  *) echo "멈춤: Tailscale이 없거나 꺼져 있습니다. https://tailscale.com/download 에서 설치하고 로그인한 뒤 이 명령을 다시 실행해 주세요."; exit 1;;
esac

echo "2/4 토큰 만들기"
echo "$ENGINE" > "$STATE/engine"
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
    <key>PATH</key><string>$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
    <key>G2CLAUDE_BIN</key><string>${CLAUDE:-claude}</string>
    <key>G2CLAUDE_PORT</key><string>$PORT</string>
  </dict>
</dict></plist>
PL
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
sleep 1
launchctl bootstrap "gui/$(id -u)" "$PLIST"

echo "4/4 시험 질문 (허락 창이 뜨면 「항상 허용」을 누르세요)"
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
(umask 077; printf 'Name\nAI\n\nURL\nhttp://%s:%s/v1/chat/completions\n\nToken\n%s\n' "$IP" "$PORT" "$(cat "$STATE/token")" > "$NOTE")
echo
echo "끝. Even 앱에 넣을 것은 「옮김」 폴더의 「헤이 이븐 연결.txt」에 있습니다. 그 파일 내용은 채팅에 올리지 마세요."
echo "기록 보기: tail $STATE/server.log"
