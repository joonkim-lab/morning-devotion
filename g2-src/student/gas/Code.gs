/**
 * 학생 기록 안경 앱 ↔ qum-sis(Firestore) 중계  (v1 · 2026-12-19)
 * - 준킴쌤 계정으로 실행되는 웹 앱. 열쇠(k)가 맞을 때만 학생 자료를 돌려준다.
 * - 열쇠는 스크립트 속성 G2_KEY 에만 둔다. 이 파일·저장소·채팅에는 적지 않는다.
 * - 읽기만 한다. 볼 때마다 schools/qum/audit 에 '안경 열람' 한 줄을 남긴다.
 * 처음 한 번: 편집기에서 setup() 실행 → 배포 → 새 배포 → 웹 앱(실행: 나, 액세스: 모든 사용자).
 */
const PROJECT = 'qum-sis';
const SCHOOL = 'qum';
const ROOT = `projects/${PROJECT}/databases/(default)/documents`;
const BASE = `https://firestore.googleapis.com/v1/${ROOT}`;
const RELAY_URL = 'https://g2-student-relay-324861037215.asia-northeast3.run.app'; // 클라우드 함수(relay/index.js) 주소

function setup() {
  const p = PropertiesService.getScriptProperties();
  if (!p.getProperty('G2_KEY')) {
    const bytes = Utilities.getUuid() + Utilities.getUuid();
    p.setProperty('G2_KEY', Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes)).replace(/=+$/, ''));
  }
  Logger.log('열쇠를 만들었습니다. 스크립트 속성 G2_KEY 에 있습니다.');
}

function doGet(e) {
  const p = e.parameter || {};
  const res = get_(p);
  // JSONP: 앱이 fetch로 못 읽는 환경이면 <script>로 읽는다. cb는 함수 이름만 허용.
  if (p.cb && /^[A-Za-z_$][\w$]{0,40}$/.test(p.cb)) {
    return ContentService.createTextOutput(`${p.cb}(${res.getContent()})`).setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return res;
}

function get_(p) {
  const key = PropertiesService.getScriptProperties().getProperty('G2_KEY');
  if (!key || !p.k || !same_(p.k, key)) return out_({ error: 'key' });
  try {
    if (p.a === 'list') return out_(list_());
    if (p.a === 'student' && /^\d{1,6}$/.test(p.id || '')) return out_(student_(p.id));
    return out_({ error: 'bad request' });
  } catch (err) {
    return out_({ error: String(err).slice(0, 200) });
  }
}

// 말로 묻기: 안경 마이크 소리(PCM s16le 16kHz mono, base64)를 받아 글자로 바꿔 돌려준다.
// 본문은 text/plain JSON {k, pcm, hints[]} — 브라우저 사전 요청(CORS preflight)을 피하려고 text/plain.
function doPost(e) {
  let body = {};
  try { body = JSON.parse(e.postData.contents || '{}'); } catch (err) { return out_({ error: 'bad body' }); }
  const key = PropertiesService.getScriptProperties().getProperty('G2_KEY');
  const k = (e.parameter || {}).k || body.k;
  if (!key || !k || !same_(k, key)) return out_({ error: 'key' });
  try {
    if (!body.pcm || body.pcm.length > 1400000) return out_({ error: 'no audio' }); // 약 30초까지
    return out_({ text: stt_(body.pcm, (body.hints || []).slice(0, 500)) });
  } catch (err) {
    return out_({ error: String(err).slice(0, 200) });
  }
}

function stt_(pcm, hints) {
  const res = UrlFetchApp.fetch('https://speech.googleapis.com/v1/speech:recognize', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'x-goog-user-project': PROJECT },
    payload: JSON.stringify({
      config: {
        encoding: 'LINEAR16', sampleRateHertz: 16000, languageCode: 'ko-KR',
        speechContexts: [{ phrases: hints.concat(['출결', '출석', '결석', '지각', '성적', '점수', '완료', '성적표', '학점']), boost: 15 }],
      },
      audio: { content: pcm },
    }),
  });
  if (res.getResponseCode() >= 300) throw new Error(`Speech ${res.getResponseCode()}: ${res.getContentText().slice(0, 150)}`);
  const j = JSON.parse(res.getContentText() || '{}');
  return (j.results || []).map(r => ((r.alternatives || [])[0] || {}).transcript || '').join(' ').trim();
}

function same_(a, b) { // 길이·글자를 끝까지 비교
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- Firestore ---------- */
function fetch_(method, url, body) {
  const res = UrlFetchApp.fetch(url, {
    method, contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'x-goog-user-project': PROJECT },
    payload: body ? JSON.stringify(body) : undefined,
  });
  if (res.getResponseCode() >= 300) throw new Error(`Firestore ${res.getResponseCode()}`);
  return JSON.parse(res.getContentText() || '{}');
}

function val_(v) {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  return null;
}
function pick_(fields, keys) {
  const o = {};
  keys.forEach(k => { o[k] = val_((fields || {})[k]); });
  return o;
}

