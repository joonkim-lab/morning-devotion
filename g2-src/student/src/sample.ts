// 시험용 가짜 학생 자료. 실제 학생 자료는 저장소에 두지 않는다.
import type { Student } from './types'

const subj = (s: string, mid: number, fin: number, perf: number, ach: string) => ({ subject: s, mid, final: fin, perf, ach })

export const SAMPLE: { updated: string; students: Student[] } = {
  updated: '2026-12-19T08:00:00+09:00',
  students: [
    {
      id: 's1', name: '김하늘', grade: 2, cls: 3, no: 7,
      term: '2학기',
      scores: [
        subj('국어', 88, 92, 27, 'A'), subj('수학', 74, 81, 25, 'B'), subj('영어', 91, 95, 28, 'A'),
        subj('과학', 69, 77, 24, 'C'), subj('사회', 85, 83, 26, 'B'), subj('역사', 90, 88, 27, 'A'),
        subj('성경', 95, 97, 30, 'A'),
      ],
      attendance: {
        absent: { ill: 2, unexcused: 0, other: 1 },
        late: { ill: 0, unexcused: 1, other: 0 },
        early: { ill: 1, unexcused: 0, other: 0 },
        partial: { ill: 0, unexcused: 0, other: 0 },
        recent: [
          { date: '2026-12-15', kind: '지각', reason: '미인정' },
          { date: '2026-11-28', kind: '결석', reason: '질병(감기)' },
          { date: '2026-11-27', kind: '결석', reason: '질병(감기)' },
          { date: '2026-10-08', kind: '조퇴', reason: '질병(두통)' },
          { date: '2026-09-19', kind: '결석', reason: '기타(가족 행사)' },
        ],
      },
      note: '수학 보충 수업 참여 중',
    },
    {
      id: 's2', name: '이도윤', grade: 2, cls: 3, no: 12,
      term: '2학기',
      scores: [
        subj('국어', 62, 70, 22, 'C'), subj('수학', 55, 58, 20, 'D'), subj('영어', 71, 66, 23, 'C'),
        subj('과학', 80, 84, 26, 'B'), subj('사회', 64, 69, 22, 'C'),
      ],
      attendance: {
        absent: { ill: 1, unexcused: 3, other: 0 },
        late: { ill: 0, unexcused: 6, other: 0 },
        early: { ill: 0, unexcused: 0, other: 0 },
        partial: { ill: 0, unexcused: 2, other: 0 },
        recent: [
          { date: '2026-12-18', kind: '지각', reason: '미인정' },
          { date: '2026-12-11', kind: '결석', reason: '미인정' },
          { date: '2026-12-04', kind: '지각', reason: '미인정' },
        ],
      },
      note: '',
    },
    {
      id: 's3', name: '박서연', grade: 1, cls: 1, no: 4,
      term: '2학기',
      scores: [subj('국어', 97, 99, 30, 'A'), subj('수학', 94, 96, 29, 'A'), subj('영어', 98, 100, 30, 'A')],
      attendance: {
        absent: { ill: 0, unexcused: 0, other: 0 },
        late: { ill: 0, unexcused: 0, other: 0 },
        early: { ill: 0, unexcused: 0, other: 0 },
        partial: { ill: 0, unexcused: 0, other: 0 },
        recent: [],
      },
      note: '',
    },
  ],
}
