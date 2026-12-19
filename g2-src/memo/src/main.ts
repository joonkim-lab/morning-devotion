import {
  waitForEvenAppBridge,
  TextContainerProperty,
  CreateStartUpPageContainer,
  TextContainerUpgrade,
  OsEventTypeList,
} from '@evenrealities/even_hub_sdk'
import { paginate } from './paginate'

// 아이폰 메모 「Even G2」 폴더 → 맥미니가 암호화해 올린 파일을 열쇠로 풀어 보여 준다.
// 열쇠는 QR 주소 끝(#k=...)으로 들어오고, 이 기기에만 저장된다.
const SOURCES = [
  'https://joonkim-lab.github.io/morning-devotion/g2memo/notes.enc.json',
  'https://raw.githubusercontent.com/joonkim-lab/morning-devotion/main/g2memo/notes.enc.json',
]
const BODY_PAD = 4
const INNER_W = 576 - 2 * BODY_PAD
const INNER_H = 224 - 2 * BODY_PAD

interface Note { title: string; body: string; modified: string }
interface Page { label: string; text: string; note: number }

const b64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0))
const b64url = (s: string) => b64(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4))

function clean(s: string) {
  return (s ?? '')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, '')
    .replace(/[\u0590-\u05FF\uFB1D-\uFB4F]+/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function when(iso: string) {
  const d = new Date(iso)
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

const bridge = await waitForEvenAppBridge()

// ── 열쇠: 주소 끝 #k= 가 있으면 저장, 없으면 저장된 것 사용 ──
let keyStr = new URLSearchParams(location.hash.slice(1)).get('k') ?? ''
if (keyStr) {
  await bridge.setLocalStorage('g2memo_key', keyStr).catch(() => {})
  try { localStorage.setItem('g2memo_key', keyStr) } catch {}
} else {
  keyStr = (await bridge.getLocalStorage('g2memo_key').catch(() => '')) || ''
  if (!keyStr) try { keyStr = localStorage.getItem('g2memo_key') ?? '' } catch {}
}

async function loadNotes(): Promise<{ notes: Note[]; updated: string } | string> {
  if (!keyStr) return '열쇠가 없습니다.\n\n맥북 「옮김」 폴더의\nG2 메모 QR로 열어 주세요.'
  let enc: any = null
  for (const u of SOURCES) {
    try {
      const r = await fetch(`${u}?v=${Date.now()}`, { cache: 'no-store' })
      if (r.ok) { enc = await r.json(); break }
    } catch { /* 다음 */ }
  }
  if (!enc) return '메모를 불러오지 못했습니다.\n\n인터넷 연결을 확인해 주세요.'
  try {
    const key = await crypto.subtle.importKey('raw', b64url(keyStr), 'AES-GCM', false, ['decrypt'])
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(enc.n) }, key, b64(enc.c))
    return JSON.parse(new TextDecoder().decode(plain))
  } catch {
    return '메모를 풀지 못했습니다.\n\n열쇠가 바뀌었을 수 있습니다.\n새 QR로 다시 열어 주세요.'
  }
}

function buildPages(notes: Note[], updated: string): Page[] {
  const pages: Page[] = []
  const list = notes.map((n, i) => `${i + 1}. ${clean(n.title)}`).join('\n')
  const head = `메모 ${notes.length}개 · ${when(updated)} 기준`
  paginate(list || '「Even G2」 폴더에 메모가 없습니다.', { width: INNER_W, height: INNER_H }).forEach(t =>
    pages.push({ label: head, text: t, note: -1 }),
  )
  notes.forEach((n, i) => {
    const body = clean(n.body) || '(내용 없음)'
    const chunks = paginate(body, { width: INNER_W, height: INNER_H })
    chunks.forEach((t, j) =>
      pages.push({
        label: `${i + 1}/${notes.length} ${clean(n.title)}${chunks.length > 1 ? ` (${j + 1}/${chunks.length})` : ''}`,
        text: t,
        note: i,
      }),
    )
  })
  return pages
}

