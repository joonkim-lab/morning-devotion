// 개인묵상(morning-devotion)이 매일 만드는 exegete/{날짜}.json 을 읽어
// 안경에 보여 줄 '마당'(제목 + 본문 글) 목록으로 바꾼다.

const SOURCES = [
  'https://joonkim-lab.github.io/morning-devotion/exegete/',
  'https://raw.githubusercontent.com/joonkim-lab/morning-devotion/main/exegete/',
]

export interface Section {
  label: string // 화면 위에 작게 뜨는 마당 이름
  text: string // 본문 (문단은 빈 줄로 나눔)
}

export interface Devotion {
  date: string
  title: string
  sections: Section[]
}

/** 한국 시간 기준 날짜 문자열 (offsetDays: 0=오늘, -1=어제) */
export function kstDate(offsetDays = 0): string {
  const now = new Date(Date.now() + 9 * 3600_000 + offsetDays * 86400_000)
  return now.toISOString().slice(0, 10)
}

export async function fetchDay(date: string): Promise<any | null> {
  for (const base of SOURCES) {
    try {
      const r = await fetch(`${base}${date}.json?v=${Date.now()}`, { cache: 'no-store' })
      if (r.ok) return await r.json()
    } catch {
      /* 다음 주소로 */
    }
  }
  return null
}

/**
 * 안경 글꼴에 없는 글자를 정리한다.
 * - 히브리어 낱말은 뒤 괄호의 한글 음역만 남긴다: 「חָמַם(하맘)」 → 「하맘」
 * - 남은 히브리어 글자는 지운다
 * - « » 는 “ ” 로 바꾼다
 */
export function clean(s: string): string {
  return (s ?? '')
    .replace(/[֐-׿יִ-ﭏ]+\s*\(([^)]*)\)/g, '$1')
    .replace(/[֐-׿יִ-ﭏ]+/g, '')
    .replace(/«/g, '“')
    .replace(/»/g, '”')
    .replace(/[ \t]+\n/g, '\n')
    .trim()
}

export function buildDevotion(d: any): Devotion {
  const m = d.meditation ?? {}
  const word = d.candidates?.[0] ?? d.usage_pool?.[0] ?? {}
  const sections: Section[] = []

  // 1. 읽기 — 본문 여러 절을 그대로
  const verses: any[] = d.passage?.verses ?? []
  if (verses.length) {
    const ref = d.passage?.ref_ko ?? d.scripture_ko ?? ''
    const body = verses.map(v => `${v.num} ${clean(v.text)}`).join('\n\n')
    sections.push({ label: `읽기 · ${ref}`, text: body })
  }

  // 2. 오늘의 단어
  const wordHead = [
    word.translit && `${word.translit}${word.latin ? ` (${word.latin})` : ''}`,
    (m.gloss_ko || word.gloss_ko) && `뜻: ${m.gloss_ko || word.gloss_ko}`,
    word.total && `성경 전체 ${word.total}번`,
  ]
    .filter(Boolean)
    .join('\n')
  const wordIntro = clean(m.word_intro || d.insight || '')
  if (wordHead || wordIntro) {
    sections.push({ label: '오늘의 단어', text: [wordHead, wordIntro].filter(Boolean).join('\n\n') })
  }

  // 3. 서론 · 본론 · 결론
  if (m.intro) sections.push({ label: '서론', text: clean(m.intro) })
  ;(m.body ?? []).forEach((b: any, i: number) => {
    const head = b.heading ? `${clean(b.heading)}\n\n` : ''
    sections.push({ label: `본론 ${i + 1}`, text: head + clean(b.text) })
  })
  if (m.conclusion) sections.push({ label: '결론', text: clean(m.conclusion) })

  // 4. 질문 · 기도
  if (m.question) sections.push({ label: '오늘의 질문', text: clean(m.question) })
  if (m.prayer) sections.push({ label: '기도', text: clean(m.prayer) })

  return {
    date: d.date,
    title: clean(m.title || d.key_verse?.text || '오늘의 묵상'),
    sections,
  }
}
