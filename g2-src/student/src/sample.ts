// 열쇠가 없을 때 보여 주는 시험용 가짜 자료. 실제 학생 자료는 저장소에 두지 않는다.
import type { Roster, Record } from './types'

export const SAMPLE_ROSTER: Roster = {
  updated: '2026-12-19T08:00:00+09:00',
  students: [
    { id: '9901', name_ko: '김하늘', last_en: 'Kim', first_en: 'Haneul', grade: 10 },
    { id: '9902', name_ko: '이도윤', last_en: 'Lee', first_en: 'Doyun', grade: 11 },
    { id: '9903', name_ko: '정하원', last_en: 'Jung', first_en: 'Hawon', grade: 9 },
  ],
}
const g = (termCode: string, title: string, grade: string, score: number | null, credit: number, source = 'apex', behind: number | null = null) =>
  ({ termCode, title, grade, score, credit, source, behind })
const ago = (n: number) => new Date(Date.now() + 9 * 3600000 - n * 86400000).toISOString().slice(0, 10)
export const SAMPLE_RECORDS: { [id: string]: Record } = {
  '9901': {
    updated: SAMPLE_ROSTER.updated,
    student: SAMPLE_ROSTER.students[0],
    grades: [
      g('2026F', 'English 10', '', 91, 0.5, 'apex', 0), g('2026F', 'Geometry', '', 78, 0.5, 'apex', 7),
      g('2026F', 'Biology', '', 84, 0.5, 'apex', 2), g('2026F', 'World History', '', 88, 0.5, 'apex', 12),
      g('2026F', 'Korean · 국어', 'IP', 72, 0, 'miri'), g('2026F', 'Math · 수학', 'IP', 58, 0, 'miri'), g('2026F', 'Science · 과학', 'IP', 64, 0, 'miri'), g('2026F', 'Bible', 'A', null, 0.25, 'elective'),
      g('2026S', 'English 9', 'A', 93, 0.5), g('2026S', 'Algebra I', 'B', 84, 0.5), g('2026S', 'Physical Science', 'B', 86, 0.5),
    ],
    attendance: [
      { date: '2026-12-15', code: 'u.t', note: '' }, { date: '2026-11-28', code: 'u.a', approved: true, note: '감기' },
      { date: '2026-11-27', code: 'e.a', note: '감기' }, { date: '2026-10-08', code: 'u.t', note: '' },
      { date: '2026-09-19', code: 'u.a', note: '' },
    ],
  },
  '9903': {
    updated: SAMPLE_ROSTER.updated,
    student: SAMPLE_ROSTER.students[2],
    grades: [g('2026F', 'English 9', '', 82, 0.5, 'apex', 3), g('2026F', 'Algebra I', '', 71, 0.5, 'apex', 9)],
    attendance: [
      { date: ago(1), code: 'u.t', note: '' }, { date: ago(4), code: 'u.t', note: '' },
      { date: ago(8), code: 'u.a', approved: true, note: '병원' }, { date: ago(30), code: 'u.a', note: '' },
    ],
  },
}
