#!/usr/bin/env python3
"""「헤이 이븐」 ↔ 맥미니의 ChatGPT(codex exec) 또는 클로드(claude -p) 중계.
Even 앱의 Custom Agent 가 보낸 질문을 묻고, 안경에 맞는 짧은 글로 돌려준다.
누가 답할지는 ~/.g2claude/engine 에 chatgpt 나 claude 로 적는다(setup.sh 가 적음).
launchd(com.joonkim.g2claude)가 늘 켜 둔다. Tailscale 주소에서 온 요청만 받는다.
둘 다 웹 검색만 허락하고 명령 실행 도구는 끈다."""
import datetime, hmac, ipaddress, json, os, re, subprocess, threading, time, uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

STATE = os.path.expanduser('~/.g2claude')
WORK = os.path.join(STATE, 'work')
CLAUDE = os.environ.get('G2CLAUDE_BIN', 'claude')
MODEL = os.environ.get('G2CLAUDE_MODEL', 'opus')
CODEX_HOME = os.path.join(STATE, 'codex')
CODEX = os.path.join(STATE, 'codex-app', 'bin', 'codex')
try:
    ENGINE = open(os.path.join(STATE, 'engine')).read().strip()
except OSError:
    ENGINE = 'claude'
NAME = 'ChatGPT' if ENGINE == 'chatgpt' else '클로드'
LOGIN = '맥미니에서 ChatGPT에 다시 로그인해야 합니다.' if ENGINE == 'chatgpt' else '맥미니의 클로드 코드에 다시 로그인해야 합니다.'
PORT = int(os.environ.get('G2CLAUDE_PORT', '8646'))
TOKEN = open(os.path.join(STATE, 'token')).read().strip()
MAX_CHARS = 300
MEMORY = 600      # 이만큼 쉬면 새 대화로 본다(초)
SAME = 20         # 앱이 같은 질문을 두 번 보내는 일이 있어 한 번만 묻는다(초)
TIMEOUT = 100
TAILNET = ipaddress.ip_network('100.64.0.0/10')

lock = threading.Lock()
session = {'id': None, 'at': 0}
recent = {'q': None, 'at': 0, 'a': None}


