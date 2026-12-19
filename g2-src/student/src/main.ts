import {
  waitForEvenAppBridge,
  TextContainerProperty,
  CreateStartUpPageContainer,
  TextContainerUpgrade,
  OsEventTypeList,
} from '@evenrealities/even_hub_sdk'
import { paginateLines } from './paginate'
import type { Student, Count } from './types'
import { SAMPLE } from './sample'

// 교장용 학생 기록 보기: 폰에서 학생을 고르면 안경에 요약 → 성적 → 출결을 쪽으로 보여 준다.
// 지금은 가짜 자료(sample.ts)로만 돈다. 실제 자료를 어디서 받을지는 아직 정하지 않음.
const BODY_PAD = 4
const BOX = { width: 576 - 2 * BODY_PAD, height: 224 - 2 * BODY_PAD }

interface Page { label: string; text: string; section: number }

const sum = (c: Count) => c.ill + c.unexcused + c.other
const avg = (s: Student) =>
  s.scores.length ? s.scores.reduce((a, x) => a + (x.mid + x.final) / 2, 0) / s.scores.length : 0
const who = (s: Student) => `${s.grade}-${s.cls} ${s.no}번 ${s.name}`
const md = (iso: string) => { const [, m, d] = iso.split('-'); return `${+m}/${+d}` }

function countLine(label: string, c: Count) {
  const n = sum(c)
  if (!n) return `${label}  0`
  const parts = [c.ill && `질병 ${c.ill}`, c.unexcused && `미인정 ${c.unexcused}`, c.other && `기타 ${c.other}`].filter(Boolean)
  return `${label}  ${n}  (${parts.join(' · ')})`
}

function buildPages(s: Student, updated: string): Page[] {
  const a = s.attendance
  const low = s.scores.filter(x => x.ach === 'D' || x.ach === 'E').map(x => x.subject)
  const summary = [
    `${s.grade}학년 ${s.cls}반 ${s.no}번  ${s.name}`,
    `성적  ${s.term} 평균 ${avg(s).toFixed(1)}점 · ${s.scores.length}과목`,
    `출결  결석 ${sum(a.absent)} · 지각 ${sum(a.late)} · 조퇴 ${sum(a.early)} · 결과 ${sum(a.partial)}`,
    `미인정  결석 ${a.absent.unexcused} · 지각 ${a.late.unexcused}`,
    low.length ? `살필 과목  ${low.join(', ')}` : '',
    a.recent[0] ? `최근  ${md(a.recent[0].date)} ${a.recent[0].kind} (${a.recent[0].reason})` : '최근  출결 기록 없음',
    s.note ? `메모  ${s.note}` : '',
  ].filter(Boolean).join('\n')

  const scores = s.scores.map(x => `${x.subject}  ${x.mid} · ${x.final} · 수행 ${x.perf}   ${x.ach}`).join('\n')
  const att = [
    countLine('결석', a.absent), countLine('지각', a.late), countLine('조퇴', a.early), countLine('결과', a.partial),
  ].join('\n')
  const recent = a.recent.length
    ? a.recent.map(r => `${md(r.date)}  ${r.kind}  ${r.reason}`).join('\n')
    : '출결 기록이 없습니다.'

  const sections: [string, string][] = [
    ['요약', summary],
    [`성적 ${s.term} (중간·기말·수행)`, scores || '성적 자료가 없습니다.'],
    ['출결', `${att}\n\n${recent}`],
  ]
  const pages: Page[] = []
  sections.forEach(([title, body], si) => {
    // 한 줄씩 끊어 쪽을 나눈다(빈 줄은 문단 구분).
    const chunks = paginateLines(body, BOX)
    chunks.forEach((t, j) =>
      pages.push({
        label: `${who(s)} · ${title}${chunks.length > 1 ? ` ${j + 1}/${chunks.length}` : ''}`,
        text: t,
        section: si,
      }),
    )
  })
  void updated
  return pages
}

const bridge = await waitForEvenAppBridge()
const data = SAMPLE

