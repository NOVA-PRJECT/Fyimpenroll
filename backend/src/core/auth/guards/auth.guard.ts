import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  InternalServerErrorException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common'
import { SupabaseService } from '../../database/supabase.service'
import { AuthUser, Role } from '../types'
import { CURRENT_POLICY_VERSION } from '../../../modules/consent/consent.constants'
import { assertAuthProviderAvailable, authProviderCall } from '../provider-error'
import { currentConsentStatus } from '../consent-status'
import { resolveProfilePhotoState, type ProfilePhotoState } from '../../../modules/student/profile-photo-eligibility'
import { resolveRegisterNumberState, type RegisterNumberState } from '../../../modules/student/register-number.util'
import { disabledPastRegistrationState, isPastRegistrationsEnabled, resolvePastRegistrationState } from '../../../modules/past-registrations/past-registration-state'
import { assertAllowedMutatingOrigin } from '../../security/origin'

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly supabaseService: SupabaseService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const authStarted = performance.now()
    const request = context.switchToHttp().getRequest()
    if (request.cookies?.session_ended) throw new UnauthorizedException('Session has been signed out')
    const token = this.extractToken(request)

    if (!token) {
      throw new UnauthorizedException({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Authentication token missing',
        code: 'AUTH_SESSION_REJECTED',
      })
    }

    this.validateMutatingOrigin(request)

    const { data: authData, error: authError } = await authProviderCall(this.supabaseService.admin.auth.getUser(token))
    assertAuthProviderAvailable(authError)
    if (authError || !authData?.user) {
      // This marker is emitted only before a protected handler can run. The web
      // client can renew cookies and safely retry even a generation POST once.
      throw new UnauthorizedException({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Invalid or expired authentication session',
        code: 'AUTH_SESSION_REJECTED',
      })
    }

    const user = authData.user
    let mustChangePassword = user.app_metadata?.must_change_password as boolean | undefined
    let currentSemester: number | undefined
    let fullName: string | undefined
    let role: Role | undefined
    let departmentId: string | undefined
    let campusId: string | undefined
    let profilePhoto: ProfilePhotoState = { eligible: false, required: false, completed: true }
    let registerNumber: RegisterNumberState = resolveRegisterNumberState({ role: null })

    const VALID_ROLES = new Set<Role>(['superadmin', 'campus_director', 'hod', 'teaching_staff', 'teacher', 'student'])
    const cachedRole = user.app_metadata?.role as Role | undefined

    if (cachedRole && VALID_ROLES.has(cachedRole)) {
      // Fast path: role already in app_metadata, query only the matching table
      if (cachedRole === 'student') {
        const { data, error } = await this.supabaseService.admin
          .from('students')
          .select('id, department_id, campus_id, must_change_password, current_semester, full_name, register_number, academic_year_joined, profile_photo_path, departments(code, name)')
          .eq('id', user.id)
          .maybeSingle()
        if (error) throw new InternalServerErrorException('Could not verify the account permissions')
        if (!data) throw new UnauthorizedException('User account not found in portal')
        role = 'student'
        departmentId = data.department_id ?? undefined
        campusId = data.campus_id ?? undefined
        mustChangePassword = data.must_change_password
        currentSemester = data.current_semester
        fullName = data.full_name
        const dept = (data as any).departments
        const deptCode = Array.isArray(dept) ? dept[0]?.code : dept?.code
        const deptName = Array.isArray(dept) ? dept[0]?.name : dept?.name
        profilePhoto = resolveProfilePhotoState({
          role: 'student',
          departmentCode: deptCode,
          departmentName: deptName,
          currentSemester: data.current_semester,
          profilePhotoPath: (data as any).profile_photo_path,
        })
        registerNumber = resolveRegisterNumberState({
          role: 'student',
          currentSemester: data.current_semester,
          registerNumber: (data as any).register_number,
          departmentCode: deptCode,
          academicYearJoined: (data as any).academic_year_joined,
        })
      } else if (cachedRole === 'superadmin') {
        const { data, error } = await this.supabaseService.admin
          .from('admins')
          .select('id')
          .eq('id', user.id)
          .maybeSingle()
        if (error) throw new InternalServerErrorException('Could not verify the account permissions')
        if (!data) throw new UnauthorizedException('User account not found in portal')
        role = 'superadmin'
      } else {
        // campus_director | hod | teaching_staff | teacher
        const { data, error } = await this.supabaseService.admin
          .from('faculty')
          .select('id, role, department_id, campus_id, full_name')
          .eq('id', user.id)
          .maybeSingle()
        if (error) throw new InternalServerErrorException('Could not verify the account permissions')
        if (!data) throw new UnauthorizedException('User account not found in portal')
        role = data.role as Role
        departmentId = data.department_id ?? undefined
        campusId = data.campus_id ?? undefined
        fullName = data.full_name
      }
    } else {
      // Slow path: role absent from app_metadata, check all three tables
      const [studentRes, facultyRes, adminRes] = await Promise.all([
        this.supabaseService.admin
          .from('students')
          .select('id, department_id, campus_id, must_change_password, current_semester, full_name, register_number, academic_year_joined, profile_photo_path, departments(code, name)')
          .eq('id', user.id)
          .maybeSingle(),
        this.supabaseService.admin
          .from('faculty')
          .select('id, role, department_id, campus_id, full_name')
          .eq('id', user.id)
          .maybeSingle(),
        this.supabaseService.admin
          .from('admins')
          .select('id')
          .eq('id', user.id)
          .maybeSingle(),
      ])

      if (studentRes.error || facultyRes.error || adminRes.error) {
        throw new InternalServerErrorException('Could not verify the account permissions')
      }

      const accountCount = Number(!!studentRes.data) + Number(!!facultyRes.data) + Number(!!adminRes.data)
      if (accountCount !== 1) {
        throw new UnauthorizedException('User account is missing or has conflicting portal roles')
      }

      if (studentRes.data) {
        role = 'student'
        departmentId = studentRes.data.department_id ?? undefined
        campusId = studentRes.data.campus_id ?? undefined
        mustChangePassword = studentRes.data.must_change_password
        currentSemester = studentRes.data.current_semester
        fullName = studentRes.data.full_name
        const dept = (studentRes.data as any).departments
        const deptCode = Array.isArray(dept) ? dept[0]?.code : dept?.code
        const deptName = Array.isArray(dept) ? dept[0]?.name : dept?.name
        profilePhoto = resolveProfilePhotoState({
          role: 'student',
          departmentCode: deptCode,
          departmentName: deptName,
          currentSemester: studentRes.data.current_semester,
          profilePhotoPath: (studentRes.data as any).profile_photo_path,
        })
        registerNumber = resolveRegisterNumberState({
          role: 'student',
          currentSemester: studentRes.data.current_semester,
          registerNumber: (studentRes.data as any).register_number,
          departmentCode: deptCode,
          academicYearJoined: (studentRes.data as any).academic_year_joined,
        })
      } else if (facultyRes.data) {
        role = facultyRes.data.role as Role
        departmentId = facultyRes.data.department_id ?? undefined
        campusId = facultyRes.data.campus_id ?? undefined
        fullName = facultyRes.data.full_name
      } else if (adminRes.data) {
        role = 'superadmin'
      }

      // Backfill app_metadata so the next request takes the fast path (fire-and-forget)
      if (role) {
        this.supabaseService.admin.auth.admin
          .updateUserById(user.id, { app_metadata: { ...(user.app_metadata || {}), role } })
          .catch(() => { /* non-critical, do not block the request */ })
      }
    }

    if (!role) {
      throw new UnauthorizedException('User account not registered in portal')
    }

    // Mandatory initial password change applies ONLY to students and teachers.
    // Other roles (superadmin, campus_director, hod, teaching_staff) are never forced.
    if (role !== 'student' && role !== 'teacher') {
      mustChangePassword = false
    }

    let termVersion: number | undefined
    let verifiedCampusSettings: Record<string, any> | undefined
    if (campusId) {
      const { data: term, error: termError } = await this.supabaseService.admin.from('campus_settings')
        .select('campus_id, term_version, academic_year, deadline, min_credits, max_credits, last_promoted_at, term_started_at').eq('campus_id', campusId).maybeSingle()
      if (termError) throw new InternalServerErrorException('Could not verify the current campus term')
      termVersion = term?.term_version
      verifiedCampusSettings = term
    }
    const authUser: AuthUser = {
      userId: user.id,
      email: user.email ?? '',
      role,
      department_id: departmentId ?? null,
      campus_id: campusId ?? null,
      must_change_password: mustChangePassword ?? false,
      current_semester: currentSemester,
      term_version: termVersion,
      verifiedCampusSettings,
      full_name: fullName,
      token,
      profile_photo: role === 'student' ? profilePhoto : { eligible: false, required: false, completed: true },
      register_number: role === 'student' ? registerNumber : resolveRegisterNumberState({ role }),
    }

    const rawUrl = (request.originalUrl || request.path || request.url || '') as string
    const cleanPath = rawUrl.split(/[?#]/)[0]
    const normalizedPath = cleanPath ? cleanPath.replace(/\/+$/, '') : '/'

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

    const isAllowedRestrictedPath = ALLOWED_RESTRICTED_PATHS.has(normalizedPath)
    const ALLOWED_PHOTO_ONBOARDING_PATHS = new Set(['/api/student/profile-photo'])
    const isAllowedPhotoOnboardingPath = ALLOWED_PHOTO_ONBOARDING_PATHS.has(normalizedPath)
    const ALLOWED_REGISTER_NUMBER_PATHS = new Set(['/api/student/register-number'])
    const isAllowedRegisterNumberPath = ALLOWED_REGISTER_NUMBER_PATHS.has(normalizedPath)
    const ALLOWED_PAST_REGISTRATION_PATHS = new Set([
      '/api/past-registrations/status',
      '/api/past-registrations/blueprint',
      '/api/past-registrations/submit',
    ])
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
      const cachedConsentVersion = user.app_metadata?.accepted_policy_version as string | undefined
      authUser.consent = await currentConsentStatus(this.supabaseService, user.id, cachedConsentVersion)
      if (authUser.consent.accepted && cachedConsentVersion !== CURRENT_POLICY_VERSION) {
        this.supabaseService.admin.auth.admin
          .updateUserById(user.id, {
            app_metadata: {
              ...(user.app_metadata || {}),
              accepted_policy_version: CURRENT_POLICY_VERSION,
            },
          })
          .catch(() => {})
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
      const priorGatesClear = !authUser.must_change_password &&
        (authUser.consent?.accepted ?? true) &&
        !authUser.profile_photo?.required &&
        !authUser.register_number?.required
      if (priorGatesClear && (!isAllowedRestrictedPath || normalizedPath === '/api/auth/session')) {
        authUser.past_registration = await resolvePastRegistrationState(this.supabaseService.admin, {
          role: 'student',
          userId: user.id,
          departmentId: authUser.department_id,
          currentSemester: authUser.current_semester,
          enabled: true,
        })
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

    request._authGuardMs = performance.now() - authStarted
    request.user = authUser
    return true
  }

  private extractToken(request: any): string | null {
    const authHeader = request.headers['authorization']
    if (authHeader && typeof authHeader === 'string') {
      const [type, token] = authHeader.split(' ')
      if (type?.toLowerCase() === 'bearer' && token) {
        return token
      }
    }

    if (request.cookies?.auth_token) {
      return request.cookies.auth_token
    }

    return null
  }

  private validateMutatingOrigin(request: any): void {
    const authHeader = request.headers['authorization']
    if (authHeader && typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
      return
    }
    assertAllowedMutatingOrigin(request)
  }
}
