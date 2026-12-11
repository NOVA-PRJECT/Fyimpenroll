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
}

export interface RequestWithUser extends Request {
  user: AuthUser
}
