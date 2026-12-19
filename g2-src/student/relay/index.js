/**
 * 학생 기록 안경 앱 ↔ qum-sis(Firestore) 중계 — Cloud Run 함수 (2026-12-20)
 * Apps Script 웹 앱 주소가 폰(Even 앱 웹뷰)에서 열리지 않아 이쪽으로 옮김.
 * - 열쇠(k)는 Firestore g2relay/config.keyHash(sha256, base64url)와 맞을 때만 통과. 열쇠 원문은 어디에도 두지 않는다.
 * - 읽기만 한다. 학생을 열 때마다 schools/qum/audit 에 op=view 한 줄을 남긴다.
 * GET  ?a=list&k=…            재학생 명단
 * GET  ?a=student&id=…&k=…    한 학생의 성적·출결
 * POST ?k=…  본문 {pcm, hints} 안경 마이크 소리(PCM s16le 16kHz mono, base64) → 글자
 */
const functions = require('@google-cloud/functions-framework');
const { GoogleAuth } = require('google-auth-library');
const crypto = require('crypto');

const PROJECT = process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || 'qum-sis';
const SCHOOL = 'qum';
const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });

async function api(method, url, body) {
  const token = await auth.getAccessToken();
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${new URL(url).hostname.split('.')[0]} ${res.status}`);
  return res.json();
}

const val = v => {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return v.timestampValue;
  return null;
};
const pick = (fields, keys) => Object.fromEntries(keys.map(k => [k, val((fields || {})[k])]));

let keyHash = { value: '', at: 0 };
async function keyOk(k) {
  if (!k || k.length > 200) return false;
  if (Date.now() - keyHash.at > 60000) {
    const d = await api('GET', `${BASE}/g2relay/config`).catch(e => ({ err: String(e.message || e) }));
    keyHash = { value: val((d.fields || {}).keyHash) || '', at: Date.now(), err: d.err || '' };
  }
  if (!keyHash.value) return false;
  const a = Buffer.from(crypto.createHash('sha256').update(k).digest('base64url'));
  const b = Buffer.from(keyHash.value);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const STUDENT = ['name_ko', 'last_en', 'first_en', 'grade', 'status'];
async function list() {
  const out = [];
  let token = '';
  do {
    const mask = STUDENT.map(f => `mask.fieldPaths=${f}`).join('&');
    const r = await api('GET', `${BASE}/schools/${SCHOOL}/students?pageSize=300&${mask}${token ? `&pageToken=${token}` : ''}`);
    for (const d of r.documents || []) {
      const s = pick(d.fields, STUDENT);
      if (s.status && s.status !== 'active') continue;
      s.id = d.name.split('/').pop();
      out.push(s);
    }
    token = r.nextPageToken || '';
  } while (token);
  return { updated: new Date().toISOString(), students: out };
}

async function query(collection, id) {
  const rows = await api('POST', `${BASE}/schools/${SCHOOL}:runQuery`, {
    structuredQuery: {
      from: [{ collectionId: collection }],
      where: { fieldFilter: { field: { fieldPath: 'studentId' }, op: 'EQUAL', value: { stringValue: String(id) } } },
    },
  });
  return rows.filter(r => r.document).map(r => r.document.fields || {});
}

async function student(id) {
  const d = await api('GET', `${BASE}/schools/${SCHOOL}/students/${id}`);
  const s = pick(d.fields, STUDENT);
  s.id = id;
  const [g, a] = await Promise.all([query('grades', id), query('attendance', id)]);
  const grades = g.map(f => pick(f, ['termCode', 'title', 'grade', 'score', 'credit', 'weighted', 'source', 'behind', 'geniusAsOf', 'gLevel']));
  const attendance = a.map(f => pick(f, ['date', 'termCode', 'code', 'approved', 'note']));
  await api('POST', `${BASE}/schools/${SCHOOL}/audit`, {
    fields: { // qum-sis 변경 이력과 같은 모양. op=view 로 열람만 표시
      path: { stringValue: `schools/${SCHOOL}/students/${id}` },
      col: { stringValue: 'students' },
      docId: { stringValue: String(id) },
      op: { stringValue: 'view' },
      count: { integerValue: '1' },
      studentIds: { arrayValue: { values: [{ stringValue: String(id) }] } },
      data: { stringValue: '안경 열람' },
      before: { nullValue: null },
      by: { stringValue: 'g2-relay' },
      role: { stringValue: 'g2-glasses' },
      at: { timestampValue: new Date().toISOString() },
    },
  }).catch(() => {}); // 기록 실패는 열람을 막지 않음
  return { updated: new Date().toISOString(), student: s, grades, attendance };
}

async function stt(pcm, hints) {
  const j = await api('POST', 'https://speech.googleapis.com/v1/speech:recognize', {
    config: {
      encoding: 'LINEAR16', sampleRateHertz: 16000, languageCode: 'ko-KR',
      speechContexts: [{ phrases: hints.concat(['출결', '출석', '결석', '지각', '성적', '점수', '완료', '성적표', '학점']), boost: 15 }],
    },
    audio: { content: pcm },
  });
  return (j.results || []).map(r => ((r.alternatives || [])[0] || {}).transcript || '').join(' ').trim();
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
  try {
    const q = req.query || {};
    if (q.a === 'ping') {
      // db: 함수가 Firestore를 읽을 수 있는지(열쇠 없이 확인용). 자료는 내보내지 않는다.
      await keyOk('ping');
      return res.json({ ok: true, db: keyHash.err ? keyHash.err : keyHash.value ? 'ok' : 'no key' });
    }
    let body = {};
    if (req.method === 'POST') {
      const raw = typeof req.body === 'string' ? req.body : Buffer.isBuffer(req.body) ? req.body.toString('utf8') : null;
      body = raw != null ? JSON.parse(raw || '{}') : req.body || {};
    }
    if (!(await keyOk(String(q.k || body.k || '')))) return res.json({ error: 'key' });
    if (req.method === 'POST') {
      if (!body.pcm || body.pcm.length > 1400000) return res.json({ error: 'no audio' }); // 약 30초까지
      return res.json({ text: await stt(body.pcm, (body.hints || []).slice(0, 500)) });
    }
    if (q.a === 'list') return res.json(await list());
    if (q.a === 'student' && /^\d{1,6}$/.test(String(q.id || ''))) return res.json(await student(String(q.id)));
    return res.json({ error: 'bad request' });
  } catch (err) {
    return res.json({ error: String(err.message || err).slice(0, 200) });
  }
});
