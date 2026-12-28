import { measureTextWrap } from '@evenrealities/pretext'

export interface Msg { id: string; at: number; by: string; text: string; re?: string; me?: boolean }
export interface MsgPage { text: string; last: string } // last: 이 쪽까지 읽으면 다 읽은 글의 id ('' 이면 없음)

const lines = (t: string, w: number) => measureTextWrap(t, w).lineCount

// 글자 단위로 잘라 쪽에 들어가는 만큼 돌려준다. 되도록 띄어쓰기에서 끊는다.
function cut(text: string, width: number, max: number): number {
  let lo = 1, hi = text.length
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (lines(text.slice(0, mid), width) <= max) lo = mid
    else hi = mid - 1
  }
  if (lo === text.length) return lo
  const back = Math.max(text.lastIndexOf(' ', lo), text.lastIndexOf('\n', lo))
  return back > lo * 0.6 ? back : lo
}

// 글을 빈 줄 없이 이어 붙여 쪽을 채운다. 한 쪽에 다 들어가는 글은 쪽 사이에서 쪼개지 않는다.
export function pack(blocks: { id: string; text: string }[], width: number, max: number): MsgPage[] {
  const pages: MsgPage[] = []
  let buf = '', last = ''
  const flush = () => { if (buf) pages.push({ text: buf, last }); buf = ''; last = '' }
  for (const b of blocks) {
    const joined = buf ? `${buf}\n${b.text}` : b.text
    if (lines(joined, width) <= max) { buf = joined; last = b.id; continue }
    flush()
    let rest = b.text
    while (rest && lines(rest, width) > max) {
      const n = cut(rest, width, max)
      pages.push({ text: rest.slice(0, n).trimEnd(), last: '' })
      rest = rest.slice(n).trimStart()
    }
    buf = rest
    last = b.id
  }
  flush()
  return pages
}
