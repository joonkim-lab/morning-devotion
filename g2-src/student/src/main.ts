import {
  waitForEvenAppBridge,
  TextContainerProperty,
  CreateStartUpPageContainer,
  TextContainerUpgrade,
  OsEventTypeList,
} from '@evenrealities/even_hub_sdk'
import { paginateLines } from './paginate'
import type { Student, Grade, Att, Record, Roster } from './types'
import { SAMPLE_ROSTER, SAMPLE_RECORDS } from './sample'
import manifest from '../app.json'

// 교장용 학생 기록: 안경을 누르고 「하원이 요즘 출결 어때?」처럼 말하거나 폰에서 학생을 고르면
// 안경에 요약 · 최근 2주 출결 · 이번 학기 성적 · 학기 출결을 보여 준다.
// 자료는 qum-sis(Firestore)를 Apps Script 중계(gas/Code.gs)로 읽는다. 열쇠가 없으면 가짜 자료.
const KEY_NAME = 'g2student'
const BOX = { width: 576 - 8, height: 224 - 8 }

interface Page { label: string; text: string; section: number }

// ── 계산 ──
const PTS: { [k: string]: number } = { A: 4, B: 3, C: 2, D: 1, F: 0 }
const termKey = (tc = '') => { const m = /^(\d{4})([FSU])$/.exec(tc); return m ? +m[1] + ({ F: 0.5, S: 0, U: 0.25 } as any)[m[2]] : 0 }
const termOfDate = (d: string) => { const [y, m] = d.split('-').map(Number); return m >= 8 ? `${y}F` : `${y}S` }
const termLabel = (tc = '') => { const m = /^(\d{4})([FSU])$/.exec(tc); if (!m) return tc; const y = +m[1]
  return m[2] === 'F' ? `Fall ${y}-${String(y + 1).slice(2)}` : m[2] === 'S' ? `Spring ${y - 1}-${String(y).slice(2)}` : `Summer ${y - 1}-${String(y).slice(2)}` }
const finalCode = (a: Att) => (a.approved ? a.code.replace('u.', 'e.') : a.code)
function gpa(rows: Grade[]) {
  const done = rows.filter(r => r.grade && r.grade in PTS && (r.credit ?? 0) > 0)
  const cr = done.reduce((a, r) => a + (r.credit ?? 0), 0)
  return cr ? done.reduce((a, r) => a + PTS[r.grade!] * (r.credit ?? 0), 0) / cr : null
}
const md = (iso: string) => { const [, m, d] = iso.split('-'); return `${+m}/${+d}` }
const clean = (s = '') => s.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, '').replace(/[\u0590-\u05FF\uFB1D-\uFB4F]+/g, '').trim()
const nameOf = (s: Student) => clean(s.name_ko || `${s.first_en ?? ''} ${s.last_en ?? ''}`.trim() || s.id)
const ATT: { [k: string]: string } = { 'u.a': '무단 결석', 'u.t': '무단 지각', 'e.a': '인정 결석', 'e.t': '인정 지각' }
const status = (b?: number | null) => (b == null ? '' : b <= 4 ? '' : b <= 10 ? `  밀림 ${b}` : `  밀림 ${b}!`)

const DAY = 86400000
const ymd = (t: number) => new Date(t + 9 * 3600000).toISOString().slice(0, 10) // 한국 날짜
const SEC = { summary: 0, recent: 1, grades: 2, done: 3, term: 4 }

