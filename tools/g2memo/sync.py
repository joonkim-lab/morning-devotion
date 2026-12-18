#!/usr/bin/env python3
"""메모 앱 「Even G2」 폴더 → 암호화 → morning-devotion/g2memo/notes.enc.json → push.
맥미니 launchd가 5분마다 실행한다. 내용이 바뀌었을 때만 올린다."""
import base64, hashlib, json, os, subprocess, sys, datetime

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))
STATE = os.path.expanduser('~/.g2memo')
KEY_FILE = os.path.join(STATE, 'key')
HASH_FILE = os.path.join(STATE, 'last_hash')
OUT = os.path.join(REPO, 'g2memo', 'notes.enc.json')
FOLDER = os.environ.get('G2MEMO_FOLDER', 'Even G2')


def log(*a):
    print(datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S'), *a, flush=True)


def read_notes():
    r = subprocess.run(['/usr/bin/osascript', '-l', 'JavaScript', os.path.join(HERE, 'read_notes.js'), FOLDER],
                       capture_output=True, text=True, timeout=120)
    if r.returncode != 0:
        raise RuntimeError('메모 앱을 읽지 못했습니다: ' + r.stderr.strip())
    return json.loads(r.stdout)


def clean_body(title, body):
    lines = (body or '').replace('\r', '').split('\n')
    if lines and lines[0].strip() == (title or '').strip():
        lines = lines[1:]
    return '\n'.join(lines).strip()


def main():
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    key = base64.urlsafe_b64decode(open(KEY_FILE).read().strip() + '==')

    data = read_notes()
    if not data['found']:
        log(f'「{FOLDER}」 폴더를 찾지 못함 — 맥미니 메모 앱에 iCloud 메모가 켜져 있는지 확인')
        sys.exit(2)
    notes = [{'title': n['title'], 'body': clean_body(n['title'], n['body']), 'modified': n['modified']}
             for n in data['notes']]
    notes.sort(key=lambda n: n['modified'], reverse=True)

    plain = json.dumps(notes, ensure_ascii=False, sort_keys=True).encode()
    digest = hashlib.sha256(plain).hexdigest()
    if os.path.exists(HASH_FILE) and open(HASH_FILE).read().strip() == digest and os.path.exists(OUT):
        return  # 바뀐 것 없음

    payload = json.dumps({'updated': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'notes': notes},
                         ensure_ascii=False).encode()
    nonce = os.urandom(12)
    ct = AESGCM(key).encrypt(nonce, payload, None)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w') as f:
        json.dump({'v': 1, 'n': base64.b64encode(nonce).decode(), 'c': base64.b64encode(ct).decode()}, f)

    git = lambda *a: subprocess.run(['git', '-C', REPO, *a], capture_output=True, text=True, timeout=120)
    git('pull', '-q', '--rebase', '--autostash')
    git('add', 'g2memo/notes.enc.json')
    c = git('commit', '-q', '-m', f'g2memo {len(notes)}개')
    if c.returncode == 0:
        p = git('push', '-q')
        if p.returncode != 0:
            raise RuntimeError('push 실패: ' + p.stderr.strip())
    open(HASH_FILE, 'w').write(digest)
    log(f'올림: 메모 {len(notes)}개')


if __name__ == '__main__':
    try:
        main()
    except Exception as e:
        log('오류:', e)
        sys.exit(1)
