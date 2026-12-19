// qum-sis(Firestore schools/qum) 문서 모양 중 안경에 쓰는 것만
export interface Student { id: string; name_ko?: string; last_en?: string; first_en?: string; grade?: string | number; status?: string }
export interface Grade {
  termCode?: string; title?: string; grade?: string; score?: number | null; credit?: number | null
  weighted?: string | null; source?: string; behind?: number | null; geniusAsOf?: string | null; gLevel?: number | null
}
export interface Att { date: string; termCode?: string; code: string; approved?: boolean; note?: string }
export interface Record { updated: string; student: Student; grades: Grade[]; attendance: Att[] }
export interface Roster { updated: string; students: Student[] }
