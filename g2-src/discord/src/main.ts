import {
  waitForEvenAppBridge,
  TextContainerProperty,
  CreateStartUpPageContainer,
  TextContainerUpgrade,
  OsEventTypeList,
} from '@evenrealities/even_hub_sdk'
import { measureTextWrap } from '@evenrealities/pretext'
import { pack, type Msg } from './paginate'
import { SAMPLE } from './sample'
import manifest from '../app.json'

// 디스코드 서버의 새 글을 링으로 넘겨 읽는다.
// 「새 글이 왔습니다」 알림은 이 앱이 아니라 Even 앱이 띄운다(public/widget/manifest.json 의 notify).
// 글은 중계(relay/index.js)에서 받고, 어디까지 읽었는지는 이 기기에만 적어 둔다.
interface Channel { id: string; name: string; in?: string; msgs: Msg[] }
export interface Feed { server: string; channels: Channel[] }
interface Page { label: string; text: string; last: string }

const RELAY = import.meta.env.VITE_RELAY || manifest.permissions[0].whitelist[0]
const KEY_NAME = 'g2discord_key'
const SEEN_NAME = 'g2discord_seen'
const INNER_W = 576 - 8
const LINES = 8
const DAY = 86400000

const clean = (s = '') => s
  .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, '')
  .replace(/[\u0590-\u05FF\uFB1D-\uFB4F]+/g, '')
  .replace(/\*\*|~~/g, '')
  .replace(/[ \t]{2,}/g, ' ').replace(/\n\s*\n+/g, '\n').trim()
const newer = (a: string, b?: string) => BigInt(a) > BigInt(b || 0)
const day = (t: number) => new Date(t).toDateString()
function when(t: number) {
  const d = new Date(t), hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
  return day(t) === day(Date.now()) ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`
}
function fit(text: string, width: number) {
  let t = text
  if (measureTextWrap(t, width).lineCount <= 1) return t
  while (t.length > 1 && measureTextWrap(t + '..', width).lineCount > 1) t = t.slice(0, -1)
  return t.trimEnd() + '..'
}

const bridge = await waitForEvenAppBridge()
async function load(name: string) {
  const v = (await bridge.getLocalStorage(name).catch(() => '')) || ''
  if (v) return v
  try { return localStorage.getItem(name) ?? '' } catch { return '' }
}
async function save(name: string, v: string) {
  await bridge.setLocalStorage(name, v).catch(() => {})
  try { localStorage.setItem(name, v) } catch {}
}

let key = await load(KEY_NAME)
let seen: { [channel: string]: string } = {}
try { seen = JSON.parse((await load(SEEN_NAME)) || '{}') } catch {}

// ── 상태 ──
let feed: Feed | null = null
let problem = '불러오는 중입니다…'
let view: 'home' | 'channel' = 'home'
let cursor = 0 // 목록에서 고른 줄
let openId = ''
let pages: Page[] = []
let current = 0

const unread = (c: Channel) =>
  c.msgs.filter(m => !m.me && (seen[c.id] ? newer(m.id, seen[c.id]) : Date.now() - m.at < DAY))
const title = (c: Channel) => `#${clean(c.name) || '채널'}`
const list = () => feed?.channels.filter(c => c.msgs.length) ?? []

const ERRORS: { [k: string]: string } = {
  key: '암호 문장이 맞지 않습니다.\n폰 화면에서 다시 넣어 주세요.',
  'no key': '중계에 암호 문장(G2_KEY)이 없거나\n12자보다 짧습니다.',
  'no token': '중계에 봇 토큰(DISCORD_TOKEN)이 없습니다.',
  token: '봇 토큰이 맞지 않습니다.\n토큰을 새로 만들었다면 중계에도 바꿔 넣어 주세요.',
  'no server': '봇이 아직 서버에 들어가지 않았습니다.',
  'which server': '봇이 여러 서버에 있거나 서버 이름이 다릅니다.\n중계의 DISCORD_GUILD 를 확인해 주세요.',
  intent: '글 내용이 비어 옵니다.\n디스코드 개발자 포털에서\nMessage Content Intent 를 켜 주세요.',
  busy: '디스코드가 잠시 쉬라고 합니다.\n조금 뒤 다시 불러옵니다.',
}
// text/plain 으로 보내 사전 요청(CORS preflight)을 피하고, 열쇠가 주소에 남지 않게 본문에 싣는다.
const post = (path: string) => fetch(RELAY + path, {
  method: 'POST', cache: 'no-store', credentials: 'omit', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
  body: JSON.stringify({ k: key, seen }),
})
async function fetchFeed(): Promise<Feed | string> {
  if (!key) return SAMPLE
  try {
    const r = await post('/')
    if (!r.ok) return `불러오지 못했습니다 (${r.status}).`
    const j = await r.json()
    return j.error ? ERRORS[j.error] ?? `불러오지 못했습니다.\n(${j.error})` : j
  } catch {
    return '불러오지 못했습니다.\n인터넷 연결을 확인해 주세요.'
  }
}

// ── 안경 화면 ──
function screen(): { head: string; body: string; foot: string } {
  if (view === 'channel') {
    const p = pages[current]
    const more = current + 1 < pages.length ? '누르면 다음' : list().some(c => c.id !== openId && unread(c).length) ? '누르면 다음 채널' : '누르면 목록'
    return { head: p.label, body: p.text, foot: `${current + 1} / ${pages.length}  ·  ${more}  ·  두 번 누르면 목록` }
  }
  const cs = list()
  if (!feed || !cs.length) return { head: '디스코드', body: feed ? '글이 없습니다.' : problem, foot: '누르면 새로고침  ·  두 번 누르면 닫기' }
  const n = cs.reduce((a, c) => a + unread(c).length, 0)
  const from = Math.floor(cursor / LINES) * LINES
  const rows = cs.slice(from, from + LINES).map((c, i) => {
    const u = unread(c).length
    const tail = u ? `  새 글 ${u}` : `  ${when(c.msgs[c.msgs.length - 1].at)}`
    return `${from + i === cursor ? '>' : '  '} ${fit(title(c), 380)}${tail}`
  })
  return { head: `${key ? '디스코드' : '디스코드 (시험용 가짜 글)'} · ${n ? `새 글 ${n}개` : '새 글 없음'}`, body: rows.join('\n'), foot: '밀어서 고르고 누르면 열기  ·  두 번 누르면 닫기' }
}

const mk = (id: number, name: string, y: number, h: number, content: string, cap: 0 | 1) =>
  new TextContainerProperty({
    xPosition: 0, yPosition: y, width: 576, height: h, borderWidth: 0, borderColor: 5,
    paddingLength: 4, containerID: id, containerName: name, content, isEventCapture: cap,
  })
const shown = ['디스코드', problem, '']
await bridge.createStartUpPageContainer(new CreateStartUpPageContainer({
  containerTotalNum: 3,
  textObject: [mk(1, 'head', 0, 30, shown[0], 0), mk(2, 'body', 32, 224, shown[1], 1), mk(3, 'foot', 258, 30, shown[2], 0)],
}))
let rendering: Promise<unknown> = Promise.resolve()
function render() {
  rendering = rendering.then(async () => {
    const s = screen()
    const next = [fit(s.head, INNER_W), s.body, s.foot]
    for (let i = 0; i < 3; i++) {
      if (shown[i] === next[i]) continue
      await bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: i + 1, containerName: ['head', 'body', 'foot'][i], content: next[i] || ' ' }))
      shown[i] = next[i]
    }
  }).catch(console.error)
  mirror()
  return rendering
}

