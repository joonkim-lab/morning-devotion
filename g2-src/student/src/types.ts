export interface Score { subject: string; mid: number; final: number; perf: number; ach: string }
export interface Count { ill: number; unexcused: number; other: number }
export interface Attendance {
  absent: Count; late: Count; early: Count; partial: Count
  recent: { date: string; kind: string; reason: string }[]
}
export interface Student {
  id: string; name: string; grade: number; cls: number; no: number
  term: string; scores: Score[]; attendance: Attendance; note?: string
}
