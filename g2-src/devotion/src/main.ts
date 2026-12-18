import {
  waitForEvenAppBridge,
  TextContainerProperty,
  CreateStartUpPageContainer,
  TextContainerUpgrade,
  OsEventTypeList,
} from '@evenrealities/even_hub_sdk'
import { paginate } from './paginate'
import { buildDevotion, fetchDay, kstDate, type Devotion } from './devotion'

// 화면 576x288 · 줄 높이 27px 고정
// 위: 마당 이름(30) / 가운데: 본문(224, 8줄) / 아래: 쪽수(30)
const HEAD_H = 30
const BODY_Y = 32
const BODY_H = 224
const BODY_PAD = 4
const FOOT_Y = 258
const INNER_W = 576 - 2 * BODY_PAD
const INNER_H = BODY_H - 2 * BODY_PAD

interface Page {
  label: string
  text: string
}

// ── 묵상 불러오기: 오늘 것이 없으면(자정 직후 등) 어제 것 ──
async function loadPages(): Promise<{ pages: Page[]; devotion: Devotion | null }> {
  let raw = await fetchDay(kstDate(0))
  let note = ''
  if (!raw?.meditation) {
    const y = await fetchDay(kstDate(-1))
    if (y?.meditation) {
      raw = y
      note = '오늘 묵상이 아직 없어 어제 묵상을 보여 드립니다.'
    }
  }
  if (!raw) {
    return {
      devotion: null,
      pages: [{ label: '개인묵상', text: '묵상을 불러오지 못했습니다.\n\n인터넷 연결을 확인하고 다시 열어 주세요.' }],
    }
  }

  const dv = buildDevotion(raw)
  const pages: Page[] = []

  // 첫 장: 날짜 + 제목
  pages.push({
    label: `개인묵상 · ${dv.date}`,
    text: [dv.title, note, '저절로 넘어갑니다.\n누르면 멈춤 · 다시 누르면 이어서\n위아래로 밀면 앞뒤 쪽'].filter(Boolean).join('\n\n'),
  })

  for (const s of dv.sections) {
    const chunks = paginate(s.text, { width: INNER_W, height: INNER_H })
    chunks.forEach((c, i) => {
      pages.push({ label: chunks.length > 1 ? `${s.label} (${i + 1}/${chunks.length})` : s.label, text: c })
    })
  }

  pages.push({ label: '끝', text: '오늘 묵상을 마쳤습니다.\n\n두 번 누르면 닫힙니다.' })
  return { pages, devotion: dv }
}

const bridge = await waitForEvenAppBridge()

let pages: Page[] = [{ label: '개인묵상', text: '오늘 묵상을 불러오는 중입니다…' }]
let current = 0

const head = new TextContainerProperty({
  xPosition: 0, yPosition: 0, width: 576, height: HEAD_H,
  borderWidth: 0, borderColor: 5, paddingLength: 4,
  containerID: 1, containerName: 'head',
  content: pages[0].label, isEventCapture: 0,
})
const body = new TextContainerProperty({
  xPosition: 0, yPosition: BODY_Y, width: 576, height: BODY_H,
  borderWidth: 0, borderColor: 5, paddingLength: BODY_PAD,
  containerID: 2, containerName: 'body',
  content: pages[0].text, isEventCapture: 1,
})
const foot = new TextContainerProperty({
  xPosition: 0, yPosition: FOOT_Y, width: 576, height: 30,
  borderWidth: 0, borderColor: 5, paddingLength: 4,
  containerID: 3, containerName: 'foot',
  content: '', isEventCapture: 0,
})

const created = await bridge.createStartUpPageContainer(
  new CreateStartUpPageContainer({ containerTotalNum: 3, textObject: [head, body, foot] }),
)
if (created !== 0) console.error('createStartUpPageContainer failed:', created)

// ── 자동 넘김 ──
// 쪽 글자 수 ÷ 읽는 속도(글자/초) + 여유 2초. 질문·기도·끝 쪽에 오면 저절로 멈춤.
const SPEEDS: Record<string, { name: string; cps: number }> = {
  slow: { name: '느리게', cps: 4.5 },
  normal: { name: '보통', cps: 6.5 },
  fast: { name: '빠르게', cps: 9 },
}
let speed = 'normal'
let paused = false
let timer: ReturnType<typeof setTimeout> | null = null
const STOP_AT = ['오늘의 질문', '기도', '끝']

function waitMs(p: Page) {
  const chars = p.text.replace(/\s+/g, '').length
  return Math.max(4000, (chars / SPEEDS[speed].cps) * 1000 + 2000)
}

function schedule() {
  if (timer) clearTimeout(timer)
  timer = null
  if (paused || current >= pages.length - 1) return
  timer = setTimeout(() => go(current + 1), waitMs(pages[current]))
}

function setPaused(v: boolean) {
  paused = v
  render().catch(err => console.error(err))
}

function setSpeed(key: string) {
  if (!SPEEDS[key]) return
  speed = key
  bridge.setLocalStorage('speed', key).catch(() => {})
  render().catch(err => console.error(err))
}

function footLabel() {
  const state = current >= pages.length - 1 ? '' : paused ? '  ·  멈춤 (누르면 이어서)' : `  ·  자동 ${SPEEDS[speed].name}`
  return `${current + 1} / ${pages.length}${state}`
}