function buildPages(r: Record): Page[] {
  const s = r.student
  const grades = r.grades.filter(g => g.termCode)
  const att = r.attendance.map(a => ({ ...a, termCode: a.termCode || termOfDate(a.date) })).sort((a, b) => b.date.localeCompare(a.date))
  const terms = [...new Set([...grades.map(g => g.termCode!), ...att.map(a => a.termCode)])].sort((a, b) => termKey(b) - termKey(a))
  const now = terms[0] ?? ''
  const cur = grades.filter(g => g.termCode === now).sort((a, b) => (a.title ?? '').localeCompare(b.title ?? ''))
  const curAtt = att.filter(a => a.termCode === now)
  const cnt = (c: string) => curAtt.filter(a => finalCode(a) === c).length
  const cum = gpa(grades)
  const scored = cur.filter(g => typeof g.score === 'number')
  const avg = scored.length ? scored.reduce((a, g) => a + (g.score as number), 0) / scored.length : null
  const behind = cur.filter(g => (g.behind ?? 0) > 4)

  const who = `${nameOf(s)}${s.grade ? ` · ${s.grade}학년` : ''}`
  const summary = [
    `${nameOf(s)}  (${s.id})${s.grade ? `  ${s.grade}학년` : ''}`,
    `${termLabel(now)} · ${cur.length}과목${avg != null ? ` · 평균 ${avg.toFixed(1)}` : ''}`,
    cum != null ? `누적 GPA ${cum.toFixed(2)}` : '누적 GPA 없음',
    behind.length ? `밀린 과목 ${behind.length}  ${behind.map(g => clean(g.title)).join(', ')}` : '밀린 과목 없음',
    `출결  무단 결석 ${cnt('u.a')} · 지각 ${cnt('u.t')}`,
    `      인정 결석 ${cnt('e.a')} · 지각 ${cnt('e.t')}`,
    att[0] ? `최근  ${md(att[0].date)} ${ATT[finalCode(att[0])] ?? att[0].code}` : '최근  출결 기록 없음',
  ].join('\n')

  const scores = cur.map(g => {
    const sc = typeof g.score === 'number' ? `${Math.round(g.score)}%` : ''
    return `${clean(g.title)}  ${[sc, g.grade].filter(Boolean).join(' ')}${status(g.behind)}`
  }).join('\n')

  const attText = [
    `${termLabel(now)}  무단 ${cnt('u.a') + cnt('u.t')} · 인정 ${cnt('e.a') + cnt('e.t')}`,
    ...curAtt.map(a => `${md(a.date)}  ${ATT[finalCode(a)] ?? a.code}${a.note ? `  ${clean(a.note)}` : ''}`),
  ].join('\n')

  // 완료 성적: 등급(A~F)이 매겨진 과목, 최근 학기부터
  const done = grades.filter(g => g.grade && /^[A-F]/.test(g.grade))
  const doneTerms = [...new Set(done.map(g => g.termCode!))].sort((a, b) => termKey(b) - termKey(a))
  const doneText = done.length
    ? [
        `누적 GPA ${cum != null ? cum.toFixed(2) : '-'} · 이수 ${done.reduce((a, g) => a + (g.credit ?? 0), 0)}학점`,
        ...doneTerms.flatMap(tc => {
          const rows = done.filter(g => g.termCode === tc)
          const tg = gpa(rows)
          return [`[${termLabel(tc)}]${tg != null ? `  GPA ${tg.toFixed(2)}` : ''}`,
            ...rows.map(g => `${clean(g.title)}  ${g.grade}${typeof g.score === 'number' ? `  ${Math.round(g.score)}%` : ''}`)]
        }),
      ].join('\n')
    : '완료된 과목 성적이 아직 없습니다.'

  const today = ymd(Date.now()), from = ymd(Date.now() - 13 * DAY)
  const two = att.filter(a => a.date >= from && a.date <= today)
  const c2 = (c: string) => two.filter(a => finalCode(a) === c).length
  const recentText = two.length
    ? [
        `${md(from)} ~ ${md(today)}  예외 ${two.length}건`,
        `무단 결석 ${c2('u.a')} · 무단 지각 ${c2('u.t')}`,
        `인정 결석 ${c2('e.a')} · 인정 지각 ${c2('e.t')}`,
        ...two.map(a => `${md(a.date)}  ${ATT[finalCode(a)] ?? a.code}${a.note ? `  ${clean(a.note)}` : ''}`),
      ].join('\n')
    : `${md(from)} ~ ${md(today)}\n결석·지각 기록이 없습니다.\n(출결은 예외만 기록하므로 모두 출석입니다.)`

  const sections: [string, string][] = [
    ['요약', summary],
    ['최근 2주 출결', recentText],
    [`성적 ${termLabel(now)}`, scores || '이번 학기 성적이 없습니다.'],
    ['완료 성적', doneText],
    ['학기 출결', curAtt.length ? attText : `${termLabel(now)} 출결 예외 없음`],
  ]
  const pages: Page[] = []
  sections.forEach(([title, body], si) => {
    const chunks = paginateLines(body, BOX)
    chunks.forEach((t, j) => pages.push({ label: `${who} · ${title}${chunks.length > 1 ? ` ${j + 1}/${chunks.length}` : ''}`, text: t, section: si }))
  })
  return pages
}