let pages: Page[] = [{ label: '학생 기록', text: '폰 화면에서 학생을 골라 주세요.', section: -1 }]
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
  const foot = pages.length > 1 ? `${current + 1} / ${pages.length}   ·   누르면 다음 항목` : ''
  rendering = rendering.then(async () => {
    await bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: 1, containerName: 'head', content: p.label }))
    await bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: 2, containerName: 'body', content: p.text }))
    await bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: 3, containerName: 'foot', content: foot }))
  })
  return rendering
}
function go(i: number) {
  if (i < 0 || i >= pages.length || i === current) return
  current = i
  render().catch(console.error)
}
function nextSection() {
  const now = pages[current].section
  const i = pages.findIndex((p, k) => k > current && p.section !== now)
  go(i === -1 ? 0 : i)
}
function open(s: Student) {
  pages = buildPages(s, data.updated)
  current = 0
  render().catch(console.error)
}

bridge.onEvenHubEvent(event => {
  const t = (e?: { eventType?: OsEventTypeList }) => (e ? e.eventType ?? OsEventTypeList.CLICK_EVENT : null)
  const s = t(event.sysEvent), x = t(event.textEvent)
  if (s === OsEventTypeList.DOUBLE_CLICK_EVENT || x === OsEventTypeList.DOUBLE_CLICK_EVENT) return void bridge.shutDownPageContainer(1)
  if (x === OsEventTypeList.SCROLL_TOP_EVENT) return go(current - 1)
  if (x === OsEventTypeList.SCROLL_BOTTOM_EVENT) return go(current + 1)
  if (s === OsEventTypeList.CLICK_EVENT || x === OsEventTypeList.CLICK_EVENT) return nextSection()
})

// ── 폰 화면: 이름·학년반으로 찾고 누르면 안경에 띄움 ──
const C = { bg: '#1c1f1d', card: '#252a27', line: '#36403a', text: '#e8ece6', accent: '#8fc7a0', dim: '#93a096' }
document.body.style.background = C.bg
document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
  <main style="margin:0 auto;padding:24px;max-width:640px;width:100%;box-sizing:border-box;">
    <h1 style="font-size:17px;font-weight:600;margin:0 0 14px;color:${C.text};">학생 기록</h1>
    <input id="q" type="search" placeholder="이름 또는 2-3 (학년-반)" autocomplete="off"
      style="width:100%;box-sizing:border-box;padding:12px;border-radius:10px;border:1px solid ${C.line};background:${C.card};color:${C.text};font-size:16px;">
    <ul id="list" style="list-style:none;padding:0;margin:12px 0 0;"></ul>
    <p id="src" style="font-size:12px;color:${C.dim};margin-top:14px;"></p>
  </main>`
const q = document.getElementById('q') as HTMLInputElement
const list = document.getElementById('list')!
document.getElementById('src')!.textContent = '지금은 시험용 가짜 자료입니다.'
function show() {
  const v = q.value.trim()
  const m = v.match(/^(\d)\s*-\s*(\d+)$/)
  const hits = data.students.filter(s =>
    !v ? true : m ? s.grade === +m[1] && s.cls === +m[2] : s.name.includes(v),
  )
  list.replaceChildren(...hits.slice(0, 40).map(s => {
    const li = document.createElement('li')
    li.style.cssText = `padding:12px;border-bottom:1px solid ${C.line};color:${C.text};font-size:15px;display:flex;justify-content:space-between;`
    const n = document.createElement('span'); n.textContent = s.name
    const g = document.createElement('span'); g.textContent = `${s.grade}학년 ${s.cls}반 ${s.no}번`; g.style.color = C.dim
    li.append(n, g)
    li.addEventListener('click', () => {
      open(s)
      ;[...list.children].forEach(c => ((c as HTMLElement).style.color = C.text))
      li.style.color = C.accent
    })
    return li
  }))
}
q.addEventListener('input', show)
show()
// 시험용: 주소 끝 #s=학생id 이면 바로 연다.
const pre = data.students.find(s => s.id === new URLSearchParams(location.hash.slice(1)).get('s'))
if (pre) open(pre)
else await render()
