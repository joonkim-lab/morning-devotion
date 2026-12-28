/**
 * 디스코드 안경 앱 ↔ 디스코드 서버 중계 — Cloud Run 함수 (진입점 relay)
 * 읽기만 한다. 글을 쓰거나 고치지 않는다.
 *
 * 환경 변수 (콘솔에서만 넣는다. 저장소·채팅에 적지 않는다)
 *   DISCORD_TOKEN     봇 토큰
 *   G2_KEY            준킴쌤이 정한 암호 문장(12자 이상). 폰 앱에 같은 것을 넣는다
 *   DISCORD_GUILD     (선택) 서버 이름이나 ID. 비우면 봇이 들어간 서버가 하나일 때 그 서버
 *   DISCORD_CHANNELS  (선택) 볼 채널 이름, 쉼표로 구분. 비우면 봇이 볼 수 있는 채널 전부
 *   DISCORD_ME        (선택) 내 디스코드 사용자 이름. 내가 쓴 글은 알리지 않는다
 *
 * POST /         본문 {k, seen}      열쇠가 맞으면 채널별 최근 글. seen 은 {채널 id: 읽은 글 id}
 * POST /seen     본문 {k, seen}      읽은 데까지만 알림. 앱에서 이미 읽은 글은 알리지 않는다
 * POST /notify   {receivedIds}       Even 앱이 1분마다 부름. 「새 글이 왔다」만 돌려준다(내용·이름·채널 없음)
 * GET  /widget   대시보드 칸용. 마지막 글 시각만
 * GET  /ping     연결 확인용
 * /notify, /widget 은 Even 앱이 열쇠를 보내지 않으므로 누구나 부를 수 있다. 그래서 내용을 절대 싣지 않는다.
 */
const functions = require('@google-cloud/functions-framework');
const crypto = require('crypto');

const API = process.env.DISCORD_API || 'https://discord.com/api/v10'; // 시험 때만 바꾼다
const env = k => (process.env[k] || '').trim();
const EPOCH = 1420070400000n;
const timeOf = id => Number((BigInt(id) >> 22n) + EPOCH);
const newer = (a, b) => BigInt(a || 0) > BigInt(b || 0);

const MAX_CHANNELS = 15;
const PER_CHANNEL = 30;
const LIST_TTL = 15000; // 채널 목록 기억 시간
const MSG_TTL = 300000; // 새 글이 없어도 5분마다 다시 읽어 고친 글을 반영
const FRESH = 3600000; // 한 시간 넘은 글은 알리지 않음
const GAP = 5 * 60000; // 이만큼 조용했다가 온 글이면 새 알림
const BURST = 15 * 60000; // 대화가 이어져도 이만큼 지나면 다시 알림

class Fail extends Error {}

let blockedUntil = 0;
async function discord(path) {
  if (Date.now() < blockedUntil) throw new Fail('busy');
  const res = await fetch(API + path, {
    headers: { Authorization: `Bot ${env('DISCORD_TOKEN')}`, 'User-Agent': 'DiscordBot (https://github.com/joonkim-lab/morning-devotion, 1.0)' },
    signal: AbortSignal.timeout(8000),
  });
  if (res.status === 429) {
    const wait = Number(res.headers.get('retry-after')) || 5;
    blockedUntil = Date.now() + wait * 1000;
    throw new Fail('busy');
  }
  if (res.status === 401) throw new Fail('token');
  if (!res.ok) { const e = new Fail(`discord ${res.status}`); e.status = res.status; throw e; }
  return res.json();
}

let guild = null;
async function getGuild() {
  if (guild) return guild;
  if (!env('DISCORD_TOKEN')) throw new Fail('no token');
  const all = await discord('/users/@me/guilds');
  const want = env('DISCORD_GUILD').toLowerCase();
  const g = want ? all.find(x => x.id === want || x.name.trim().toLowerCase() === want) : all.length === 1 ? all[0] : null;
  if (!g) throw new Fail(all.length ? 'which server' : 'no server');
  return (guild = { id: g.id, name: g.name });
}