function query_(collection, studentId) {
  const rows = fetch_('post', `${BASE}/schools/${SCHOOL}:runQuery`, {
    structuredQuery: {
      from: [{ collectionId: collection }],
      where: { fieldFilter: { field: { fieldPath: 'studentId' }, op: 'EQUAL', value: { stringValue: String(studentId) } } },
    },
  });
  return rows.filter(r => r.document).map(r => r.document.fields || {});
}

function list_() {
  const out = [];
  let token = '';
  do {
    const r = fetch_('get', `${BASE}/schools/${SCHOOL}/students?pageSize=300${token ? '&pageToken=' + token : ''}`
      + '&mask.fieldPaths=name_ko&mask.fieldPaths=last_en&mask.fieldPaths=first_en&mask.fieldPaths=grade&mask.fieldPaths=status');
    (r.documents || []).forEach(d => {
      const s = pick_(d.fields, ['name_ko', 'last_en', 'first_en', 'grade', 'status']);
      if (s.status && s.status !== 'active') return;
      s.id = d.name.split('/').pop();
      out.push(s);
    });
    token = r.nextPageToken || '';
  } while (token);
  return { updated: new Date().toISOString(), students: out };
}

function student_(id) {
  const d = fetch_('get', `${BASE}/schools/${SCHOOL}/students/${id}`);
  const s = pick_(d.fields, ['name_ko', 'last_en', 'first_en', 'grade', 'status']);
  s.id = id;
  const grades = query_('grades', id).map(f =>
    pick_(f, ['termCode', 'title', 'grade', 'score', 'credit', 'weighted', 'source', 'behind', 'geniusAsOf', 'gLevel']));
  const attendance = query_('attendance', id).map(f => pick_(f, ['date', 'termCode', 'code', 'approved', 'note']));
  audit_(id);
  return { updated: new Date().toISOString(), student: s, grades, attendance };
}

function audit_(id) {
  try {
    const by = Session.getEffectiveUser().getEmail().toLowerCase();
    fetch_('post', `${BASE}/schools/${SCHOOL}/audit`, {
      fields: { // qum-sis 변경 이력과 같은 모양. op=view 로 열람만 표시
        path: { stringValue: `schools/${SCHOOL}/students/${id}` },
        col: { stringValue: 'students' },
        docId: { stringValue: String(id) },
        op: { stringValue: 'view' },
        count: { integerValue: '1' },
        studentIds: { arrayValue: { values: [{ stringValue: String(id) }] } },
        data: { stringValue: '안경 열람' },
        before: { nullValue: null },
        by: { stringValue: by },
        role: { stringValue: 'g2-glasses' },
        at: { timestampValue: new Date().toISOString() },
      },
    });
  } catch (e) { /* 기록 실패는 열람을 막지 않음 */ }
}

/** 배포한 뒤 편집기에서 실행: 실행 기록에 QR 페이지 주소가 나온다. 그 주소를 맥 브라우저로 열어 QR을 찍는다. */
function qrLink() {
  const key = PropertiesService.getScriptProperties().getProperty('G2_KEY');
  const url = RELAY_URL; // 2026-12-20: 폰에서 Apps Script 주소가 안 열려 클라우드 함수 주소를 쓴다
  if (!key) throw new Error('먼저 setup()을 실행하세요.');
  pushKeyHash();
  Logger.log('https://joonkim-lab.github.io/morning-devotion/g2student/qr.html#g=' + encodeURIComponent(url + '?k=' + key));
}

/** 열쇠를 바꿀 때: 실행 후 qrLink()로 새 QR을 만들고 안경 앱에 다시 찍는다. 옛 QR은 바로 못 쓴다. */
function rotateKey() {
  PropertiesService.getScriptProperties().deleteProperty('G2_KEY');
  setup();
}

/** 연결 확인: 학생 수만 기록에 적는다(이름은 적지 않음). */
function checkAccess() {
  Logger.log('계정 ' + Session.getEffectiveUser().getEmail() + ' · 재학생 ' + list_().students.length + '명');
  try { stt_(Utilities.base64Encode(Utilities.newBlob('').getBytes().concat(new Array(16000).fill(0))), []); Logger.log('음성 인식: 됨'); }
  catch (err) { Logger.log('음성 인식: 안 됨 · ' + err); }
}

/** 열쇠의 지문(sha256)만 Firestore g2relay/config 에 적는다. 클라우드 함수가 이 지문으로 열쇠를 확인한다. 열쇠 원문은 보내지 않는다. */
function pushKeyHash() {
  const key = PropertiesService.getScriptProperties().getProperty('G2_KEY');
  if (!key) throw new Error('먼저 setup()을 실행하세요.');
  const hash = Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, key)).replace(/=+$/, '');
  fetch_('patch', `${BASE}/g2relay/config`, { fields: { keyHash: { stringValue: hash }, at: { timestampValue: new Date().toISOString() } } });
  Logger.log('열쇠 지문을 올렸습니다.');
}