let telling = 0
// 쪽을 보여 준 만큼만 읽은 것으로 적는다.
function markSeen() {
  const last = pages[current]?.last
  if (!last || !newer(last, seen[openId])) return
  seen[openId] = last
  if (!key) return // 가짜 글은 적어 두지 않는다
  save(SEEN_NAME, JSON.stringify(seen))
  clearTimeout(telling)
  telling = window.setTimeout(() => { post('/seen').catch(() => {}) }, 1500) // 읽은 글이 뒤늦게 알림으로 뜨지 않게
}
function show(i: number) {
  if (i < 0 || i >= pages.length) return
  current = i
  markSeen()
  render()
}
function openChannel(c: Channel) {
  const fresh = unread(c)
  const msgs = fresh.length ? fresh : c.msgs.slice(-20)
  const parts = pack(msgs.map(m => ({ id: m.id, text: `[${clean(m.by) || '?'} ${when(m.at)}]${m.re ? ` ${clean(m.re)}에게 답장` : ''}\n${clean(m.text) || '(그림 글자)'}` })), INNER_W, LINES)
  pages = parts.map(p => ({ ...p, label: `${title(c)}${c.in ? ` (${clean(c.in)})` : ''} · ${fresh.length ? `새 글 ${fresh.length}개` : '지난 글'}` }))
  openId = c.id
  view = 'channel'
  show(fresh.length ? 0 : pages.length - 1) // 새 글은 처음부터, 지난 글은 가장 최근 쪽부터
}
function home() {
  view = 'home'
  cursor = Math.max(0, list().findIndex(c => c.id === openId))
  render()
}
function press() {
  if (view === 'home') { const c = list()[cursor]; return c ? openChannel(c) : void refresh() }
  if (current + 1 < pages.length) return show(current + 1)
  const next = list().find(c => c.id !== openId && unread(c).length)
  return next ? openChannel(next) : home()
}
function move(d: 1 | -1) {
  if (view === 'channel') return show(current + d)
  const n = list().length
  if (cursor + d < 0 || cursor + d >= n) return
  cursor += d
  render()
}

