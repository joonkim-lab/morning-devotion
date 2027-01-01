/**
 * 「헤이 이븐」 ↔ 클로드 중계 — Cloud Run 함수 (진입점 relay)
 * Even 앱의 Custom Agent 가 보내는 질문을 클로드에게 묻고, 안경에 맞는 짧은 글로 돌려준다.
 *
 * 환경 변수 (콘솔에서만 넣는다. 저장소·채팅에 적지 않는다)
 *   ANTHROPIC_API_KEY  클로드 API 키 (platform.claude.com)
 *   G2_TOKEN           준킴쌤이 정한 암호 문장(16자 이상). Even 앱의 Token 칸에 같은 것을 넣는다
 *   CLAUDE_MODEL       (선택) 기본 claude-opus-5-6
 *
 * GET  /v1/models            Even 앱이 저장할 때 확인하는 주소
 * POST /v1/chat/completions  질문. Even 앱은 지금 한 말만 보내므로 앞 대화는 여기서 10분 동안 기억한다
 * GET  /ping                 연결 확인용
 * 인스턴스는 최대 1개로 둔다(기억이 메모리에 있다). 질문과 답은 기록에 남기지 않는다.
 */
const functions = require('@google-cloud/functions-framework');
const crypto = require('crypto');
const { Anthropic } = require('@anthropic-ai/sdk');

const env = k => (process.env[k] || '').trim();
const MODEL = env('CLAUDE_MODEL') || 'claude-opus-5-6';
const MAX_CHARS = 300;
const MEMORY_MS = 10 * 60000;
const MAX_TURNS = 6;
const SAME_MS = 20000; // 앱이 같은 질문을 두 번 보내는 일이 있어 한 번만 묻는다

let client;
const claude = () => (client ||= new Anthropic({ apiKey: env('ANTHROPIC_API_KEY'), timeout: 50000, maxRetries: 1 }));

const sha = s => crypto.createHash('sha256').update(s).digest();
function allowed(req) {
  const want = env('G2_TOKEN');
  const got = /^Bearer\s+(.+)$/i.exec(req.get('authorization') || '');
  return want.length >= 16 && !!got && crypto.timingSafeEqual(sha(want), sha(got[1].trim()));
}

function system() {
  const now = new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'full', timeStyle: 'short' });
  return `당신은 클로드입니다. 사용자는 스마트 안경에 말로 묻고, 답을 안경의 작은 화면 한 장으로 읽습니다.
- 질문한 언어로 답합니다. 한국어면 존댓말로 답합니다.
- 답부터 말하고 180자 안에서 끝냅니다. 자세히 알려 달라고 해도 280자를 넘기지 않습니다.
- 마크다운, 목록 기호, 표, 이모지, 히브리어 글자, 링크는 쓰지 않습니다. 히브리어는 한글 음역으로 씁니다.
- 질문은 음성 인식 결과라 글자가 틀릴 수 있으니 뜻을 짐작해 답합니다.
- 날씨, 뉴스, 가격처럼 바뀌는 것은 웹 검색으로 확인합니다. 확인하지 못하면 모른다고 말합니다.
지금은 한국 시간 ${now}입니다.`;
}