// ── 자료 ──
// 아이폰 카메라로 QR을 찍어 사파리에서 열린 경우(#...&copy=1): 열쇠 주소 복사 화면만 보여 준다.
if (new URLSearchParams(location.hash.slice(1)).get('copy') === '1' && /Safari\//.test(navigator.userAgent)) { // 앱 안 웹뷰에는 Safari/ 가 없다
  const g = new URLSearchParams(location.hash.slice(1)).get('g') ?? ''
  const full = location.href.replace(/&copy=1/, '')
  history.replaceState(null, '', location.pathname)
  document.body.style.background = '#1c1f1d'
  document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
    <main style="margin:auto;padding:28px;max-width:480px;color:#e8ece6;font:16px/1.6 -apple-system,system-ui,sans-serif;text-align:center;">
      <h1 style="font-size:19px;">학생 기록 열쇠</h1>
      <p style="color:#93a096;">${g ? '아래 버튼을 눌러 복사한 뒤, Even 앱의 학생 기록 화면 「열쇠 주소 붙여넣기」 칸에 붙여넣고 「저장」을 누르세요.' : '열쇠가 없는 주소입니다. 맥의 QR을 다시 찍어 주세요.'}</p>
      ${g ? '<button id="cp" style="margin-top:12px;padding:14px 22px;border-radius:12px;border:0;background:#8fc7a0;color:#1c1f1d;font-size:17px;font-weight:600;">열쇠 주소 복사</button><p id="ok" style="color:#8fc7a0;"></p>' : ''}
    </main>`
  document.getElementById('cp')?.addEventListener('click', async () => {
    await navigator.clipboard.writeText(full)
    document.getElementById('ok')!.textContent = '복사했습니다. 이제 Even 앱으로 가서 붙여넣으세요.'
  })
  await new Promise(() => {}) // 여기서 멈춤
}
const bridge = await waitForEvenAppBridge()
let api = '' // Apps Script 웹 앱 주소(열쇠 포함). QR 주소 끝 #g=... 로 들어온다.
{
  const h = new URLSearchParams(location.hash.slice(1)).get('g') ?? ''
  if (h) { api = h; await bridge.setLocalStorage(KEY_NAME, h).catch(() => {}); try { localStorage.setItem(KEY_NAME, h) } catch {} }
  else {
    api = (await bridge.getLocalStorage(KEY_NAME).catch(() => '')) || ''
    if (!api) try { api = localStorage.getItem(KEY_NAME) ?? '' } catch {}
  }
}
// 워크스페이스 계정이 만든 주소(/a/macros/도메인/s/...)는 폰에 다른 구글 로그인이 있으면 오류 화면이 온다.
// 누구나 열 수 있는 /macros/s/... 주소로 바꿔 쓴다.
const norm = (u: string) => u.replace(/^https:\/\/script\.google\.com\/a\/(?:macros\/[^/]+|[^/]+\/macros)\/s\//, 'https://script.google.com/macros/s/')
api = norm(api)
const demo = () => !api

// fetch가 막히면 <script>(JSONP)로 한 번 더 시도한다. 실패하면 원인을 그대로 보여 준다.
let useJsonp = false
function jsonp(url: string): Promise<any> {
  return new Promise((ok, no) => {
    const cb = `g2cb${Date.now()}${Math.floor(Math.random() * 1e6)}`
    const el = document.createElement('script')
    const done = () => { delete (window as any)[cb]; el.remove(); clearTimeout(t) }
    const t = setTimeout(() => { done(); no(new Error('jsonp timeout')) }, 20000)
    ;(window as any)[cb] = (j: any) => { done(); ok(j) }
    el.onerror = () => { done(); no(new Error('jsonp load error')) }
    el.src = `${url}&cb=${cb}`
    document.head.appendChild(el)
  })
}
let lastErr = ''
async function call<T>(params: string): Promise<T | string> {
  const url = `${api}${api.includes('?') ? '&' : '?'}${params}`
  let j: any = null
  if (!useJsonp) {
    try {
      const r = await fetch(url, { cache: 'no-store', redirect: 'follow', credentials: 'omit' })
      if (!r.ok) lastErr = `fetch ${r.status}`
      else j = await r.json()
    } catch (e) { lastErr = `fetch: ${String(e).slice(0, 80)}` }
  }
  if (!j) {
    try { j = await jsonp(url); useJsonp = true } catch (e) { lastErr += ` / ${String(e).slice(0, 60)}` }
  }
  if (!j) return `불러오지 못했습니다.\n${lastErr}`
  if (j.error === 'key') return '열쇠가 맞지 않습니다.\n새 QR로 다시 열어 주세요.'
  if (j.error) return `불러오지 못했습니다.\n${j.error}`
  return j as T
}
const loadRoster = async (): Promise<Roster | string> => (demo() ? SAMPLE_ROSTER : call<Roster>('a=list'))
const loadRecord = async (id: string): Promise<Record | string> =>
  demo() ? SAMPLE_RECORDS[id] ?? '시험 자료가 없는 학생입니다.' : call<Record>(`a=student&id=${encodeURIComponent(id)}`)

// ── 안경 ──
let pages: Page[] = [{ label: '학생 기록', text: '불러오는 중입니다…', section: -1 }]
let current = 0
const mk = (id: number, name: string, y: number, h: number, content: string, cap: 0 | 1) =>
  new TextContainerProperty({
    xPosition: 0, yPosition: y, width: 576, height: h, borderWidth: 0, borderColor: 5,
    paddingLength: 4, containerID: id, containerName: name, content, isEventCapture: cap,
  })
await bridge.createStartUpPageContainer(
  new CreateStartUpPageContainer({
    containerTotalNum: 3,
    textObject: [mk(1, 'head', 0, 30, pages[0].label, 0), mk(2, 'body', 32, 224, pages[0].text, 1), mk(3, 'foot', 258, 30, '', 0)],
  }),
)
let rendering: Promise<unknown> = Promise.resolve()
function render() {
  const p = pages[current]
  const foot = mode === 'choose' ? '밀어서 고르고 누르면 열기' : listening ? '듣는 중…  다시 누르면 끝' : pages.length > 1 ? `${current + 1} / ${pages.length}  ·  밀면 넘김  ·  누르고 말하기` : '누르고 말하기'
  rendering = rendering.then(async () => {
    await bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: 1, containerName: 'head', content: p.label }))
    await bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: 2, containerName: 'body', content: p.text }))
    await bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: 3, containerName: 'foot', content: foot }))
  })
  return rendering
}
function go(i: number) { if (i < 0 || i >= pages.length || i === current) return; current = i; render().catch(console.error) }
const say = (text: string) => { pages = [{ label: '학생 기록', text, section: -1 }]; current = 0; return render() }
async function open(id: string, section = SEC.summary) {
  mode = 'view'
  await say('불러오는 중입니다…')
  const r = await loadRecord(id)
  if (typeof r === 'string') return say(r)
  pages = buildPages(r)
  current = Math.max(0, pages.findIndex(p => p.section === section))
  await render()
}

// ── 말로 묻기 ──
let mode: 'view' | 'choose' = 'view'
let listening = false
let chunks: Uint8Array[] = []
let stopTimer = 0
let choices: { s: Student; section: number }[] = []
const HOME = '누르고 말하세요.\n\n예) 하원이 요즘 출결 어때?\n     서연이 성적 보여 줘\n     도윤이 완료된 성적 알려 줘'

function toBytes(x: unknown): Uint8Array {
  if (x instanceof Uint8Array) return x
  if (Array.isArray(x)) return Uint8Array.from(x as number[])
  if (typeof x === 'string') return Uint8Array.from(atob(x), c => c.charCodeAt(0))
  return new Uint8Array(0)
}
function b64(bytes: Uint8Array) {
  let out = ''
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(out)
}
const given = (s: Student) => { const k = (s.name_ko ?? '').replace(/\(.*\)/, '').trim(); return k.length >= 3 ? k.slice(1) : k }

// 말에서 학생과 보고 싶은 것을 찾는다.
function understand(text: string) {
  const t = text.replace(/\s+/g, '')
  const section = /출결|출석|결석|지각|조퇴|빠졌|안왔|늦/.test(t) ? SEC.recent
    : /완료|최종|지난|이수|성적표|나온|끝난|마친|확정/.test(t) ? SEC.done
    : /성적|점수|학점|공부|과목|GPA|밀린|진도/i.test(t) ? SEC.grades : SEC.summary
  const full = roster.filter(s => s.name_ko && t.includes(s.name_ko.replace(/\(.*\)/, '').trim()))
  const eng = roster.filter(s => s.first_en && t.toLowerCase().includes(s.first_en.toLowerCase()))
  const byGiven = roster.filter(s => given(s).length >= 2 && t.includes(given(s)))
  const hits = full.length ? full : byGiven.length ? byGiven : eng
  return { hits, section }
}

async function startListening() {
  if (listening) return
  if (!roster.length) return void say('학생 명단을 아직 못 불러왔습니다.')
  chunks = []
  listening = true
  mode = 'view'
  pages = [{ label: '학생 기록 · 말로 묻기', text: '듣고 있습니다…\n\n학생 이름과 보고 싶은 것을 말하세요.', section: -1 }]
  current = 0
  render().catch(console.error)
  await bridge.audioControl(true).catch(() => false)
  stopTimer = window.setTimeout(stopListening, 7000)
}

async function stopListening() {
  if (!listening) return
  listening = false
  clearTimeout(stopTimer)
  await bridge.audioControl(false).catch(() => false)
  const len = chunks.reduce((a, c) => a + c.length, 0)
  if (len < 16000) return say('소리가 들리지 않았습니다.\n\n' + HOME) // 0.5초 미만
  const pcm = new Uint8Array(len)
  let o = 0
  for (const c of chunks) { pcm.set(c, o); o += c.length }
  chunks = []
  await say('알아듣는 중…')
  const text = await transcribe(b64(pcm))
  if (text.startsWith('!')) return say(text.slice(1))
  ask(text)
}

async function transcribe(pcm: string): Promise<string> {
  if (demo()) return '하원이 요즘 출결 어때'
  const hints = [...new Set(roster.flatMap(s => [s.name_ko ?? '', given(s)]).filter(x => x.length >= 2))]
  try {
    const r = await fetch(api, { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ pcm, hints }) })
    const j = await r.json()
    if (j.error === 'key') return '!열쇠가 맞지 않습니다.'
    if (j.error) return `!음성 인식이 안 됩니다.\n${j.error}`
    return j.text || '!알아듣지 못했습니다. 다시 눌러 말해 주세요.'
  } catch (e) {
    return `!음성을 보내지 못했습니다.\n${String(e).slice(0, 80)}`
  }
}

function ask(text: string) {
  const { hits, section } = understand(text)
  if (hits.length === 1) return open(hits[0].id, section)
  if (!hits.length) return say(`「${text}」\n\n학생 이름을 못 찾았습니다.\n다시 눌러 말해 주세요.`)
  choices = hits.slice(0, 8).map(s => ({ s, section }))
  mode = 'choose'
  pages = choices.map((_, i) => ({
    label: `「${text}」 · 누구인가요? ${i + 1}/${choices.length}`,
    text: choices.map((x, j) => `${j === i ? '>' : '   '} ${nameOf(x.s)}  ${x.s.grade ?? ''}학년  ${x.s.id}`).join('\n'),
    section: -1,
  }))
  current = 0
  render().catch(console.error)
}
bridge.onEvenHubEvent(event => {
  const pcm = event.audioEvent?.audioPcm
  if (pcm) { if (listening) chunks.push(toBytes(pcm)); return }
  const t = (e?: { eventType?: OsEventTypeList }) => (e ? e.eventType ?? OsEventTypeList.CLICK_EVENT : null)
  const s = t(event.sysEvent), x = t(event.textEvent)
  if (s === OsEventTypeList.DOUBLE_CLICK_EVENT || x === OsEventTypeList.DOUBLE_CLICK_EVENT) return void bridge.shutDownPageContainer(1)
  if (s === OsEventTypeList.SYSTEM_EXIT_EVENT || s === OsEventTypeList.ABNORMAL_EXIT_EVENT) return void bridge.audioControl(false)
  if (x === OsEventTypeList.SCROLL_TOP_EVENT) return go(current - 1)
  if (x === OsEventTypeList.SCROLL_BOTTOM_EVENT) return go(current + 1)
  if (s === OsEventTypeList.CLICK_EVENT || x === OsEventTypeList.CLICK_EVENT) {
    if (listening) return void stopListening()
    if (mode === 'choose') { const c = choices[current]; return void open(c.s.id, c.section) }
    return void startListening()
  }
})

// ── 폰 화면 ──
const C = { bg: '#1c1f1d', card: '#252a27', line: '#36403a', text: '#e8ece6', accent: '#8fc7a0', dim: '#93a096' }
document.body.style.background = C.bg
document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
  <main style="margin:0 auto;padding:24px;max-width:640px;width:100%;box-sizing:border-box;">
    <header style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:14px;">
      <h1 style="font-size:17px;font-weight:600;margin:0;color:${C.text};">학생 기록 <span style="font-size:12px;font-weight:400;color:${C.dim};">v${manifest.version}</span></h1>
      <button id="reload" style="padding:6px 12px;border-radius:999px;border:1px solid ${C.line};background:${C.card};color:${C.text};font-size:13px;">새로고침</button>
    </header>
    <input id="q" type="search" placeholder="이름, 영문 이름, ID, 학년(10)" autocomplete="off"
      style="width:100%;box-sizing:border-box;padding:12px;border-radius:10px;border:1px solid ${C.line};background:${C.card};color:${C.text};font-size:16px;">
    <p id="msg" style="font-size:12px;color:${C.dim};margin:10px 0 0;white-space:pre-wrap;"></p>
    <button id="probe" style="margin-top:8px;padding:6px 12px;border-radius:999px;border:1px solid ${C.line};background:${C.card};color:${C.text};font-size:12px;">연결 검사</button>
    <pre id="probeout" style="font-size:11px;color:${C.dim};white-space:pre-wrap;"></pre>
    <ul id="list" style="list-style:none;padding:0;margin:6px 0 0;"></ul>
    <div style="margin-top:18px;border-top:1px solid ${C.line};padding-top:14px;">
      <div style="font-size:13px;color:${C.accent};margin-bottom:8px;">열쇠 <span id="keystate" style="color:${C.dim};"></span></div>
      <div style="display:flex;gap:8px;">
        <input id="keyin" type="password" placeholder="열쇠 주소 붙여넣기" autocomplete="off" style="flex:1;min-width:0;padding:10px;border-radius:10px;border:1px solid ${C.line};background:${C.card};color:${C.text};font-size:14px;">
        <button id="keysave" style="padding:10px 14px;border-radius:10px;border:0;background:${C.accent};color:${C.bg};font-size:14px;font-weight:600;">저장</button>
      </div>
    </div>
  </main>`
const q = document.getElementById('q') as HTMLInputElement
const list = document.getElementById('list')!
const msg = document.getElementById('msg')!
let roster: Student[] = []
function show() {
  const v = q.value.trim().toLowerCase()
  const hits = roster.filter(s => {
    if (!v) return true
    if (/^\d{1,2}$/.test(v)) return String(s.grade) === v
    if (/^\d{3,}$/.test(v)) return s.id.startsWith(v)
    return [s.name_ko, s.first_en, s.last_en, `${s.first_en} ${s.last_en}`].some(x => (x ?? '').toLowerCase().includes(v))
  }).sort((a, b) => Number(a.grade ?? 0) - Number(b.grade ?? 0) || nameOf(a).localeCompare(nameOf(b)))
  list.replaceChildren(...hits.slice(0, 60).map(s => {
    const li = document.createElement('li')
    li.style.cssText = `padding:12px;border-bottom:1px solid ${C.line};color:${C.text};font-size:15px;display:flex;justify-content:space-between;gap:8px;`
    const n = document.createElement('span'); n.textContent = nameOf(s)
    const g = document.createElement('span'); g.textContent = `${s.grade ?? ''}학년 · ${s.id}`; g.style.color = C.dim
    li.append(n, g)
    li.addEventListener('click', () => {
      ;[...list.children].forEach(c => ((c as HTMLElement).style.color = C.text))
      li.style.color = C.accent
      open(s.id).catch(console.error)
    })
    return li
  }))
}
async function refresh() {
  msg.textContent = '명단을 불러오는 중…'
  const r = await loadRoster()
  if (typeof r === 'string') { roster = []; msg.textContent = r.replace(/\n/g, ' '); show(); return say(r) }
  roster = r.students
  msg.textContent = demo() ? '열쇠가 없어 시험용 가짜 자료를 보여 줍니다.' : `재학생 ${roster.length}명`
  show()
  if (mode === 'view' && pages[0]?.section === -1 && !listening) await say(HOME)
}
const keyState = () => { document.getElementById('keystate')!.textContent = api ? '· 저장됨' : '· 없음' }
document.getElementById('keysave')!.addEventListener('click', async () => {
  const el = document.getElementById('keyin') as HTMLInputElement
  let v = el.value.trim()
  const m = v.match(/[#&]g=([^&\s]+)/) // QR 주소 전체를 붙여넣어도 됨
  if (m) v = decodeURIComponent(m[1])
  if (!/^https:\/\/script\.google\.com\//.test(v)) { msg.textContent = '열쇠 주소가 아닙니다.'; return }
  api = norm(v)
  await bridge.setLocalStorage(KEY_NAME, v).catch(() => {})
  try { localStorage.setItem(KEY_NAME, v) } catch {}
  el.value = ''
  keyState()
  refresh()
})
document.getElementById('reload')!.addEventListener('click', () => refresh())
// 어느 주소가 막히는지 가린다. no-cors는 CORS와 상관없이 '나가기라도 했는지'만 본다.
document.getElementById('probe')!.addEventListener('click', async () => {
  const out = document.getElementById('probeout')!
  const base = api.split('?')[0]
  const tests: [string, string, RequestInit][] = [
    ['github.io', 'https://joonkim-lab.github.io/morning-devotion/g2student/qr.html', { mode: 'no-cors' }],
    ['google.com', 'https://www.google.com/generate_204', { mode: 'no-cors' }],
    ['script(no-cors)', base ? `${base}?a=ping` : 'https://script.google.com/', { mode: 'no-cors' }],
    ['script(cors)', base ? `${base}?a=ping` : 'https://script.google.com/', { credentials: 'omit' }],
    ['usercontent', 'https://script.googleusercontent.com/', { mode: 'no-cors' }],
    ['firestore', 'https://firestore.googleapis.com/', { mode: 'no-cors' }],
  ]
  out.textContent = `origin ${location.origin}\napi ${base.replace(/\/s\/.*/, '/s/…')}\n`
  for (const [name, url, init] of tests) {
    try { const r = await fetch(url, { cache: 'no-store', ...init }); out.textContent += `${name}: 됨 (${r.type} ${r.status})\n` }
    catch (e) { out.textContent += `${name}: 막힘 ${String(e).slice(0, 50)}\n` }
  }
  // 더 자세히: CORS가 되는 다른 주소, 넘겨주기(redirect) 없이, 스크립트 태그, XHR
  const more: [string, () => Promise<string>][] = [
    ['cors github api', async () => { const r = await fetch('https://api.github.com/zen', { cache: 'no-store' }); return `${r.status}` }],
    ['cors raw.github', async () => { const r = await fetch('https://raw.githubusercontent.com/joonkim-lab/morning-devotion/main/README.md', { cache: 'no-store' }); return `${r.status}` }],
    ['cors firestore', async () => { const r = await fetch('https://firestore.googleapis.com/v1/projects/qum-sis/databases/(default)/documents/x/y', { cache: 'no-store' }); return `${r.status}` }],
    ['script manual', async () => { const r = await fetch(`${base}?a=ping`, { redirect: 'manual', credentials: 'omit' }); return `${r.type} ${r.status}` }],
    ['script xhr', () => new Promise(ok => { const x = new XMLHttpRequest(); x.open('GET', `${base}?a=ping`); x.onload = () => ok(`${x.status} ${x.responseText.slice(0, 20)}`); x.onerror = () => ok('error'); x.send() })],
    ['script tag', () => new Promise(ok => { const cb = `p${Date.now()}`; (window as any)[cb] = (j: any) => ok(`됨 ${JSON.stringify(j).slice(0, 20)}`)
      const el = document.createElement('script'); el.onerror = () => ok('load error'); el.src = `${base}?a=ping&cb=${cb}`; document.head.appendChild(el); setTimeout(() => ok('timeout'), 15000) })],
  ]
  more.push(
    ['script 첫 응답', async () => { try { await fetch(`${base}?a=ping`, { mode: 'no-cors', redirect: 'error' }); return '바로 응답(넘겨주기 없음)' } catch { return '넘겨주기(정상)' } }],
    ['cors usercontent', async () => { const r = await fetch('https://script.googleusercontent.com/', { cache: 'no-store' }); return `${r.status}` }],
    ['cors googleapis', async () => { const r = await fetch('https://www.googleapis.com/discovery/v1/apis?fields=kind', { cache: 'no-store' }); return `${r.status}` }],
    ['script post', async () => { const r = await fetch(base, { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'text/plain' }, body: '{}' }); return `${r.status}` }],
  )
  for (const [name, run] of more) {
    try { out.textContent += `${name}: ${await run()}\n` } catch (e) { out.textContent += `${name}: 막힘 ${String(e).slice(0, 40)}\n` }
  }
  out.textContent += `UA ${navigator.userAgent.slice(0, 140)}\n`
  // 구글이 실제로 무엇을 돌려주는지 눈으로 본다.
  const fr = document.createElement('iframe')
  fr.src = `${base}?a=ping`
  fr.style.cssText = 'width:100%;height:150px;background:#fff;border:1px solid #555;margin-top:8px;'
  out.after(fr)
})
q.addEventListener('input', show)
keyState()
await refresh()
// 시험용: 주소 끝 #s=학생ID 이면 바로 연다.
const pre = new URLSearchParams(location.hash.slice(1))
if (pre.get('s')) await open(pre.get('s')!)
else if (pre.get('t')) ask(pre.get('t')!) // 시험용: #t=말한 문장
