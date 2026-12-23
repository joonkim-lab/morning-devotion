import {
  waitForEvenAppBridge,
  TextContainerProperty,
  CreateStartUpPageContainer,
  TextContainerUpgrade,
  RebuildPageContainer,
  OsEventTypeList,
} from '@evenrealities/even_hub_sdk'
import { measureTextWrap } from '@evenrealities/pretext'
import type { Student, Grade, Att, Record, Roster } from './types'
import { SAMPLE_ROSTER, SAMPLE_RECORDS } from './sample'
import manifest from '../app.json'

// 교장용 학생 기록: 안경을 누르고 「하원이 요즘 출결 어때?」처럼 말하거나 폰에서 학생을 고르면
// 안경에 요약 · 최근 2주 출결 · 이번 학기 성적 · 학기 출결을 보여 준다.
// 자료는 qum-sis(Firestore)를 Apps Script 중계(gas/Code.gs)로 읽는다. 열쇠가 없으면 가짜 자료.
const KEY_NAME = 'g2student'
type Cell = [string, string]
interface Table { cells: Cell[]; widths: [number, number, number]; cols: string[] }
interface Page { label: string; text: string; section: number; table?: Table }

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
const SEC = { summary: 2, recent: 1, grades: 2, done: 3, term: 4 } // 요약을 따로 두지 않고 성적 쪽을 첫 화면으로

// 한 칸에 한 줄만 들어가게 자른다.
function fit(text: string, width: number) {
  let t = clean(text)
  if (measureTextWrap(t, width).lineCount <= 1) return t
  while (t.length > 1 && measureTextWrap(t + '..', width).lineCount > 1) t = t.slice(0, -1)
  return t.trimEnd() + '..'
}
const ROWS = 6 // 아래 표 한 쪽의 줄 수
const W_GRADE: [number, number, number] = [304, 120, 152] // 과목 | 점수 | 등급
const W_ATT: [number, number, number] = [110, 170, 296] // 날짜 | 구분 | 메모