let loading = false
async function refresh(first = false) {
  if (loading) return
  loading = true
  const r = await fetchFeed()
  loading = false
  if (typeof r === 'string') {
    problem = r
    state(r.replace(/\n/g, ' '))
    if (!feed) render() // 이미 받은 글이 있으면 화면을 지우지 않는다
    return
  }
  const picked = list()[cursor]?.id
  feed = r
  state(key ? `${r.server} · 채널 ${r.channels.length}개` : '암호 문장이 없어 시험용 가짜 글을 보여 줍니다.')
  cursor = Math.max(0, list().findIndex(c => c.id === picked))
  const target = first ? list().find(c => unread(c).length) : null
  if (target && view === 'home') return openChannel(target) // 열면 바로 새 글부터
  if (view === 'home') render()
  mirror()
}

bridge.onEvenHubEvent(event => {
  const t = (e?: { eventType?: OsEventTypeList }) => (e ? e.eventType ?? OsEventTypeList.CLICK_EVENT : null)
  const s = t(event.sysEvent), x = t(event.textEvent)
  const is = (k: OsEventTypeList) => s === k || x === k
  if (is(OsEventTypeList.DOUBLE_CLICK_EVENT)) return void (view === 'channel' ? home() : bridge.shutDownPageContainer(1))
  if (s === OsEventTypeList.FOREGROUND_ENTER_EVENT) return void refresh()
  if (is(OsEventTypeList.SCROLL_TOP_EVENT)) return move(-1)
  if (is(OsEventTypeList.SCROLL_BOTTOM_EVENT)) return move(1)
  if (is(OsEventTypeList.CLICK_EVENT)) return press()
})

// ── 폰 화면 ──
document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
  <main style="margin:0 auto;padding:24px;max-width:640px;width:100%;box-sizing:border-box;">
    <header style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:14px;">
      <h1 style="font-size:17px;font-weight:600;margin:0;">디스코드 글 <span style="font-size:12px;font-weight:400;color:#9a9a8a;">v${manifest.version}</span></h1>
      <button id="reload" style="padding:6px 12px;border-radius:999px;border:1px solid #4a3a33;background:#2c2420;color:#ece6d6;font-size:13px;">새로고침</button>
    </header>
    <p id="state" style="font-size:13px;color:#e0a184;margin:0 0 10px;"></p>
    <pre id="mirror" style="background:#2c2420;border:1px solid #4a3a33;border-radius:12px;padding:18px;font:15px/1.65 -apple-system,system-ui,sans-serif;white-space:pre-wrap;word-break:keep-all;overflow-wrap:anywhere;margin:0;"></pre>
    <div style="margin-top:18px;border-top:1px solid #4a3a33;padding-top:14px;">
      <label for="keyin" style="display:block;font-size:13px;color:#e0a184;margin-bottom:8px;">암호 문장 <span id="keystate" style="color:#9a9a8a;"></span></label>
      <div style="display:flex;gap:8px;">
        <input id="keyin" type="password" placeholder="정해 둔 암호 문장" autocomplete="off" style="flex:1;min-width:0;padding:10px;border-radius:10px;border:1px solid #4a3a33;background:#2c2420;color:#ece6d6;font-size:16px;">
        <button id="keysave" style="padding:10px 14px;border-radius:10px;border:0;background:#e0a184;color:#1e1c18;font-size:14px;font-weight:600;">저장</button>
      </div>
    </div>
  </main>`
function state(t: string) { document.getElementById('state')!.textContent = t }
function mirror() {
  const m = document.getElementById('mirror')
  if (!m) return
  const s = screen()
  m.textContent = `${s.head}\n\n${s.body}`
}
const keyState = () => { document.getElementById('keystate')!.textContent = key ? '· 저장됨' : '· 없음' }
document.getElementById('reload')!.addEventListener('click', () => refresh())
document.getElementById('keysave')!.addEventListener('click', async () => {
  const el = document.getElementById('keyin') as HTMLInputElement
  const v = el.value.trim()
  if (!v) return
  key = v
  await save(KEY_NAME, v)
  el.value = ''
  feed = null
  view = 'home'
  cursor = 0
  keyState()
  refresh(true)
})
keyState()
await refresh(true)
setInterval(() => { if (view === 'home') refresh() }, 30000) // 목록을 보는 동안에만 새로 받는다
