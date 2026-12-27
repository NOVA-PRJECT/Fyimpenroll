import { z } from 'zod'
export const Uuid: z.ZodString
export const Revision: z.ZodNumber
export const CalendarDate: z.ZodType<string>
export const Password: z.ZodString
export const TemporaryPassword: z.ZodString
export const UniqueIds: z.ZodType<string[]>
export const ChangePasswordSchema: z.ZodType<{ current_password: string; new_password: string; confirm_password?: string }>
export const RecoveryTokenHash: z.ZodType<string>
export const RecoveryRequestSchema: z.ZodType<{ email: string }>
export const RecoveryConfirmSchema: z.ZodType<{ token_hash: string; type: 'recovery' }>
export const RecoveryUpdatePasswordSchema: z.ZodType<{ newPassword: string }>
export const RecoveryPasswordSchema: z.ZodType<{ newPassword: string; token_hash: string }>
export const SubmitAttendanceSchema: z.ZodType<{
  timetable_slot_id: string; attendance_date?: string; absent_student_ids: string[]; present_student_ids?: string[];
  expected_revision: number; last_marked_at?: string; client_timestamp?: string; synced_late?: boolean;
}>
export const CopyPracticalSchema: z.ZodType<{
  source_slot_id: string; target_slot_id: string; attendance_date: string;
  expected_target_revision?: number; expected_revision?: number; overwrite: boolean;
}>
export const AttendanceExportSchema: z.ZodType<{ semesterId: number; departmentId?: string }>
export function currentIstYear(): number
export function parseAcademicYearInput(value: unknown): unknown
export const AcademicYear: z.ZodType<number>
export const JoiningAcademicYear: z.ZodType<number>
export const CreditRangeSchema: z.ZodType<{ min_credits: number; max_credits: number }>
export const CohortRequestSchema: z.ZodType<{ academicYear: number; semester: number }>
export const SemesterParitySchema: z.ZodType<'odd' | 'even'>
export const SettingsUpdateSchema: z.ZodType<{ deadline?: string | null; academic_year?: number; semester_parity?: 'odd' | 'even'; min_credits?: number; max_credits?: number }>
export const RegistrationSubmitSchema: z.ZodType<{ semester: number; pathway_id: string; courses?: string[]; preferences?: Record<string, { course_id: string; rank: number }[]> }>
export const SlotUpdateSchema: z.ZodType<{ slot_key: string; course_id: string }>
export const REGISTER_NUMBER_REGEX: RegExp
export function normalizeRegisterNumber(value: unknown): string
export function expectedRegisterYear(academicYearJoined?: number | string | null): string | null
export function matchesDepartmentLetters(twoLetters: string, departmentCode?: string | null): boolean
export function expectedRegisterPrefix(departmentCode?: string | null, academicYearJoined?: number | string | null): string | null
export function registerNumberErrorMessage(departmentCode?: string | null, academicYearJoined?: number | string | null): string
export function isValidRegisterNumber(value: unknown, departmentCode?: string | null, academicYearJoined?: number | string | null): boolean
export function isRegisterNumberRequired(role: unknown, currentSemester: unknown, registerNumber: unknown, departmentCode?: string | null, academicYearJoined?: number | string | null): boolean
export function compareByRegisterNumber(a: { register_number?: string | null; full_name?: string | null; id?: string | null }, b: { register_number?: string | null; full_name?: string | null; id?: string | null }): number
export const RegisterNumberSchema: z.ZodType<string>
export const UpdateRegisterNumberSchema: z.ZodType<{ register_number: string }>
export const TeacherProvisioningSchema: z.ZodType<{ full_name: string; email: string; password: string }>
export const StudentProvisioningSchema: z.ZodType<{ full_name: string; register_number: string; email: string; password: string; current_semester: number; academic_year_joined: number }>
export const FacultyProvisioningSchema: z.ZodType<{ full_name: string; email: string; password: string; role: 'hod' | 'campus_director' | 'teaching_staff' | 'teacher'; campus_id: string; department_id?: string | null }>
export type TeacherProvisioningInput = z.infer<typeof TeacherProvisioningSchema>
export type StudentProvisioningInput = z.infer<typeof StudentProvisioningSchema>
export type FacultyProvisioningInput = z.infer<typeof FacultyProvisioningSchema>
export const BlueprintUpdateSchema: z.ZodType<{ semester: number; min_credits: number; max_credits: number; pathways: {
  id?: string; name: string; slots: { rule: string; target?: string | null; name?: string; slot?: number }[]
}[] }>
export type BlueprintUpdateInput = z.infer<typeof BlueprintUpdateSchema>