// 준킴쌤 손그림(2026-12-22)대로: 위에는 네 칸 표(EA·ET·UA·UT), 아래에는 세 칸 표(과목 | 점수 | 등급).
function buildPages(r: Record): Page[] {
  const s = r.student
  const grades = r.grades.filter(g => g.termCode)
  const att = r.attendance.map(a => ({ ...a, termCode: a.termCode || termOfDate(a.date) })).sort((a, b) => b.date.localeCompare(a.date))
  const terms = [...new Set([...grades.map(g => g.termCode!), ...att.map(a => a.termCode)])].sort((a, b) => termKey(b) - termKey(a))
  const now = terms[0] ?? ''
  const cur = grades.filter(g => g.termCode === now).sort((a, b) => (a.title ?? '').localeCompare(b.title ?? ''))
  const curAtt = att.filter(a => a.termCode === now)
  const who = `${nameOf(s)}${s.grade ? ` ${s.grade}학년` : ''}`
  const counts = (list: Att[]): Cell[] => (['e.a', 'e.t', 'u.a', 'u.t'] as const).map(c =>
    [c.replace('.', '').toUpperCase(), String(list.filter(a => finalCode(a) === c).length)] as Cell)
  const pct = (g: Grade) => (typeof g.score === 'number' ? `${Math.round(g.score)}%` : '')
  const attRows = (list: Att[]) => list.map(a => [md(a.date), ATT[finalCode(a)] ?? a.code, a.note ?? ''])

  const pages: Page[] = []
  const add = (section: number, title: string, cells: Cell[], rows: string[][], widths: [number, number, number], empty: string) => {
    const all = rows.length ? rows : [[empty, '', '']]
    const n = Math.ceil(all.length / ROWS)
    for (let j = 0; j < n; j++) {
      const part = all.slice(j * ROWS, (j + 1) * ROWS)
      const one = rows.length ? widths : ([576, 0, 0] as [number, number, number])
      pages.push({
        label: `${who} · ${title}${n > 1 ? ` ${j + 1}/${n}` : ''}`, section, text: '',
        table: { cells, widths: one, cols: [0, 1, 2].map(c => part.map(row => (one[c] ? fit(row[c] ?? '', one[c] - 12) : '')).join('\n')) },
      })
    }
  }

  // 성적: 미리 수업을 위에, APEX를 아래에(준킴쌤 2026-12-23). qum-sis 성적의 source 로 가른다.
  const MIRI = ['국어', '수학', '영어', '사회', '도덕', '한국사', '과학']
  const miriName = (g: Grade) => clean(g.title).split('·').pop()!.trim()
  const kind = (g: Grade) => (g.source === 'miri' ? 0 : g.source === 'apex' || !g.source ? 1 : 2)
  const groups: [string, string[][]][] = [
    ['[ 미리 수업 ]', cur.filter(g => kind(g) === 0).sort((a, b) => MIRI.indexOf(miriName(a)) - MIRI.indexOf(miriName(b)))
      .map(g => [miriName(g), pct(g), g.grade === 'IP' ? '' : g.grade ?? ''])],
    ['[ APEX ]', cur.filter(g => kind(g) === 1).map(g => [`${clean(g.title)}${status(g.behind)}`, pct(g), g.grade === 'IP' ? '' : g.grade ?? ''])],
    ['[ 그 밖 ]', cur.filter(g => kind(g) === 2).map(g => [`${clean(g.title)}${status(g.behind)}`, pct(g), g.grade === 'IP' ? '' : g.grade ?? ''])],
  ]
  const gradeRows: string[][] = []
  for (const [name, rows] of groups) {
    if (!rows.length) continue
    // 한 묶음이 쪽 사이에서 갈리지 않게, 남은 줄에 다 안 들어가면 다음 쪽에서 시작한다.
    const left = ROWS - (gradeRows.length % ROWS)
    if (left < ROWS && rows.length + 1 > left && rows.length + 1 <= ROWS) for (let i = 0; i < left; i++) gradeRows.push(['', '', ''])
    gradeRows.push([name, '', ''], ...rows)
  }
  add(SEC.grades, `성적 ${termLabel(now)}`, counts(curAtt), gradeRows, W_GRADE, '이번 학기 성적이 없습니다.')

  const today = ymd(Date.now()), from = ymd(Date.now() - 13 * DAY)
  const two = att.filter(a => a.date >= from && a.date <= today)
  add(SEC.recent, `최근 2주 출결 ${md(from)}~${md(today)}`, counts(two), attRows(two), W_ATT, '결석·지각 없음 (모두 출석)')

  // 완료 성적: 등급(A~F)이 매겨진 과목, 최근 학기부터 한 학기씩
  const done = grades.filter(g => g.grade && /^[A-F]/.test(g.grade))
  const cum = gpa(grades)
  const credits = done.reduce((a, g) => a + (g.credit ?? 0), 0)
  const doneTerms = [...new Set(done.map(g => g.termCode!))].sort((a, b) => termKey(b) - termKey(a))
  if (!doneTerms.length) add(SEC.done, '완료 성적', [['누적 GPA', '-'], ['이수 학점', '0'], ['학기 GPA', '-'], ['과목', '0']], [], W_GRADE, '완료된 과목 성적이 아직 없습니다.')
  for (const tc of doneTerms) {
    const rows = done.filter(g => g.termCode === tc)
    const tg = gpa(rows)
    add(SEC.done, `완료 ${termLabel(tc)}`,
      [['누적 GPA', cum != null ? cum.toFixed(2) : '-'], ['이수 학점', String(credits)], ['학기 GPA', tg != null ? tg.toFixed(2) : '-'], ['과목', String(rows.length)]],
      rows.map(g => [g.title ?? '', pct(g), g.grade ?? '']), W_GRADE, '')
  }

  add(SEC.term, `학기 출결 ${termLabel(now)}`, counts(curAtt), attRows(curAtt), W_ATT, '결석·지각 없음 (모두 출석)')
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
// 중계 주소: 클라우드 함수(run.app)만 받는다. 예전 Apps Script 주소가 저장돼 있으면 버린다(폰에서 안 열림).
const RELAY_OK = /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.run\.app(\/|\?|$)/
const norm = (u: string) => (RELAY_OK.test(u) ? u : '')
api = norm(api)
const demo = () => !api

async function call<T>(params: string): Promise<T | string> {
  const url = `${api}${api.includes('?') ? '&' : '?'}${params}`
  let j: any
  try {
    const r = await fetch(url, { cache: 'no-store', credentials: 'omit' })
    if (!r.ok) return `불러오지 못했습니다 (${r.status}).`
    j = await r.json()
  } catch (e) {
    return `불러오지 못했습니다.\n${String(e).slice(0, 80)}`
  }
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
let mode: 'view' | 'choose' = 'view'
let listening = false
type Box = { id: number; name: string; x: number; y: number; w: number; h: number; border: number; content: string; cap: 0 | 1; pad?: number }
const tc = (b: Box) => new TextContainerProperty({
  xPosition: b.x, yPosition: b.y, width: b.w, height: b.h, borderWidth: b.border, borderColor: 5,
  paddingLength: b.pad ?? 4, containerID: b.id, containerName: b.name, content: b.content, isEventCapture: b.cap,
})
// 글 화면: 머리 · 본문 · 꼬리. 표 화면: 머리 · 위 네 칸 · 아래 세 칸(테두리 있음).
function layout(p: Page): { key: string; boxes: Box[] } {
  if (!p.table) {
    const foot = mode === 'choose' ? '밀어서 고르고 누르면 열기' : listening ? '듣는 중…  다시 누르면 끝' : pages.length > 1 ? `${current + 1} / ${pages.length}  ·  밀면 넘김  ·  누르고 말하기` : '누르고 말하기'
    return { key: 'text', boxes: [
      { id: 1, name: 'head', x: 0, y: 0, w: 576, h: 30, border: 0, content: p.label, cap: 0 },
      { id: 2, name: 'body', x: 0, y: 32, w: 576, h: 224, border: 0, content: p.text, cap: 1 },
      { id: 3, name: 'foot', x: 0, y: 258, w: 576, h: 30, border: 0, content: foot, cap: 0 },
    ] }
  }
  const t = p.table
  // 머리 칸이 밀기를 받는다. 글이 칸보다 크면 첫 밀기가 칸 안 스크롤에 먹히므로 여백을 줄여 딱 맞춘다.
  const boxes: Box[] = [{ id: 1, name: 'head', x: 0, y: 0, w: 576, h: 30, border: 0, content: p.label, cap: 1, pad: 1 }]
  t.cells.forEach((c, i) => boxes.push({ id: 2 + i, name: `cell${i}`, x: i * 144, y: 30, w: 144, h: 64, border: 1, content: `${c[0]}\n${c[1]}`, cap: 0 }))
  let x = 0
  t.widths.forEach((w, i) => { if (w) boxes.push({ id: 6 + i, name: `col${i}`, x, y: 96, w, h: 192, border: 1, content: t.cols[i], cap: 0 }); x += w })
  return { key: `table:${t.widths.join(',')}`, boxes }
}
const first = layout(pages[0])
await bridge.createStartUpPageContainer(new CreateStartUpPageContainer({ containerTotalNum: first.boxes.length, textObject: first.boxes.map(tc) }))
let shownKey = first.key
let shown = new Map(first.boxes.map(b => [b.id, b.content]))
let rendering: Promise<unknown> = Promise.resolve()
function render() {
  const { key, boxes } = layout(pages[current])
  rendering = rendering.then(async () => {
    if (key !== shownKey) { // 칸 배치가 달라지면 화면을 새로 짠다
      await bridge.rebuildPageContainer(new RebuildPageContainer({ containerTotalNum: boxes.length, textObject: boxes.map(tc) }))
    } else {
      for (const b of boxes) if (shown.get(b.id) !== b.content)
        await bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: b.id, containerName: b.name, content: b.content }))
    }
    shownKey = key
    shown = new Map(boxes.map(b => [b.id, b.content]))
  }).catch(console.error)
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
  if (!RELAY_OK.test(v)) { msg.textContent = '열쇠 주소가 아닙니다. 새 QR에서 복사해 주세요.'; return }
  api = norm(v)
  await bridge.setLocalStorage(KEY_NAME, v).catch(() => {})
  try { localStorage.setItem(KEY_NAME, v) } catch {}
  el.value = ''
  keyState()
  refresh()
})
document.getElementById('reload')!.addEventListener('click', () => refresh())
// 중계에 닿는지 본다(열쇠 없이 ping).
document.getElementById('probe')!.addEventListener('click', async () => {
  const out = document.getElementById('probeout')!
  const base = api.split('?')[0]
  out.textContent = `중계 ${base.replace(/^https:\/\//, '').slice(0, 40)}\n`
  try { const r = await fetch(`${base}?a=ping`, { cache: 'no-store', credentials: 'omit' }); out.textContent += `ping: ${r.status} ${(await r.text()).slice(0, 30)}\n` }
  catch (e) { out.textContent += `ping: 막힘 ${String(e).slice(0, 60)}\n` }
})
q.addEventListener('input', show)
keyState()
await refresh()
// 시험용: 주소 끝 #s=학생ID 이면 바로 연다.
const pre = new URLSearchParams(location.hash.slice(1))
if (pre.get('s')) await open(pre.get('s')!)
else if (pre.get('t')) ask(pre.get('t')!) // 시험용: #t=말한 문장