let pages: Page[] = [{ label: 'G2 메모', text: '메모를 불러오는 중입니다…', note: -1 }]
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
  const foot = pages.length > 1 ? `${current + 1} / ${pages.length}   ·   누르면 다음 메모` : ''
  rendering = rendering.then(async () => {
    await bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: 1, containerName: 'head', content: p.label }))
    await bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: 2, containerName: 'body', content: p.text }))
    await bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: 3, containerName: 'foot', content: foot }))
  })
  mirror()
  return rendering
}
function go(i: number) {
  if (i < 0 || i >= pages.length || i === current) return
  current = i
  render().catch(console.error)
}
function nextNote() {
  const now = pages[current].note
  const i = pages.findIndex((p, k) => k > current && p.note !== now)
  go(i === -1 ? 0 : i) // 마지막 메모에서 누르면 목록으로
}

async function refresh() {
  const r = await loadNotes()
  pages = typeof r === 'string' ? [{ label: 'G2 메모', text: r, note: -1 }] : buildPages(r.notes, r.updated)
  current = 0
  await render()
}

bridge.onEvenHubEvent(event => {
  const t = (e?: { eventType?: OsEventTypeList }) => (e ? e.eventType ?? OsEventTypeList.CLICK_EVENT : null)
  const s = t(event.sysEvent), x = t(event.textEvent)
  if (s === OsEventTypeList.DOUBLE_CLICK_EVENT || x === OsEventTypeList.DOUBLE_CLICK_EVENT) return void bridge.shutDownPageContainer(1)
  if (x === OsEventTypeList.SCROLL_TOP_EVENT) return go(current - 1)
  if (x === OsEventTypeList.SCROLL_BOTTOM_EVENT) return go(current + 1)
  if (s === OsEventTypeList.CLICK_EVENT || x === OsEventTypeList.CLICK_EVENT) return nextNote()
})

// ── 폰 화면 ──
document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
  <main style="margin:auto;padding:24px;max-width:640px;width:100%;box-sizing:border-box;">
    <header style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:14px;">
      <h1 style="font-size:17px;font-weight:600;margin:0;">G2 메모</h1>
      <button id="reload" style="padding:6px 12px;border-radius:999px;border:1px solid #3d3a32;background:#2a2823;color:#ece6d6;font-size:13px;">새로고침</button>
    </header>
    <div id="label" style="font-size:13px;color:#c9b77a;margin-bottom:8px;"></div>
    <pre id="mirror" style="background:#2a2823;border:1px solid #3d3a32;border-radius:12px;padding:18px;font:15px/1.65 -apple-system,system-ui,sans-serif;white-space:pre-wrap;word-break:keep-all;color:#ece6d6;margin:0;"></pre>
    <p style="font-size:12px;color:#9a9a8a;margin-top:12px;">아이폰 메모의 「Even G2」 폴더가 5분 안에 반영됩니다.</p>
    <div style="margin-top:18px;border-top:1px solid #3d3a32;padding-top:14px;">
      <div style="font-size:13px;color:#c9b77a;margin-bottom:8px;">열쇠 <span id="keystate" style="color:#9a9a8a;"></span></div>
      <div style="display:flex;gap:8px;">
        <input id="keyin" type="password" placeholder="열쇠 붙여넣기" autocomplete="off" style="flex:1;min-width:0;padding:10px;border-radius:10px;border:1px solid #3d3a32;background:#2a2823;color:#ece6d6;font-size:14px;">
        <button id="keysave" style="padding:10px 14px;border-radius:10px;border:0;background:#c9b77a;color:#1e1c18;font-size:14px;font-weight:600;">저장</button>
      </div>
    </div>
  </main>`
document.getElementById('reload')!.onclick = () => refresh()
const keyState = () => { document.getElementById('keystate')!.textContent = keyStr ? '· 저장됨' : '· 없음' }
document.getElementById('keysave')!.onclick = async () => {
  const el = document.getElementById('keyin') as HTMLInputElement
  let v = el.value.trim()
  const m = v.match(/[#&]k=([A-Za-z0-9_-]+)/) // QR 주소 전체를 붙여넣어도 됨
  if (m) v = m[1]
  if (!v) return
  keyStr = v
  await bridge.setLocalStorage('g2memo_key', v).catch(() => {})
  try { localStorage.setItem('g2memo_key', v) } catch {}
  el.value = ''
  keyState()
  refresh()
}
keyState()
function mirror() {
  const m = document.getElementById('mirror')
  if (!m) return
  m.textContent = pages[current].text
  document.getElementById('label')!.textContent = pages[current].label
}

await refresh()