// 같은 일을 동시에 두 번 하지 않도록 진행 중인 약속을 함께 쓴다.
let listCache = { at: 0, p: null };
function channels() {
  if (listCache.p && Date.now() - listCache.at < LIST_TTL) return listCache.p;
  const p = loadChannels();
  listCache = { at: Date.now(), p };
  p.catch(() => { if (listCache.p === p) listCache = { at: 0, p: null }; });
  return p;
}
async function loadChannels() {
  const g = await getGuild();
  const [chs, active] = await Promise.all([
    discord(`/guilds/${g.id}/channels`),
    discord(`/guilds/${g.id}/threads/active`),
  ]);
  const byId = new Map(chs.map(c => [c.id, c]));
  const only = env('DISCORD_CHANNELS').split(',').map(s => s.trim().replace(/^#/, '').toLowerCase()).filter(Boolean);
  const out = [];
  for (const c of chs) if (c.type === 0 || c.type === 5) out.push({ id: c.id, name: c.name, root: c.name, last: c.last_message_id });
  for (const t of active.threads || []) {
    const parent = byId.get(t.parent_id);
    out.push({ id: t.id, name: t.name, root: parent ? parent.name : t.name, last: t.last_message_id });
  }
  return out
    .filter(c => c.last && (!only.length || only.includes(c.root.toLowerCase())))
    .sort((a, b) => (newer(b.last, a.last) ? 1 : -1));
}

const msgCache = new Map(); // 채널 id → {last, at, list}
const denied = new Map(); // 봇이 못 읽는 채널. 10분 뒤 다시 확인
async function messages(c) {
  if (Date.now() - (denied.get(c.id) || 0) < 600000) return null;
  const hit = msgCache.get(c.id);
  if (hit && hit.last === c.last && Date.now() - hit.at < MSG_TTL) return hit.list;
  let list;
  try {
    list = await discord(`/channels/${c.id}/messages?limit=${PER_CHANNEL}`);
  } catch (e) {
    if (e.status === 403 || e.status === 404) { denied.set(c.id, Date.now()); return null; }
    throw e;
  }
  msgCache.set(c.id, { last: c.last, at: Date.now(), list });
  return list;
}

const nameOf = (m, u) => (m && m.nick) || u.global_name || u.username || '?';
const KINDS = [0, 19, 20, 23]; // 글, 답장, 명령 결과. 입장 알림 같은 것은 뺀다

function textOf(m, names) {
  const users = new Map((m.mentions || []).map(u => [u.id, nameOf(u.member, u)]));
  const plain = s => (s || '')
    .replace(/<@!?(\d+)>/g, (_, id) => '@' + (users.get(id) || '누군가'))
    .replace(/<@&\d+>/g, '@역할')
    .replace(/<#(\d+)>/g, (_, id) => '#' + (names.get(id) || '채널'))
    .replace(/<a?:(\w+):\d+>/g, ':$1:')
    .replace(/<t:(\d+)(?::\w)?>/g, (_, t) => new Date(t * 1000).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short' }))
    .replace(/<\/([^:>]+):\d+>/g, '/$1');
  const parts = [];
  const body = x => {
    if (x.content) parts.push(plain(x.content));
    for (const e of x.embeds || []) if (e.type === 'rich') parts.push([e.title, e.description].filter(Boolean).map(plain).join('\n'));
    for (const a of x.attachments || []) parts.push(/^image\//.test(a.content_type || '') ? '[사진]' : `[파일] ${a.filename}`);
    for (const s of x.sticker_items || []) parts.push(`[스티커] ${s.name}`);
  };
  body(m);
  for (const s of m.message_snapshots || []) { parts.push('[전달된 글]'); body(s.message || {}); }
  if (m.poll) parts.push(`[투표] ${(m.poll.question || {}).text || ''}`);
  return parts.filter(Boolean).join('\n').trim();
}

async function feed() {
  const g = await getGuild();
  const list = await channels();
  const names = new Map(list.map(c => [c.id, c.name]));
  const got = await Promise.all(list.slice(0, MAX_CHANNELS).map(async c => ({ c, raw: await messages(c) })));
  const me = env('DISCORD_ME').toLowerCase();
  let total = 0, blank = 0;
  const out = [];
  for (const { c, raw } of got) {
    if (!raw) continue;
    const msgs = [];
    for (const m of [...raw].reverse()) {
      if (!KINDS.includes(m.type)) continue;
      const text = textOf(m, names);
      total++;
      if (!text) { blank++; continue; }
      msgs.push({
        id: m.id, at: timeOf(m.id), by: nameOf(m.member, m.author), text,
        re: m.referenced_message ? nameOf(null, m.referenced_message.author) : undefined,
        me: (me && m.author.username.toLowerCase() === me) || undefined,
      });
    }
    out.push({ id: c.id, name: c.name, in: c.root !== c.name ? c.root : undefined, msgs });
  }
  // 글이 모두 빈칸이면 개발자 포털에서 Message Content Intent 가 꺼진 것이다.
  if (total && total === blank) throw new Fail('intent');
  return { server: g.name, channels: out };
}

// 앱에서 읽은 데까지. 메모리에만 두므로 함수가 새로 뜨면 비고, 앱이 다음에 부를 때 다시 채워진다.
let seen = {};
function noteSeen(s) {
  if (!s || typeof s !== 'object') return;
  for (const [c, id] of Object.entries(s).slice(0, 500)) if (/^\d{1,20}$/.test(c) && /^\d{1,20}$/.test(id) && newer(id, seen[c])) seen[c] = id;
}

// 알릴 글 묶음의 첫 글 id. 대화가 이어지는 동안에는 같은 id 라서 Even 앱이 한 번만 띄운다.
async function burst() {
  const me = env('DISCORD_ME').toLowerCase();
  const now = Date.now();
  const recent = (await channels()).filter(c => now - timeOf(c.last) < FRESH).slice(0, MAX_CHANNELS);
  const got = await Promise.all(recent.map(async c => ((await messages(c)) || []).filter(m => newer(m.id, seen[c.id]))));
  const ids = got.flat()
    .filter(m => KINDS.includes(m.type) && now - timeOf(m.id) < 2 * FRESH && !(me && m.author.username.toLowerCase() === me))
    .map(m => m.id).sort((a, b) => (newer(a, b) ? 1 : -1));
  let start = null, prev = 0;
  for (const id of ids) {
    const t = timeOf(id);
    if (!start || t - prev > GAP || t - timeOf(start) > BURST) start = id;
    prev = t;
  }
  return start && now - prev < FRESH ? start : null;
}

function keyOk(k) {
  const want = env('G2_KEY');
  if (want.length < 12) throw new Fail('no key');
  if (typeof k !== 'string') return false;
  const h = s => crypto.createHash('sha256').update(s.normalize('NFC').trim()).digest();
  return crypto.timingSafeEqual(h(k), h(want));
}
let wrong = []; // 틀린 열쇠를 자꾸 넣으면 잠시 막는다

function bodyOf(req) {
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  if (Buffer.isBuffer(req.body)) return JSON.parse(req.body.toString('utf8') || '{}');
  return req.body || {};
}

functions.http('relay', async (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') {
    res.set('Access-Control-Allow-Methods', 'GET, POST');
    res.set('Access-Control-Allow-Headers', 'Content-Type');
    res.set('Access-Control-Max-Age', '86400');
    return res.status(204).send('');
  }
  const path = req.path.replace(/\/+$/, '') || '/';
  try {
    if (path === '/ping') {
      const list = await channels();
      return res.json({ ok: true, channels: list.length, key: env('G2_KEY').length >= 12 });
    }
    if (path === '/widget') {
      const list = await channels();
      let top = null;
      for (const c of list.slice(0, MAX_CHANNELS)) if (await messages(c)) { top = c; break; } // 봇이 못 읽는 채널은 건너뜀
      const t = top ? new Date(timeOf(top.last)).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
      return res.json({ summary: t ? `디스코드\n마지막 글 ${t}` : '디스코드\n글이 없습니다.' });
    }
    if (path === '/notify' && req.method === 'POST') {
      const got = bodyOf(req).receivedIds;
      const id = await burst();
      if (!id || (Array.isArray(got) && got.includes(id))) return res.json({ notification: { available: false } });
      return res.json({ notification: { available: true, id, title: '디스코드', description: '새 글이 왔습니다.' } });
    }
    if ((path === '/' || path === '/seen') && req.method === 'POST') {
      const now = Date.now();
      wrong = wrong.filter(t => now - t < 60000);
      if (wrong.length >= 20) return res.json({ error: 'busy' });
      const body = bodyOf(req);
      if (!keyOk(body.k)) { wrong.push(now); return res.json({ error: 'key' }); }
      noteSeen(body.seen);
      return res.json(path === '/seen' ? { ok: true } : await feed());
    }
    return res.status(404).json({ error: 'bad request' });
  } catch (err) {
    const error = err instanceof Fail ? err.message : 'failed';
    if (!(err instanceof Fail)) console.error(err);
    // Even 앱은 2xx 가 아니면 간격을 늘려 다시 부른다.
    return res.status(path === '/' || path === '/ping' ? 200 : 503).json({ error });
  }
});
