import type { Role } from '@fyimp/contracts'
export type { Role } from '@fyimp/contracts'

export interface AuthUser {
  userId: string
  email: string
  role: Role
  department_id?: string | null
  campus_id?: string | null
  must_change_password?: boolean
  current_semester?: number
  term_version?: number
  /** Verified by the guard for this request only; never accepted from browser claims. */
  verifiedCampusSettings?: Record<string, any>
  full_name?: string
  token?: string
  consent?: { accepted: boolean; currentVersion: string }
  profile_photo?: { eligible: boolean; required: boolean; completed: boolean }
  register_number?: {
    value: string | null
    valid: boolean
    required: boolean
    department_code: string | null
    academic_year_joined: number | null
    expected_prefix: string | null
    format_hint: string
  }
  past_registration?: {
    enabled: boolean
    required: boolean
    missing_semesters: number[]
    completed_semesters: number[]
  }
}

export interface RequestWithUser extends Request {
  user: AuthUser
}
