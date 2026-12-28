export const ROLES: Readonly<{ SUPER_ADMIN: 'superadmin'; CAMPUS_DIRECTOR: 'campus_director'; HOD: 'hod';
  TEACHING_STAFF: 'teaching_staff'; TEACHER: 'teacher'; STUDENT: 'student' }>
export const ROLE_VALUES: readonly ['superadmin', 'campus_director', 'hod', 'teaching_staff', 'teacher', 'student']
export type Role = typeof ROLE_VALUES[number]
export const SEMESTER_PARITIES: readonly ['odd', 'even']
export type SemesterParity = typeof SEMESTER_PARITIES[number]
export const ODD_SEMESTERS: readonly [1, 3, 5, 7, 9]
export const EVEN_SEMESTERS: readonly [2, 4, 6, 8, 10]
export function semestersForParity(parity?: SemesterParity | null): readonly number[]
export function parseSemesterParity(value: unknown): SemesterParity | null
export const ENROLLMENT_SLOT_COUNT: 8
export const RPC_BATCH_SIZE: 200
export const DEFAULT_COURSE_SEAT_LIMIT: 60
export const MIN_COURSE_ENROLLMENT: 10
export type DataDomain = 'catalogue' | 'people' | 'settings' | 'enrollment' | 'assignments' | 'timetable' | 'attendance' | 'signin' | 'jobs' | 'logs'
export const DATA_DOMAINS: readonly DataDomain[]
export function dataReadDomains(path: string): DataDomain[]
export function dataChangeDomains(path: string): DataDomain[]
export function databaseChangeDomains(name: string): DataDomain[]
export function canonicalDataUrl(path: string): string
export function projectReadData<T>(path: string, value: T, now?: number): T
export interface TeachingDelivery { delivery_id: string; id: string; campus_id: string; academic_year: number; semester: number }
export interface CampusAttendanceStatus {
  date: string
  current_time_ist: string
  active_session: 'morning' | 'evening' | 'closed'
  can_sign_in: boolean
  static_unavailable_reason?: string | null
  unavailable_reason: string | null
  campus: {
    id: string | null; name: string | null; radius_meters: number
    morning_cutoff: string; midday_split: string; evening_cutoff: string; day_end: string
  }
  morning: CampusAttendanceSession
  evening: CampusAttendanceSession
}
export interface CampusAttendanceSession {
  state: 'completed' | 'pending' | 'absent'
  status: 'on_time' | 'late' | 'early_leave' | null
  signed_in_at: string | null
}
export function campusSessionLabel(session?: CampusAttendanceSession): string
export function formatCampusTime(time: string): string
export const HOD_COURSE_CATEGORIES: readonly ['DSS', 'DSC', 'DSE', 'VAC', 'SEC', 'MDC', 'MOOC', 'AEC', 'INT', 'FWD', 'RPH', 'CIP'];

export * from './validation'