def log(*a):  # 질문과 답은 적지 않는다
    print(datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S'), *a, flush=True)


def system():
    return f'''당신은 {NAME}입니다. 사용자는 스마트 안경에 말로 묻고, 답을 안경의 작은 화면 한 장으로 읽습니다.
- 질문한 언어로 답합니다. 한국어면 존댓말로 답합니다.
- 답부터 말하고 180자 안에서 끝냅니다. 자세히 알려 달라고 해도 280자를 넘기지 않습니다.
- 마크다운, 목록 기호, 표, 이모지, 히브리어 글자, 링크, 출처 목록은 쓰지 않습니다. 히브리어는 한글 음역으로 씁니다.
- 질문은 음성 인식 결과라 글자가 틀릴 수 있으니 뜻을 짐작해 답합니다.
- 날씨, 뉴스, 가격처럼 바뀌는 것은 웹 검색으로 확인합니다. 확인하지 못하면 모른다고 말합니다.
지금은 {datetime.datetime.now().strftime('%Y년 %m월 %d일 %H시 %M분')}입니다.'''


def fit(t):
    t = re.sub(r'```\w*\n?', '', t)
    t = re.sub(r'\[([^\]]+)\]\(https?:[^)]*\)', r'\1', t)
    t = re.sub(r'(?m)^\s*(#{1,6}|[-*•])\s+', '', t)
    t = re.sub(r'\*\*|__|`', '', t)
    t = re.sub('[\u0590-\u05ff\ufb1d-\ufb4f]+', '', t)
    t = re.sub('[\U0001f000-\U0001faff\u2600-\u27bf\u2b00-\u2bff\ufe0f\u200d]', '', t)
    t = re.sub(r'[ \t]{2,}', ' ', t)
    t = re.sub(r'\n{2,}', '\n', t).strip()
    if len(t) <= MAX_CHARS:
        return t
    cut = t[:MAX_CHARS]
    end = max(cut.rfind(m) for m in ('. ', '.\n', '? ', '! '))
    return cut[:end + 1] if end > MAX_CHARS / 2 else cut[:-1] + '…'


def run_codex(q, resume):
    """codex exec 의 JSONL 을 claude -p 의 결과와 같은 모양으로 바꾼다."""
    with open(os.path.join(CODEX_HOME, 'instructions.md'), 'w') as f:
        f.write(system())
    cmd = [CODEX, 'exec'] + (['resume'] if resume else []) + ['--json', '--skip-git-repo-check'] + ([resume] if resume else []) + ['-']
    r = subprocess.run(cmd, input=q, capture_output=True, text=True, timeout=TIMEOUT, cwd=WORK, env=dict(os.environ, CODEX_HOME=CODEX_HOME))
    sid, text, err = resume, '', ''
    for line in r.stdout.splitlines():
        try:
            e = json.loads(line)
        except ValueError:
            continue
        item = e.get('item') or {}
        if e.get('type') == 'thread.started':
            sid = e.get('thread_id')
        elif e.get('type') == 'item.completed' and item.get('type') == 'agent_message':
            text = item.get('text') or ''
        elif e.get('type') in ('error', 'turn.failed'):
            err = str(e.get('message') or (e.get('error') or {}).get('message') or '')
    if r.returncode or not text:
        return {'is_error': True, 'result': (err or r.stderr.strip()[-300:] or '빈 답')}
    return {'is_error': False, 'session_id': sid, 'result': text}


def run(q, resume):
    if ENGINE == 'chatgpt':
        return run_codex(q, resume)
    cmd = [CLAUDE, '-p', '--output-format', 'json', '--model', MODEL, '--effort', 'low',
           '--restricted', '--strict-mcp-config', '--disable-slash-commands',
           '--tools', 'WebSearch', '--allowedTools', 'WebSearch', '--permission-prompts', 'none',
           '--system-prompt', system()]
    if resume:
        cmd += ['--resume', resume]
    r = subprocess.run(cmd, input=q, capture_output=True, text=True, timeout=TIMEOUT, cwd=WORK)
    try:
        return json.loads(r.stdout)
    except ValueError:
        return {'is_error': True, 'result': (r.stderr or r.stdout).strip()[:300]}


def ask(q):
    resume = session['id'] if time.time() - session['at'] < MEMORY else None
    try:
        d = run(q, resume)
        if d.get('is_error') and resume and re.search('no (conversation|rollout|thread|session)|not found', str(d.get('result')), re.I):
            d = run(q, None)
    except subprocess.TimeoutExpired:
        log('오래 걸려 멈춤')
        return '답이 너무 오래 걸렸습니다. 다시 물어봐 주세요.', False
    text = str(d.get('result') or '')
    if d.get('is_error'):
        log(NAME, '오류:', text[:300])
        if re.search(r'log(ged)? ?in|signed? in|authenticat|oauth|401|refresh token', text, re.I):
            return LOGIN, False
        if 'limit' in text.lower():
            return f'{NAME} 사용 한도에 걸렸습니다. 나중에 다시 물어봐 주세요.', False
        return '답을 받지 못했습니다. 잠시 뒤 다시 물어봐 주세요.', False
    session.update(id=d.get('session_id'), at=time.time())
    return fit(text) or '답을 받지 못했습니다. 다시 물어봐 주세요.', True


def once(q):
    with lock:
        if recent['q'] == q and time.time() - recent['at'] < SAME:
            return recent['a']
        t = time.time()
        a, ok = ask(q)
        log(f'답함 {time.time() - t:.1f}초' if ok else '답하지 못함')
        recent.update(q=q if ok else None, at=time.time(), a=a)
        return a


def question(body):
    users = [m for m in body.get('messages') or [] if isinstance(m, dict) and m.get('role') == 'user']
    c = users[-1].get('content') if users else ''
    if isinstance(c, list):
        c = ' '.join(str(x.get('text') or '') for x in c if isinstance(x, dict))
    return c.strip()[:4000] if isinstance(c, str) else ''


class Handler(BaseHTTPRequestHandler):
    timeout = 30

    def log_message(self, *a):
        pass

    def send(self, code, data):
        raw = json.dumps(data, ensure_ascii=False).encode()
        try:
            self.send_response(code)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
        except OSError:
            log('앱이 먼저 끊음')

    def refused(self):
        ip = ipaddress.ip_address(self.client_address[0])
        if not (ip.is_loopback or ip in TAILNET):
            self.send(403, {'error': {'message': 'tailscale only'}})
            return True
        got = self.headers.get('Authorization') or ''
        if not hmac.compare_digest(got.encode(), ('Bearer ' + TOKEN).encode()):
            log('토큰이 맞지 않음')
            self.send(401, {'error': {'message': 'token'}})
            return True
        return False

    def do_GET(self):
        if self.refused():
            return
        if self.path.split('?')[0] == '/v1/models':
            return self.send(200, {'object': 'list', 'data': [{'id': 'openclaw', 'object': 'model', 'owned_by': 'claude'}]})
        self.send(404, {'error': {'message': 'not found'}})

    def do_POST(self):
        if self.refused():
            return
        if self.path.split('?')[0] != '/v1/chat/completions':
            return self.send(404, {'error': {'message': 'not found'}})
        try:
            n = int(self.headers.get('Content-Length') or 0)
            q = question(json.loads(self.rfile.read(n))) if 0 < n < 200000 else ''
        except (ValueError, AttributeError):
            q = ''
        if not q:
            return self.send(400, {'error': {'message': 'no question'}})
        self.send(200, {
            'id': 'chatcmpl-' + uuid.uuid4().hex, 'object': 'chat.completion', 'created': int(time.time()), 'model': 'openclaw',
            'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': once(q)}, 'finish_reason': 'stop'}]})


if __name__ == '__main__':
    os.makedirs(WORK, exist_ok=True)
    log('시작', NAME, PORT)
    ThreadingHTTPServer(('0.0.0.0', PORT), Handler).serve_forever()