function fit(text) {
  const t = text
    .replace(/```\w*\n?/g, '')
    .replace(/\[([^\]]+)\]\(https?:[^)]*\)/g, '$1')
    .replace(/^\s*(#{1,6}|[-*•])\s+/gm, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/[\u0590-\u05FF\uFB1D-\uFB4F]+/g, '')
    .replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\uFE0F\u200D]/gu, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
  const chars = [...t];
  if (chars.length <= MAX_CHARS) return t;
  const cut = chars.slice(0, MAX_CHARS).join('');
  const end = Math.max(...['. ', '.\n', '? ', '! '].map(m => cut.lastIndexOf(m)));
  return end > cut.length / 2 ? cut.slice(0, end + 1) : cut.slice(0, -1) + '…';
}

let history = []; // {at, q, a}
async function ask(q) {
  history = history.filter(h => Date.now() - h.at < MEMORY_MS).slice(-MAX_TURNS);
  const messages = history.flatMap(h => [{ role: 'user', content: h.q }, { role: 'assistant', content: h.a }]);
  messages.push({ role: 'user', content: q });
  const params = {
    model: MODEL,
    max_tokens: 4000,
    system: system(),
    output_config: { effort: 'low' },
    tools: [{ type: 'web_search_20260318', name: 'web_search', max_uses: 2, user_location: { type: 'approximate', country: 'KR', timezone: 'Asia/Seoul' } }],
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
  };
  let container;
  let blocks = [];
  let r;
  for (let i = 0; i < 3; i++) {
    r = await claude().beta.messages.create({ ...params, messages, ...(container && { container }) });
    blocks = blocks.concat(r.content);
    if (r.stop_reason !== 'pause_turn') break;
    container = r.container?.id || container;
    messages.push({ role: 'assistant', content: r.content });
  }
  if (r.stop_reason === 'refusal') return '이 질문에는 답할 수 없습니다.';
  // 검색 전에 한 말은 빼고 마지막 답만
  const last = blocks.findLastIndex(b => /tool/.test(b.type));
  const a = fit(blocks.slice(last + 1).filter(b => b.type === 'text').map(b => b.text).join(''));
  if (!a) return '답을 받지 못했습니다. 다시 물어봐 주세요.';
  history.push({ at: Date.now(), q, a });
  return a;
}

function explain(e) {
  if (e instanceof Anthropic.AuthenticationError) return '클로드 API 키가 맞지 않습니다.';
  if (e instanceof Anthropic.RateLimitError) return '클로드 사용 한도에 걸렸습니다. 잠시 뒤 다시 물어봐 주세요.';
  if (e instanceof Anthropic.BadRequestError && /credit balance/i.test(e.message)) return '클로드 API 잔액이 없습니다. 충전이 필요합니다.';
  if (e instanceof Anthropic.APIConnectionTimeoutError) return '답이 너무 오래 걸렸습니다. 다시 물어봐 주세요.';
  return '클로드에 연결하지 못했습니다. 잠시 뒤 다시 물어봐 주세요.';
}

let recent = { q: '', at: 0, p: null };
function once(q) {
  if (recent.p && recent.q === q && Date.now() - recent.at < SAME_MS) return recent.p;
  const p = ask(q).catch(e => {
    console.error('claude', e.status || '', e.name, e.request_id || ''); // 질문 내용은 남기지 않는다
    if (recent.p === p) recent.p = null;
    return explain(e);
  });
  recent = { q, at: Date.now(), p };
  return p;
}

function question(body) {
  const m = Array.isArray(body?.messages) ? body.messages.filter(x => x?.role === 'user').pop() : null;
  const c = Array.isArray(m?.content) ? m.content.map(x => x?.text || '').join(' ') : m?.content;
  return typeof c === 'string' ? c.trim().slice(0, 4000) : '';
}

functions.http('relay', async (req, res) => {
  const path = req.path.replace(/\/+$/, '');
  if (path === '/ping') return res.json({ ok: true, key: !!env('ANTHROPIC_API_KEY'), token: env('G2_TOKEN').length >= 16 });
  if (!allowed(req)) return res.status(401).json({ error: { message: 'token' } });
  if (req.method === 'GET' && path === '/v1/models') {
    return res.json({ object: 'list', data: [{ id: 'openclaw', object: 'model', owned_by: 'claude' }] });
  }
  if (req.method === 'POST' && path === '/v1/chat/completions') {
    const q = question(req.body);
    if (!q) return res.status(400).json({ error: { message: 'no question' } });
    const content = await once(q);
    return res.json({
      id: 'chatcmpl-' + crypto.randomUUID(),
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: 'openclaw',
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    });
  }
  return res.status(404).json({ error: { message: 'not found' } });
});
