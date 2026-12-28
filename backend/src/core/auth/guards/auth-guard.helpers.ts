import { ForbiddenException } from '@nestjs/common'
import type { SupabaseService } from '../../database/supabase.service'
import type { AuthUser, Role } from '../types'
import { CURRENT_POLICY_VERSION } from '../../../modules/consent/consent.constants'
import { currentConsentStatus } from '../consent-status'
import { resolveProfilePhotoState, type ProfilePhotoState } from '../../../modules/student/profile-photo-eligibility'
import { resolveRegisterNumberState, type RegisterNumberState } from '../../../modules/student/register-number.util'
import {
  disabledPastRegistrationState,
  isPastRegistrationsEnabled,
  resolvePastRegistrationState,
} from '../../../modules/past-registrations/past-registration-state'
import { hasClearedPastRegistrations, patchAppMetadata } from '../onboarding-cache'

export const VALID_ROLES = new Set<Role>([
  'superadmin',
  'campus_director',
  'hod',
  'teaching_staff',
  'teacher',
  'student',
])

export const SKIP_CAMPUS_SETTINGS_PATHS = new Set([
  '/api/auth/logout',
  '/api/auth/refresh',
  '/api/auth/change-password',
  '/api/auth/sync-password-status',
  '/api/auth/complete-password-reset',
  '/auth/complete-password-reset',
  '/api/student/change-password',
  '/api/consent/status',
  '/api/consent/accept',
  '/api/admin/logs',
])

const ALLOWED_RESTRICTED_PATHS = new Set([
  '/api/auth/profile',
  '/api/auth/me',
  '/api/auth/session',
  '/api/auth/change-password',
  '/api/auth/sync-password-status',
  '/api/auth/complete-password-reset',
  '/auth/complete-password-reset',
  '/api/auth/logout',
  '/api/auth/refresh',
  '/api/student/change-password',
  '/api/consent/status',
  '/api/consent/accept',
])

const ALLOWED_PHOTO_ONBOARDING_PATHS = new Set(['/api/student/profile-photo'])
const ALLOWED_REGISTER_NUMBER_PATHS = new Set(['/api/student/register-number'])
const ALLOWED_PAST_REGISTRATION_PATHS = new Set([
  '/api/past-registrations/status',
  '/api/past-registrations/blueprint',
  '/api/past-registrations/submit',
])

export interface ResolvedAccount {
  role: Role
  departmentId?: string
  campusId?: string
  mustChangePassword?: boolean
  currentSemester?: number
  fullName?: string
  profilePhoto: ProfilePhotoState
  registerNumber: RegisterNumberState
}

