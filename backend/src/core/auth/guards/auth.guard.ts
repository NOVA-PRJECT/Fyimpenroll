import {
  CanActivate,
  ExecutionContext,
  InternalServerErrorException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common'
import { SupabaseService } from '../../database/supabase.service'
import { AuthUser, Role } from '../types'
import { assertAuthProviderAvailable, authProviderCall } from '../provider-error'
import { resolveRegisterNumberState } from '../../../modules/student/register-number.util'
import { isPhotoExemptCached, patchAppMetadata } from '../onboarding-cache'
import { assertAllowedMutatingOrigin } from '../../security/origin'
import {
  SKIP_CAMPUS_SETTINGS_PATHS,
  VALID_ROLES,
  buildStudentOnboardingState,
  evaluateOnboardingGates,
  extractBearerOrCookieToken,
  normalizeRequestPath,
  type ResolvedAccount,
} from './auth-guard.helpers'

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly supabaseService: SupabaseService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const authStarted = performance.now()
    const request = context.switchToHttp().getRequest()
    if (request.cookies?.session_ended) throw new UnauthorizedException('Session has been signed out')

    const token = extractBearerOrCookieToken(request)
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
      // Emitted only before a protected handler can run so the web client can renew cookies and retry safely.
      throw new UnauthorizedException({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Invalid or expired authentication session',
        code: 'AUTH_SESSION_REJECTED',
      })
    }

    const user = authData.user
    const cachedRole = user.app_metadata?.role as Role | undefined
    const account = cachedRole && VALID_ROLES.has(cachedRole)
      ? await this.resolveCachedAccount(user, cachedRole)
      : await this.resolveUncachedAccount(user)

    // Mandatory initial password change applies ONLY to students and teachers.
    const mustChangePassword =
      account.role === 'student' || account.role === 'teacher'
        ? account.mustChangePassword ?? false
        : false

    const normalizedPath = normalizeRequestPath(request)
    let termVersion: number | undefined
    let verifiedCampusSettings: Record<string, any> | undefined
    if (account.campusId && !SKIP_CAMPUS_SETTINGS_PATHS.has(normalizedPath)) {
      const { data: term, error: termError } = await this.supabaseService.admin.from('campus_settings')
        .select('campus_id, term_version, academic_year, deadline, min_credits, max_credits, last_promoted_at, term_started_at, semester_parity')
        .eq('campus_id', account.campusId)
        .maybeSingle()
      if (termError) throw new InternalServerErrorException('Could not verify the current campus term')
      termVersion = term?.term_version
      verifiedCampusSettings = term ?? undefined
    }

    const authUser: AuthUser = {
      userId: user.id,
      email: user.email ?? '',
      role: account.role,
      department_id: account.departmentId ?? null,
      campus_id: account.campusId ?? null,
      must_change_password: mustChangePassword,
      current_semester: account.currentSemester,
      term_version: termVersion,
      verifiedCampusSettings,
      full_name: account.fullName,
      token,
      profile_photo: account.role === 'student' ? account.profilePhoto : { eligible: false, required: false, completed: true },
      register_number: account.role === 'student' ? account.registerNumber : resolveRegisterNumberState({ role: account.role }),
    }

    await evaluateOnboardingGates(authUser, user, normalizedPath, this.supabaseService)

    request._authGuardMs = performance.now() - authStarted
    request.user = authUser
    return true
  }

  private async resolveCachedAccount(user: any, cachedRole: Role): Promise<ResolvedAccount> {
    if (cachedRole === 'student') {
      const cachedDeptId = typeof user.app_metadata?.department_id === 'string' ? user.app_metadata.department_id : null
      const cachedSem = typeof user.app_metadata?.photo_checked_sem === 'number' ? user.app_metadata.photo_checked_sem : null
      const skipDeptJoin = Boolean(cachedDeptId && cachedSem !== null && isPhotoExemptCached(user.app_metadata, cachedDeptId, cachedSem))
      const studentSelect = skipDeptJoin
        ? 'id, department_id, campus_id, must_change_password, current_semester, full_name, register_number, academic_year_joined, profile_photo_path'
        : 'id, department_id, campus_id, must_change_password, current_semester, full_name, register_number, academic_year_joined, profile_photo_path, departments(code, name)'
      const { data: rawStudent, error } = await this.supabaseService.admin
        .from('students')
        .select(studentSelect as string)
        .eq('id', user.id)
        .maybeSingle()
      const data = rawStudent as Record<string, any> | null
      if (error) throw new InternalServerErrorException('Could not verify the account permissions')
      if (!data) throw new UnauthorizedException('User account not found in portal')

      const departmentId = data.department_id ?? undefined
      const currentSemester = data.current_semester
      const stillExempt = skipDeptJoin && isPhotoExemptCached(user.app_metadata, departmentId, currentSemester)
      let deptCode: string | null | undefined = null
      let deptName: string | null | undefined = null

      if (!stillExempt) {
        let dept = data.departments
        if (skipDeptJoin && departmentId) {
          const { data: liveDept, error: deptError } = await this.supabaseService.admin
            .from('departments')
            .select('code, name')
            .eq('id', departmentId)
            .maybeSingle()
          if (deptError) throw new InternalServerErrorException('Could not verify department permissions')
          dept = liveDept
        }
        deptCode = Array.isArray(dept) ? dept[0]?.code : dept?.code
        deptName = Array.isArray(dept) ? dept[0]?.name : dept?.name
      }

      const { profilePhoto, registerNumber } = buildStudentOnboardingState(data, deptCode, deptName, stillExempt)
      if (!stillExempt && !profilePhoto.eligible && departmentId && currentSemester) {
        patchAppMetadata(this.supabaseService, user, {
          photo_checked_dept: departmentId,
          photo_checked_sem: currentSemester,
          photo_eligible: false,
        })
      }

      return {
        role: 'student',
        departmentId,
        campusId: data.campus_id ?? undefined,
        mustChangePassword: data.must_change_password,
        currentSemester,
        fullName: data.full_name,
        profilePhoto,
        registerNumber,
      }
    }

    if (cachedRole === 'superadmin') {
      const { data, error } = await this.supabaseService.admin
        .from('admins')
        .select('id')
        .eq('id', user.id)
        .maybeSingle()
      if (error) throw new InternalServerErrorException('Could not verify the account permissions')
      if (!data) throw new UnauthorizedException('User account not found in portal')
      return {
        role: 'superadmin',
        profilePhoto: { eligible: false, required: false, completed: true },
        registerNumber: resolveRegisterNumberState({ role: 'superadmin' }),
      }
    }

    const { data, error } = await this.supabaseService.admin
      .from('faculty')
      .select('id, role, department_id, campus_id, full_name')
      .eq('id', user.id)
      .maybeSingle()
    if (error) throw new InternalServerErrorException('Could not verify the account permissions')
    if (!data) throw new UnauthorizedException('User account not found in portal')
    const role = data.role as Role
    return {
      role,
      departmentId: data.department_id ?? undefined,
      campusId: data.campus_id ?? undefined,
      mustChangePassword: user.app_metadata?.must_change_password as boolean | undefined,
      fullName: data.full_name,
      profilePhoto: { eligible: false, required: false, completed: true },
      registerNumber: resolveRegisterNumberState({ role }),
    }
  }

  private async resolveUncachedAccount(user: any): Promise<ResolvedAccount> {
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

    let resolved: ResolvedAccount
    if (studentRes.data) {
      const dept = (studentRes.data as any).departments
      const deptCode = Array.isArray(dept) ? dept[0]?.code : dept?.code
      const deptName = Array.isArray(dept) ? dept[0]?.name : dept?.name
      const { profilePhoto, registerNumber } = buildStudentOnboardingState(studentRes.data, deptCode, deptName, false)
      resolved = {
        role: 'student',
        departmentId: studentRes.data.department_id ?? undefined,
        campusId: studentRes.data.campus_id ?? undefined,
        mustChangePassword: studentRes.data.must_change_password,
        currentSemester: studentRes.data.current_semester,
        fullName: studentRes.data.full_name,
        profilePhoto,
        registerNumber,
      }
    } else if (facultyRes.data) {
      const role = facultyRes.data.role as Role
      resolved = {
        role,
        departmentId: facultyRes.data.department_id ?? undefined,
        campusId: facultyRes.data.campus_id ?? undefined,
        mustChangePassword: user.app_metadata?.must_change_password as boolean | undefined,
        fullName: facultyRes.data.full_name,
        profilePhoto: { eligible: false, required: false, completed: true },
        registerNumber: resolveRegisterNumberState({ role }),
      }
    } else {
      resolved = {
        role: 'superadmin',
        profilePhoto: { eligible: false, required: false, completed: true },
        registerNumber: resolveRegisterNumberState({ role: 'superadmin' }),
      }
    }

    patchAppMetadata(this.supabaseService, user, { role: resolved.role })
    return resolved
  }

  private validateMutatingOrigin(request: any): void {
    const authHeader = request.headers['authorization']
    if (authHeader && typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
      return
    }
    assertAllowedMutatingOrigin(request)
  }
}