// 빠르게 눌러도 화면 쓰기가 겹치지 않게 줄 세움
let rendering: Promise<unknown> = Promise.resolve()
function render() {
  const p = pages[current]
  rendering = rendering.then(async () => {
    await bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: 1, containerName: 'head', content: p.label }))
    await bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: 2, containerName: 'body', content: p.text }))
    await bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: 3, containerName: 'foot', content: footLabel() }))
  })
  mirror()
  schedule()
  // 어디까지 읽었는지 기억 (같은 날 다시 열면 그 쪽부터)
  bridge.setLocalStorage('pos', `${pageKey}|${current}`).catch(() => {})
  return rendering
}

function go(index: number) {
  if (index < 0 || index >= pages.length || index === current) return
  current = index
  // 질문·기도·끝 쪽에 닿으면 멈춰서 머물게
  if (STOP_AT.some(l => pages[current].label.startsWith(l))) paused = true
  render().catch(err => console.error(err))
}

let pageKey = ''
const loaded = await loadPages()
pages = loaded.pages
pageKey = loaded.devotion?.date ?? ''
current = 0
try {
  const saved = await bridge.getLocalStorage('pos')
  const [k, n] = (saved ?? '').split('|')
  if (k && k === pageKey && Number(n) > 0 && Number(n) < pages.length - 1) current = Number(n)
} catch {
  /* 기억 없음 */
}
try {
  const sp = await bridge.getLocalStorage('speed')
  if (sp && SPEEDS[sp]) speed = sp
} catch {
  /* 기본 속도 */
}
await render()

function eventTypeOf(envelope?: { eventType?: OsEventTypeList }): OsEventTypeList | null {
  if (!envelope) return null
  return envelope.eventType ?? OsEventTypeList.CLICK_EVENT
}

const unsubscribe = bridge.onEvenHubEvent(event => {
  const sysType = eventTypeOf(event.sysEvent)
  const textType = eventTypeOf(event.textEvent)

  if (sysType === OsEventTypeList.DOUBLE_CLICK_EVENT || textType === OsEventTypeList.DOUBLE_CLICK_EVENT) {
    bridge.shutDownPageContainer(1)
    return
  }
  if (textType === OsEventTypeList.SCROLL_TOP_EVENT) return go(current - 1)
  if (textType === OsEventTypeList.SCROLL_BOTTOM_EVENT) return go(current + 1)
  if (sysType === OsEventTypeList.CLICK_EVENT || textType === OsEventTypeList.CLICK_EVENT) {
    // 누르면 멈춤 ↔ 이어서 (멈춘 쪽에서 누르면 다음 쪽으로 넘어가며 다시 시작)
    if (paused) {
      paused = false
      if (current < pages.length - 1) return go(current + 1)
      return render()
    }
    return setPaused(true)
  }
  if (sysType === OsEventTypeList.SYSTEM_EXIT_EVENT || sysType === OsEventTypeList.ABNORMAL_EXIT_EVENT) unsubscribe()
})

// ── 폰 화면: 지금 쪽을 크게 보여 줌 ──
const app = document.querySelector<HTMLDivElement>('#app')!
app.innerHTML = `
  <main style="margin:auto;padding:24px;max-width:640px;width:100%;box-sizing:border-box;">
    <header style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:14px;">
      <h1 style="font-size:17px;font-weight:600;margin:0;">개인묵상 · 안경</h1>
      <span id="count" style="font-size:12px;color:#9a9a8a;"></span>
    </header>
    <div id="label" style="font-size:13px;color:#c9b77a;margin-bottom:8px;"></div>
    <pre id="mirror" style="background:#2a2823;border:1px solid #3d3a32;border-radius:12px;padding:18px;font:15px/1.65 -apple-system,system-ui,sans-serif;white-space:pre-wrap;word-break:keep-all;color:#ece6d6;margin:0;"></pre>
    <div id="speeds" style="display:flex;gap:8px;margin-top:14px;"></div>
    <nav style="display:flex;gap:10px;margin-top:10px;">
      <button id="prev" style="flex:1;padding:12px;border-radius:10px;border:1px solid #3d3a32;background:#2a2823;color:#ece6d6;font-size:15px;">앞 쪽</button>
      <button id="pause" style="flex:1;padding:12px;border-radius:10px;border:1px solid #3d3a32;background:#2a2823;color:#ece6d6;font-size:15px;">멈춤</button>
      <button id="next" style="flex:1;padding:12px;border-radius:10px;border:0;background:#c9b77a;color:#1e1c18;font-size:15px;font-weight:600;">다음 쪽</button>
    </nav>
  </main>
`
document.getElementById('prev')!.onclick = () => go(current - 1)
document.getElementById('next')!.onclick = () => go(current + 1)
document.getElementById('pause')!.onclick = () => setPaused(!paused)
const speedsEl = document.getElementById('speeds')!
for (const [key, v] of Object.entries(SPEEDS)) {
  const b = document.createElement('button')
  b.dataset.speed = key
  b.textContent = v.name
  b.style.cssText = 'flex:1;padding:9px;border-radius:999px;border:1px solid #3d3a32;font-size:14px;'
  b.onclick = () => setSpeed(key)
  speedsEl.appendChild(b)
}

function mirror() {
  const p = pages[current]
  const m = document.getElementById('mirror')
  if (!m) return
  m.textContent = p.text
  document.getElementById('label')!.textContent = p.label
  document.getElementById('count')!.textContent = footLabel()
  const pb = document.getElementById('pause')
  if (pb) pb.textContent = paused ? '이어서' : '멈춤'
  document.querySelectorAll<HTMLButtonElement>('#speeds button').forEach(b => {
    const on = b.dataset.speed === speed
    b.style.background = on ? '#c9b77a' : '#2a2823'
    b.style.color = on ? '#1e1c18' : '#ece6d6'
  })
}
mirror()