export function normalizeRequestPath(request: any): string {
  const rawUrl = (request.originalUrl || request.path || request.url || '') as string
  const cleanPath = rawUrl.split(/[?#]/)[0]
  return cleanPath ? cleanPath.replace(/\/+$/, '') : '/'
}

export function extractBearerOrCookieToken(request: any): string | null {
  const authHeader = request.headers['authorization']
  if (authHeader && typeof authHeader === 'string') {
    const [type, token] = authHeader.split(' ')
    if (type?.toLowerCase() === 'bearer' && token) return token
  }
  if (request.cookies?.auth_token) return request.cookies.auth_token
  return null
}

export function buildStudentOnboardingState(
  studentRow: Record<string, any>,
  deptCode: string | null | undefined,
  deptName: string | null | undefined,
  photoExemptCached = false,
): { profilePhoto: ProfilePhotoState; registerNumber: RegisterNumberState } {
  const profilePhoto = photoExemptCached
    ? { eligible: false, required: false, completed: true }
    : resolveProfilePhotoState({
        role: 'student',
        departmentCode: deptCode,
        departmentName: deptName,
        currentSemester: studentRow.current_semester,
        profilePhotoPath: studentRow.profile_photo_path,
      })

  const registerNumber = resolveRegisterNumberState({
    role: 'student',
    currentSemester: studentRow.current_semester,
    registerNumber: studentRow.register_number,
    departmentCode: deptCode,
    academicYearJoined: studentRow.academic_year_joined,
  })

  return { profilePhoto, registerNumber }
}

/**
 * Enforces the 5-gate onboarding priority without altering exception shapes or order:
 * 1. must_change_password -> 2. consent -> 3. profile_photo -> 4. register_number -> 5. past_registration
 */
export async function evaluateOnboardingGates(
  authUser: AuthUser,
  authProviderUser: any,
  normalizedPath: string,
  supabaseService: SupabaseService,
): Promise<void> {
  const isAllowedRestrictedPath = ALLOWED_RESTRICTED_PATHS.has(normalizedPath)
  const isAllowedPhotoOnboardingPath = ALLOWED_PHOTO_ONBOARDING_PATHS.has(normalizedPath)
  const isAllowedRegisterNumberPath = ALLOWED_REGISTER_NUMBER_PATHS.has(normalizedPath)
  const isAllowedPastRegistrationPath = ALLOWED_PAST_REGISTRATION_PATHS.has(normalizedPath)

  if (authUser.must_change_password && !isAllowedRestrictedPath) {
    throw new ForbiddenException({
      statusCode: 403,
      error: 'Forbidden',
      message: 'Password change is required before accessing other portal features.',
      must_change_password: true,
    })
  }

  // F12: Versioned consent enforcement on normal protected operations
  if (!isAllowedRestrictedPath || normalizedPath === '/api/auth/session') {
    const cachedConsentVersion = authProviderUser.app_metadata?.accepted_policy_version as string | undefined
    authUser.consent = await currentConsentStatus(supabaseService, authProviderUser.id, cachedConsentVersion)
    if (authUser.consent.accepted && cachedConsentVersion !== CURRENT_POLICY_VERSION) {
      patchAppMetadata(supabaseService, authProviderUser, {
        accepted_policy_version: CURRENT_POLICY_VERSION,
      })
    }

    if (!authUser.consent.accepted && !isAllowedRestrictedPath) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        message: 'Acceptance of current policy terms is required before accessing portal operations.',
        consent_required: true,
        current_policy_version: CURRENT_POLICY_VERSION,
      })
    }
  }

  if (
    authUser.role === 'student' &&
    authUser.profile_photo?.required &&
    !isAllowedRestrictedPath &&
    !isAllowedPhotoOnboardingPath
  ) {
    throw new ForbiddenException({
      statusCode: 403,
      error: 'Forbidden',
      message: 'Profile photo setup is required before accessing portal features.',
      profile_photo_required: true,
    })
  }

  if (
    authUser.role === 'student' &&
    authUser.register_number?.required &&
    !isAllowedRestrictedPath &&
    !isAllowedPhotoOnboardingPath &&
    !isAllowedRegisterNumberPath
  ) {
    throw new ForbiddenException({
      statusCode: 403,
      error: 'Forbidden',
      message: authUser.register_number.format_hint,
      register_number_required: true,
      format_hint: authUser.register_number.format_hint,
    })
  }

  if (authUser.role === 'student' && isPastRegistrationsEnabled()) {
    const priorGatesClear =
      !authUser.must_change_password &&
      (authUser.consent?.accepted ?? true) &&
      !authUser.profile_photo?.required &&
      !authUser.register_number?.required

    if (priorGatesClear && (!isAllowedRestrictedPath || normalizedPath === '/api/auth/session')) {
      if (hasClearedPastRegistrations(authProviderUser.app_metadata, authUser.department_id, authUser.current_semester)) {
        authUser.past_registration = {
          enabled: true,
          required: false,
          missing_semesters: [],
          completed_semesters: [],
        }
      } else {
        authUser.past_registration = await resolvePastRegistrationState(supabaseService.admin, {
          role: 'student',
          userId: authProviderUser.id,
          departmentId: authUser.department_id,
          currentSemester: authUser.current_semester,
          enabled: true,
        })
        if (!authUser.past_registration.required && authUser.department_id && authUser.current_semester) {
          patchAppMetadata(supabaseService, authProviderUser, {
            past_reg_done_sem: authUser.current_semester,
            past_reg_done_dept: authUser.department_id,
          })
        }
      }

      if (
        authUser.past_registration.required &&
        !isAllowedRestrictedPath &&
        !isAllowedPhotoOnboardingPath &&
        !isAllowedRegisterNumberPath &&
        !isAllowedPastRegistrationPath
      ) {
        throw new ForbiddenException({
          statusCode: 403,
          error: 'Forbidden',
          message: 'Please record your previous semester registrations before continuing.',
          past_registration_required: true,
          missing_semesters: authUser.past_registration.missing_semesters,
        })
      }
    } else {
      authUser.past_registration = disabledPastRegistrationState()
    }
  } else {
    authUser.past_registration = disabledPastRegistrationState()
  }
}
