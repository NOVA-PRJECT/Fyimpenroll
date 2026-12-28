import { DEFAULT_COURSE_SEAT_LIMIT, JoiningAcademicYear, compareByRegisterNumber, currentIstYear } from '@fyimp/contracts'
import { teacherProvisioning } from '../../core/auth/teacher-provisioning'
import { termOperation } from '../../core/database/term-operation'
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  Optional,
} from '@nestjs/common'
import { SupabaseService } from '../../core/database/supabase.service'
import { StorageCleanupService } from '../../core/database/storage-cleanup.service'
import { PROFILE_PHOTO_BUCKET } from '../student/profile-photo-eligibility'
import { AuditLoggerService, AuditEvents } from '../../core/logging/audit-logger.service'
import { ServerLoggerService } from '../../core/logging/server-logger.service'
import { formatSafeError } from '../../core/logging/safe-error'
import { AuthUser } from '../../core/auth/types'
import { fetchAllPaginated, mapWithConcurrency } from '../../core/database/pagination.util'

const COURSE_SUMMARY_COLUMNS = 'id, course_code, title, department_id, semester, credits, category, theory_hours_per_week, practical_hours_per_week, seat_limit, enforce_min_enrollment, prerequisites, departments(name, code, campus_id)'
const BULK_STUDENT_CONCURRENCY = 4
import { ExportService } from '../credit-ledger/export.service'
import { SEMESTERS } from '../../core/constants/semesters'
import { normalizeSlotTarget, validatePathwaySlots } from '../../core/utils/slotRules'

function generatePathwayId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  const suffix = Math.random().toString(36).slice(2, 6)
  return `${slug}-${suffix}`
}

@Injectable()
export class HodService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly auditLogger: AuditLoggerService,
    private readonly serverLogger: ServerLoggerService,
    private readonly exportService: ExportService,
    @Optional() private readonly storageCleanup?: StorageCleanupService,
  ) {}

  // ──────────────── Catalog Readiness Checklist (F53, D07) ────────────────
  async getCatalogReadiness(user: AuthUser) {
    const departmentId = user.department_id
    if (!departmentId) {
      throw new ForbiddenException('User is not affiliated with any academic department.')
    }

    // 1. Fetch blueprints across all semesters
    const { data: blueprints, error: bpError } = await this.supabase.admin
      .from('semester_blueprints')
      .select('semester, min_credits, max_credits, pathways')
      .eq('department_id', departmentId)

    if (bpError) {
      throw new InternalServerErrorException(`Failed to fetch blueprints: ${bpError.message}`)
    }

    const bpMap = new Map((blueprints || []).map((b) => [b.semester, b]))

    // 2. Fetch courses across all semesters
    const { data: courses, error: courseError } = await this.supabase.admin
      .from('courses')
      .select('id, course_code, title, semester, category, credits, seat_limit')
      .eq('department_id', departmentId)

    if (courseError) {
      throw new InternalServerErrorException(`Failed to fetch courses: ${courseError.message}`)
    }

    const coursesBySem = new Map<number, any[]>()
    for (const c of courses || []) {
      const s = c.semester
      if (!coursesBySem.has(s)) coursesBySem.set(s, [])
      coursesBySem.get(s)!.push(c)
    }

    // 3. Build readiness matrix for all 10 semesters without fabricating placeholder curriculum
    const semestersReport = SEMESTERS.map((sem) => {
      const bp = bpMap.get(sem)
      const semCourses = coursesBySem.get(sem) || []
      const hasBlueprint = !!bp
      const hasCourses = semCourses.length > 0

      const missingElements: string[] = []
      if (!hasBlueprint) missingElements.push('semester_blueprint')
      if (!hasCourses) missingElements.push('courses')

      let status: 'ready' | 'partial' | 'missing' = 'missing'
      if (hasBlueprint && hasCourses) {
        status = 'ready'
      } else if (hasBlueprint || hasCourses) {
        status = 'partial'
      }

      const pathways = (bp?.pathways || []) as any[]
      const hasResearchPathway = pathways.some((p: any) =>
        /research|dissertation|project|internship/i.test(p.name || ''),
      )

      return {
        semester: sem,
        status,
        has_blueprint: hasBlueprint,
        course_count: semCourses.length,
        min_credits: bp?.min_credits ?? null,
        max_credits: bp?.max_credits ?? null,
        pathway_count: pathways.length,
        has_research_or_project_pathway: hasResearchPathway,
        missing_elements: missingElements,
      }
    })

    const readyCount = semestersReport.filter((r) => r.status === 'ready').length
    const partialCount = semestersReport.filter((r) => r.status === 'partial').length
    const missingCount = semestersReport.filter((r) => r.status === 'missing').length

    // D01, D02, D06: Configuration & catalog consistency checks
    const advisoryWarnings: Array<{ type: string; semester?: number; course_code?: string; message: string }> = []

    // D01: Mismatched course code prefix vs semester
    for (const c of courses || []) {
      const codeMatch = (c.course_code || '').match(/^KU0?(\d+)/i)
      if (codeMatch) {
        const codeSem = parseInt(codeMatch[1], 10)
        if (codeSem !== c.semester && codeSem >= 1 && codeSem <= 10) {
          advisoryWarnings.push({
            type: 'CODE_SEMESTER_MISMATCH',
            semester: c.semester,
            course_code: c.course_code,
            message: `Course ${c.course_code} (${c.title}) code prefix indicates semester ${codeSem}, but is assigned to semester ${c.semester}. HOD should verify syllabus semester and align code or semester.`,
          })
        }
      }
    }

    // D02: Duplicate fixed paper in blueprint
    for (const b of blueprints || []) {
      for (const p of (b.pathways || []) as any[]) {
        const { valid, errors } = validatePathwaySlots(p.slots || [])
        if (!valid) {
          for (const err of errors) {
            advisoryWarnings.push({
              type: 'BLUEPRINT_DUPLICATE_FIXED',
              semester: b.semester,
              message: `Semester ${b.semester} blueprint pathway "${p.name || 'Unnamed'}": ${err}`,
            })
          }
        }
      }
    }

    // D06: AEC capacity inspection
    for (const c of courses || []) {
      if (c.category === 'AEC' && (c.seat_limit ?? 60) <= 60) {
        advisoryWarnings.push({
          type: 'AEC_CAPACITY_CONSTRAINED',
          semester: c.semester,
          course_code: c.course_code,
          message: `AEC course ${c.course_code} has global capacity ${c.seat_limit ?? 60}. Verify combined inter-campus demand before registration closure.`,
        })
      }
    }

    return {
      department_id: departmentId,
      summary: {
        total_semesters: SEMESTERS.length,
        ready: readyCount,
        partial: partialCount,
        missing: missingCount,
        advisory_warning_count: advisoryWarnings.length,
      },
      semesters: semestersReport,
      advisory_warnings: advisoryWarnings,
    }
  }

  // ──────────────── Blueprint ────────────────
  async getBlueprint(semester: number, user: AuthUser) {
    const { data, error } = await this.supabase.admin
      .from('semester_blueprints')
      .select('*')
      .eq('department_id', user.department_id)
      .eq('semester', semester)
      .maybeSingle()

    if (error) {
      throw new InternalServerErrorException('Failed to fetch blueprint')
    }
    return data ?? null
  }

  async updateBlueprint(
    body: {
      semester: number
      min_credits: number
      max_credits: number
      pathways: any[]
    },
    user: AuthUser,
  ) {
    const { semester, min_credits, max_credits, pathways } = body

    const pathwaysWithIds = (pathways || []).map((p: any) => ({
      ...p,
      id: p.id && p.id.trim() !== '' ? p.id : generatePathwayId(p.name),
      slots: (p.slots || []).map((s: any, idx: number) => ({
        ...s,
        slot: s.slot ?? idx + 1,
        target: normalizeSlotTarget(s.rule, s.target),
      })),
    }))

    // F20, D02: Validate each pathway against duplicate fixed courses and valid slot constraints
    for (const p of pathwaysWithIds) {
      const { valid, errors } = validatePathwaySlots(p.slots || [])
      if (!valid) {
        throw new BadRequestException(
          `Blueprint pathway "${p.name || 'Pathway'}" validation failed: ${errors.join('; ')}`,
        )
      }
    }

    const payload = {
      department_id: user.department_id,
      semester,
      min_credits,
      max_credits,
      pathways: pathwaysWithIds,
    }

    const { error } = await this.supabase.admin
      .from('semester_blueprints')
      .upsert(payload, { onConflict: 'department_id,semester' })

    if (error) throw new InternalServerErrorException('Failed to save blueprint')

    await this.auditLogger.log({
      eventType: AuditEvents.BLUEPRINT_SAVED,
      userId: user.userId,
      userRole: user.role,
      action: `saved blueprint for semester ${semester}`,
      resourceType: 'blueprint',
      status: 'success',
      metadata: { semester, department_id: user.department_id },
    })

    return { success: true, message: 'Blueprint saved successfully' }
  }

  // ──────────────── Courses ────────────────
  async getCourses(semester: number, user: AuthUser, ownOnly?: boolean, maxSemester?: number, globalScope = false) {
    if (ownOnly) {
      let query = this.supabase.admin
        .from('courses')
        .select(COURSE_SUMMARY_COLUMNS)
        .eq('department_id', user.department_id)

      if (maxSemester !== undefined && !isNaN(maxSemester) && maxSemester > 0) {
        query = query.lt('semester', maxSemester)
      } else {
        query = query.eq('semester', semester)
      }

      const data = await fetchAllPaginated<any>(query.order('course_code').order('id'))

      return (data ?? []).map((c: any) => ({
        ...c,
        department_name: c.departments?.name ?? '',
        department_code: c.departments?.code ?? '',
        is_own_campus: true,
        is_own_dept: true,
      }))
    }

    const { data: depts } = await this.supabase.admin
      .from('departments')
      .select('id')
      .eq('campus_id', user.campus_id)

    const campusDeptIds = depts && depts.length > 0
      ? depts.map((d) => d.id).filter(Boolean)
      : (user.department_id ? [user.department_id] : [])
    const campusDeptSet = new Set(campusDeptIds)

    let query = this.supabase.admin
      .from('courses')
      .select(COURSE_SUMMARY_COLUMNS)

    if (!globalScope) {
      if (campusDeptIds.length > 0) {
        query = query.or(`department_id.in.(${campusDeptIds.join(',')}),category.eq.AEC`)
      } else {
        query = query.eq('category', 'AEC')
      }
    }

    if (maxSemester !== undefined && !isNaN(maxSemester) && maxSemester > 0) {
      query = query.lt('semester', maxSemester)
    } else {
      query = query.eq('semester', semester)
    }

    const data = await fetchAllPaginated<any>(query.order('course_code').order('id'))

    return (data ?? []).map((c: any) => ({
      ...c,
      department_name: c.departments?.name ?? '',
      department_code: c.departments?.code ?? '',
      is_own_campus: campusDeptSet.has(c.department_id),
      is_own_dept: c.department_id === user.department_id,
    }))
  }

  async createCourse(body: any, user: AuthUser) {
    const {
      course_code,
      title,
      semester,
      credits,
      theory_hours_per_week,
      practical_hours_per_week,
      category,
      seat_limit,
      enforce_min_enrollment,
      prerequisites,
    } = body

    if (!user.department_id) {
      throw new ForbiddenException('HOD has no assigned department affiliation (access denied)')
    }

    if (body.department_id && body.department_id !== user.department_id) {
      throw new ForbiddenException('HODs cannot create courses under a foreign department')
    }

    const targetDeptId = user.department_id
    const resolvedEnforceMin = typeof enforce_min_enrollment === 'boolean'
      ? enforce_min_enrollment
      : !['DSC', 'DSE'].includes(String(category).toUpperCase())

    const { data: created, error } = await this.supabase.admin
      .from('courses')
      .insert({
        course_code: course_code.toUpperCase(),
        title,
        semester,
        credits,
        theory_hours_per_week: theory_hours_per_week ?? 0,
        practical_hours_per_week: practical_hours_per_week ?? 0,
        category,
        department_id: targetDeptId,
        seat_limit: seat_limit ? Number(seat_limit) : DEFAULT_COURSE_SEAT_LIMIT,
        enforce_min_enrollment: resolvedEnforceMin,
        prerequisites: Array.isArray(prerequisites) ? prerequisites : [],
      })
      .select('id')
      .single()

    if (error) {
      this.serverLogger.error(`Failed to create course: ${formatSafeError(error)}`, 'HodService')
      if (error.code === '23505') {
        throw new ConflictException({ statusCode: 409, code: 'COURSE_CODE_EXISTS', message: 'Course code already exists' })
      }
      if (error.code === '23514') {
        throw new BadRequestException({ statusCode: 400, code: 'COURSE_CONSTRAINT_VIOLATION', message: 'Check category, semester, hours, seat limit, or credit values.' })
      }
      if (error.code === '23503') {
        throw new BadRequestException({ statusCode: 400, code: 'COURSE_REFERENCE_INVALID', message: 'The referenced department is unavailable.' })
      }
      if (error.code === '23502') {
        throw new BadRequestException({ statusCode: 400, code: 'COURSE_REQUIRED_FIELD_MISSING', message: 'A required course field is missing.' })
      }
      throw new BadRequestException({ statusCode: 400, code: 'COURSE_CREATE_FAILED', message: 'Unable to add course. Please verify the details and try again.' })
    }

    await this.auditLogger.log({
      eventType: AuditEvents.COURSE_CREATED,
      userId: user.userId,
      userRole: user.role,
      action: `created course: ${course_code.toUpperCase()}`,
      resourceType: 'course',
      resourceId: created?.id,
      status: 'success',
    })

    return { success: true, message: 'Course added successfully', id: created?.id }
  }

  async updateCourse(id: string, body: any, user: AuthUser) {
    const {
      course_code,
      title,
      credits,
      theory_hours_per_week,
      practical_hours_per_week,
      category,
      seat_limit,
      enforce_min_enrollment,
      prerequisites,
    } = body

    const updatePayload: Record<string, any> = {
      course_code: course_code.toUpperCase(),
      title,
      credits,
      theory_hours_per_week: theory_hours_per_week ?? 0,
      practical_hours_per_week: practical_hours_per_week ?? 0,
      category,
    }

    if (body.semester !== undefined) updatePayload.semester = body.semester
    if (seat_limit !== undefined) {
      updatePayload.seat_limit = seat_limit ? Number(seat_limit) : DEFAULT_COURSE_SEAT_LIMIT
    }
    if (typeof enforce_min_enrollment === 'boolean') {
      updatePayload.enforce_min_enrollment = enforce_min_enrollment
    }
    if (prerequisites !== undefined) {
      updatePayload.prerequisites = Array.isArray(prerequisites) ? prerequisites : []
    }

    if (!user.department_id) {
      throw new ForbiddenException('HOD has no assigned department affiliation (access denied)')
    }

    // 1. Verify target course exists and belongs to the authenticated HOD's department
    const { data: existingCourse, error: fetchErr } = await this.supabase.admin
      .from('courses')
      .select('id, course_code, department_id')
      .eq('id', id)
      .maybeSingle()

    if (fetchErr || !existingCourse) {
      throw new NotFoundException('Course not found')
    }

    if (existingCourse.department_id !== user.department_id) {
      throw new ForbiddenException('You can only update courses belonging to your own department')
    }

    if (body.department_id && body.department_id !== user.department_id) {
      throw new ForbiddenException('Course department ownership cannot be transferred via update')
    }

    const { data: updated, error } = await this.supabase.admin.rpc('update_hod_course_guarded', {
      p_id: id, p_department_id: user.department_id, p_patch: updatePayload,
    })

    if (error) {
      this.serverLogger.error(`Failed to update course: ${formatSafeError(error)}`, 'HodService')
      if (error.code === 'P4090') {
        let references: string[] = []
        try { references = JSON.parse(error.details || '[]') } catch { /* Provider detail may be omitted. */ }
        throw new ConflictException({
          statusCode: 409,
          code: 'COURSE_UPDATE_CONFLICT',
          message: 'This course cannot be changed because it is locked by a finalized cohort or active references.',
          blocking_references: references,
        })
      }
      if (error.code === 'P4040') {
        throw new NotFoundException({ statusCode: 404, code: 'COURSE_NOT_FOUND', message: 'Course not found in your department.' })
      }
      if (error.code === '23505') {
        throw new ConflictException({ statusCode: 409, code: 'COURSE_CODE_EXISTS', message: 'Course code already exists' })
      }
      if (error.code === '23514') {
        throw new BadRequestException({ statusCode: 400, code: 'COURSE_CONSTRAINT_VIOLATION', message: 'Check category, semester, hours, seat limit, or credit values.' })
      }
      throw new BadRequestException({ statusCode: 400, code: 'COURSE_UPDATE_FAILED', message: 'Unable to update course. Please verify the details and try again.' })
    }

    await this.auditLogger.log({
      eventType: AuditEvents.COURSE_UPDATED,
      userId: user.userId,
      userRole: user.role,
      action: `updated course: ${course_code.toUpperCase()}`,
      resourceType: 'course',
      resourceId: id,
      status: 'success',
    })

    return { success: true, message: `Course updated successfully (Semester ${updated?.semester})`, semester: updated?.semester }
  }

  async deleteCourse(courseId: string, user: AuthUser) {
    if (!user.department_id) {
      throw new ForbiddenException('HOD has no assigned department affiliation (access denied)')
    }

    // 1. Verify target course exists and belongs to the authenticated HOD's department
    const { data: existingCourse, error: fetchErr } = await this.supabase.admin
      .from('courses')
      .select('id, course_code, department_id')
      .eq('id', courseId)
      .maybeSingle()

    if (fetchErr || !existingCourse) {
      throw new NotFoundException('Course not found')
    }

    if (existingCourse.department_id !== user.department_id) {
      throw new ForbiddenException('You can only delete courses belonging to your own department')
    }

    const { error } = await this.supabase.admin
      .from('courses')
      .delete()
      .eq('id', courseId)
      .eq('department_id', user.department_id)

    if (error) {
      this.serverLogger.error('Failed to delete course', 'HodService')
      throw new BadRequestException('Failed to delete course')
    }

    await this.auditLogger.log({
      eventType: AuditEvents.COURSE_DELETED,
      userId: user.userId,
      userRole: user.role,
      action: `deleted course: ${courseId}`,
      resourceType: 'course',
      resourceId: courseId,
      status: 'success',
    })

    return { success: true, message: 'Course deleted successfully' }
  }

  // ──────────────── Departments ────────────────
  async getDepartments(user: AuthUser) {
    const { data, error } = await this.supabase.admin
      .from('departments')
      .select('id, name, code, campus_id, campuses (name)')
      .eq('campus_id', user.campus_id)
      .order('name')

    if (error) throw new InternalServerErrorException('Failed to fetch departments')
    return data ?? []
  }

  // ──────────────── Students ────────────────
  async getStudents(semester: number | undefined, user: AuthUser) {
    let query = this.supabase.admin
      .from('students')
      .select('id, full_name, current_semester, register_number')
      .eq('department_id', user.department_id)

    if (semester) {
      query = query.eq('current_semester', semester)
    }

    const data = await fetchAllPaginated<any>(query.eq('campus_id',user.campus_id).order('register_number').order('id'))
    const error = null
    if (error) {
      this.serverLogger.error('Failed to fetch students in HOD getStudents', error.message)
      throw new InternalServerErrorException('Failed to fetch students')
    }
    return (data ?? []).sort(compareByRegisterNumber)
  }

  private async insertStudentForTerm(payload: Record<string, unknown>, user: AuthUser) {
    try { return await termOperation(this.supabase.admin, user, 'insert_student', { ...payload, p_actor_id: user.userId }) }
    catch (error) { return { data: null, error: { message: error instanceof Error ? error.message : 'Student creation failed' } } }
  }

  private async rollbackProvisionedStudent(studentId: string, deleteStudentRow: boolean) {
    if (deleteStudentRow) {
      try {
        const { error: rowCleanupError } = await this.supabase.admin
          .from('students')
          .delete()
          .eq('id', studentId)
        if (rowCleanupError) {
          this.serverLogger?.error(`Failed to roll back student row: ${formatSafeError(rowCleanupError)}`, 'HodService')
        }
      } catch (cleanupErr) {
        this.serverLogger?.error(`Failed to roll back student row: ${formatSafeError(cleanupErr)}`, 'HodService')
      }
    }
    try {
      const { error: authCleanupError } = await this.supabase.admin.auth.admin.deleteUser(studentId)
      if (authCleanupError) {
        this.serverLogger?.error(`Failed to roll back auth user: ${formatSafeError(authCleanupError)}`, 'HodService')
      }
    } catch (cleanupErr) {
      this.serverLogger?.error(`Failed to roll back auth user: ${formatSafeError(cleanupErr)}`, 'HodService')
    }
  }

  private async provisionStudentAccount(
    input: {
      email: string
      password: string
      full_name: string
      register_number: string
      current_semester: number
      academic_year_joined: number
    },
    user: AuthUser,
  ): Promise<{ studentId?: string; error?: string; stage?: 'auth' | 'db' | 'metadata' }> {
    const { data: authData, error: authErr } = await this.supabase.admin.auth.admin.createUser({
      email: input.email,
      password: input.password,
      email_confirm: true,
    })

    if (authErr || !authData?.user) {
      return { stage: 'auth', error: authErr?.message || 'Auth creation failed' }
    }

    const studentId = authData.user.id
    let inserted = false

    try {
      const { error: dbErr } = await this.insertStudentForTerm({
        id: studentId,
        full_name: input.full_name,
        register_number: input.register_number,
        current_semester: input.current_semester,
        academic_year_joined: input.academic_year_joined,
        department_id: user.department_id,
        campus_id: user.campus_id,
        must_change_password: true,
      }, user)

      if (dbErr) {
        await this.rollbackProvisionedStudent(studentId, false)
        return { stage: 'db', error: dbErr.message || 'Failed to insert student record' }
      }
      inserted = true

      const { error: metaErr } = await this.supabase.admin.auth.admin.updateUserById(studentId, {
        app_metadata: {
          role: 'student',
          department_id: user.department_id,
          campus_id: user.campus_id,
          must_change_password: true,
        },
      }) ?? {}

      if (metaErr) {
        await this.rollbackProvisionedStudent(studentId, true)
        return { stage: 'metadata', error: 'Failed to finalize student account metadata' }
      }

      return { studentId }
    } catch (err) {
      await this.rollbackProvisionedStudent(studentId, inserted)
      this.serverLogger?.error(`Student provisioning failed: ${formatSafeError(err)}`, 'HodService')
      return {
        stage: inserted ? 'metadata' : 'db',
        error: inserted ? 'Failed to finalize student account metadata' : 'Failed to insert student record',
      }
    }
  }

  async addStudent(
    body: {
      full_name: string
      register_number: string
      email: string
      password?: string
      current_semester: number
      academic_year_joined: number
    },
    user: AuthUser,
  ) {
    const { full_name, register_number, email, current_semester, academic_year_joined } = body
    const password = typeof body.password === 'string' ? body.password.trim() : ''
    if (!password || password.length > 256) {
      throw new BadRequestException('A temporary password (1–256 characters) is required to create a student account')
    }

    const provisioned = await this.provisionStudentAccount({
      email,
      password,
      full_name,
      register_number: register_number.trim(),
      current_semester,
      academic_year_joined,
    }, user)

    if (!provisioned.studentId) {
      throw new BadRequestException(provisioned.error || 'Failed to create student account')
    }

    const studentId = provisioned.studentId

    await this.auditLogger.log({
      eventType: AuditEvents.STUDENT_CREATED,
      userId: user.userId,
      userRole: user.role,
      action: 'added student',
      resourceType: 'student',
      resourceId: studentId,
      status: 'success',
    })

    return { success: true, message: 'Student added successfully' }
  }

  async updateStudent(
    body: { id: string; full_name: string; register_number?: string; current_semester: number; expected_semester: number },
    user: AuthUser,
  ) {
    const { id, full_name, register_number, current_semester } = body

    const updates: Record<string, any> = {
      full_name,
      current_semester,
    }

    // The authorized transaction enforces institution-wide uniqueness.
    if (register_number) updates.register_number = register_number.trim()

    const { error } = await termOperation(this.supabase.admin, user, 'update_student', { ...updates, id, department_id: user.department_id, expected_semester: body.expected_semester, p_actor_id: user.userId })

    if (error) {
      if (error.code === '23505') {
        throw new BadRequestException('This register number is already in use.')
      }
      throw new InternalServerErrorException('Failed to update student')
    }

    await this.auditLogger.log({
      eventType: 'student_updated',
      userId: user.userId,
      userRole: user.role,
      action: 'updated student record',
      resourceType: 'student',
      resourceId: id,
      status: 'success',
      metadata: { current_semester, register_number_changed: !!register_number },
    })

    return { success: true, message: 'Student updated successfully' }
  }

  async removeStudent(studentId: string, user: AuthUser) {
    if (!user.department_id) {
      throw new ForbiddenException('HOD has no assigned department affiliation (access denied)')
    }

    // 1. Load target student and verify existence & student identity
    const { data: student, error: fetchError } = await this.supabase.admin
      .from('students')
      .select('id, full_name, department_id, campus_id, profile_photo_path')
      .eq('id', studentId)
      .maybeSingle()

    if (fetchError || !student) {
      throw new NotFoundException('Student not found')
    }

    // 2. Authorize student against HOD department & campus
    if (student.department_id !== user.department_id) {
      throw new ForbiddenException('Cannot remove a student from another department')
    }
    if (user.campus_id && student.campus_id && student.campus_id !== user.campus_id) {
      throw new ForbiddenException('Cannot remove a student from another campus')
    }

    // 3. Delete student record from database
    const { error: deleteError } = await this.supabase.admin
      .from('students')
      .delete()
      .eq('id', studentId)
      .eq('department_id', user.department_id)

    if (deleteError) {
      this.serverLogger.error('Failed to delete student', 'HodService')
      throw new BadRequestException('Failed to delete student')
    }

    // 4. Only after verified database deletion, remove user from Supabase Auth
    const { error: authDeleteError } = await this.supabase.admin.auth.admin.deleteUser(studentId)
    if (authDeleteError) {
      this.serverLogger.warn(
        'Account cleanup pending',
        'HodService',
      )
    }

    const photoPath = (student as any).profile_photo_path as string | null | undefined
    if (photoPath && typeof (this.supabase as any)?.storage?.from === 'function') {
      const cleanup = this.storageCleanup ?? new StorageCleanupService(this.supabase)
      const { enqueued } = await cleanup.deleteOrEnqueue([
        { bucketId: PROFILE_PHOTO_BUCKET, objectPath: photoPath, studentId, reason: 'hod_student_removed' },
      ])
      if (enqueued > 0) {
        this.serverLogger.error('Queued durable photo cleanup', 'HodService')
      }
    }

    await this.auditLogger.log({
      eventType: 'student_deleted',
      userId: user.userId,
      userRole: user.role,
      action: 'deleted student',
      resourceType: 'student',
      resourceId: studentId,
      status: 'success',
      metadata: { department_id: user.department_id, campus_id: user.campus_id },
    })

    return { success: true, message: 'Student removed successfully' }
  }

  async bulkCreateStudents(rows: any[], batchPassword: string, user: AuthUser) {
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new BadRequestException('No student data provided')
    }
    if (rows.length > 100) {
      throw new BadRequestException('Bulk student creation is limited to a maximum of 100 students per batch')
    }

    const defaultPassword = typeof batchPassword === 'string' ? batchPassword.trim() : ''
    if (!defaultPassword || defaultPassword.length > 256) {
      throw new BadRequestException('A temporary batch password (1–256 characters) is required for bulk creation')
    }
    const results: any[] = new Array(rows.length)
    const seenEmails = new Set<string>()
    const seenRegNumbers = new Set<string>()
    const timestampTag = Date.now().toString().slice(-6)
    const workItems: Array<{
      index: number
      email: string
      fullName: string
      regNumber: string
      semester: number
      academicYear: number
    }> = []

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i] || {}
      const fullName = String(row.full_name || row['Full Name'] || row.name || '').trim()
      const rawEmail = String(row.email || row['Email'] || '').trim()
      const normalizedEmail = rawEmail.toLowerCase()
      const semester = Number(row.current_semester || row['Current Semester'] || row.semester || 1)
      const rawYear = row.academic_year_joined ?? row['Academic Year Joined']
      const parsedYear = rawYear === undefined || rawYear === null || String(rawYear).trim() === ''
        ? { success: true as const, data: currentIstYear() }
        : JoiningAcademicYear.safeParse(rawYear)

      if (!parsedYear.success) {
        results[i] = { row: i + 1, email: rawEmail, status: 'error', issues: [parsedYear.error.issues[0].message] }
        continue
      }

      const regNumber = String(
        row.register_number ||
        row['Register Number'] ||
        row['register_number'] ||
        row.cap_application_number ||
        row['CAP Number'] ||
        row['cap_number'] ||
        `CAP${timestampTag}${i + 1}`
      ).trim()
      const normalizedReg = regNumber.toLowerCase()

      if (!Number.isInteger(semester) || semester < 1 || semester > 10) {
        results[i] = { row: i + 1, email: rawEmail, status: 'error', issues: ['New students must be in semesters 1–10. Semester 11 is assigned by promotion.'] }
        continue
      }
      if (!fullName || !rawEmail) {
        results[i] = { row: i + 1, email: rawEmail, status: 'error', issues: ['Missing name or email'] }
        continue
      }
      if (seenEmails.has(normalizedEmail)) {
        results[i] = { row: i + 1, email: rawEmail, status: 'error', issues: ['Duplicate email in upload batch'] }
        continue
      }
      if (seenRegNumbers.has(normalizedReg)) {
        results[i] = { row: i + 1, email: rawEmail, status: 'error', issues: ['Duplicate register number in upload batch'] }
        continue
      }

      seenEmails.add(normalizedEmail)
      seenRegNumbers.add(normalizedReg)
      workItems.push({
        index: i,
        email: normalizedEmail,
        fullName,
        regNumber,
        semester,
        academicYear: parsedYear.data,
      })
    }

    await mapWithConcurrency(workItems, BULK_STUDENT_CONCURRENCY, async (item) => {
      try {
        const provisioned = await this.provisionStudentAccount({
          email: item.email,
          password: defaultPassword,
          full_name: item.fullName,
          register_number: item.regNumber,
          current_semester: item.semester,
          academic_year_joined: item.academicYear,
        }, user)

        if (!provisioned.studentId) {
          results[item.index] = {
            row: item.index + 1,
            email: item.email,
            status: 'error',
            issues: [provisioned.error || 'Student creation failed'],
          }
          return
        }

        results[item.index] = { row: item.index + 1, email: item.email, status: 'success' }
      } catch (err: any) {
        const isRateLimited = err?.status === 429 || err?.statusCode === 429
        this.serverLogger?.error(`Bulk student creation failed: ${formatSafeError(err)}`, 'HodService')
        results[item.index] = {
          row: item.index + 1,
          email: item.email,
          status: 'error',
          issues: [isRateLimited ? 'Rate limit reached. Retry this row shortly.' : 'Student creation failed'],
        }
      }
    })

    const inserted_count = results.filter((row) => row.status === 'success').length
    const error_count = results.filter((row) => row.status === 'error').length
    await this.auditLogger.log({
      eventType: AuditEvents.STUDENT_BULK_CREATED,
      userId: user.userId,
      userRole: user.role,
      action: `bulk created students in department ${user.department_id}`,
      resourceType: 'student',
      status: 'success',
      metadata: { count: inserted_count, error_count },
    })

    return { success: true, inserted_count, error_count, results }
  }

  async exportStudentsExcel(semester: number | undefined, user: AuthUser) {
    return this.exportService.exportFinalRegistrations({ semester, format: 'json' }, user)
  }

  async getDepartmentTeachers(user: AuthUser) {
    const departmentId = user.department_id
    if (!departmentId) {
      throw new ForbiddenException('User is not affiliated with any academic department.')
    }

    const { data, error } = await this.supabase.admin
      .from('faculty')
      .select('id, full_name, email, role')
      .eq('department_id', departmentId)
      .eq('role', 'teacher')
      .order('full_name', { ascending: true })

    if (error) {
      throw new InternalServerErrorException(`Failed to fetch teachers: ${error.message}`)
    }

    return data || []
  }

  async createDepartmentTeacher(
    body: { full_name: string; email: string; password: string },
    user: AuthUser,
  ) {
    const departmentId = user.department_id
    const campusId = user.campus_id
    if (!departmentId || !campusId) {
      throw new ForbiddenException('User is missing department or campus affiliation.')
    }

    const { full_name, email, password } = body

    const teacherMetadata = await teacherProvisioning(this.supabase.admin, campusId, departmentId)

    // 1. Create auth user with Supabase admin API
    const { data: authData, error: authError } = await this.supabase.admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      app_metadata: teacherMetadata,
    })

    if (authError || !authData?.user) {
      const isDuplicate = authError?.message?.toLowerCase().includes('already') || authError?.status === 422
      throw new BadRequestException(
        isDuplicate ? 'A user with this email address has already been registered' : 'Failed to create auth account: ' + authError?.message,
      )
    }

    const teacherId = authData.user.id

    // 2. Insert into faculty table with role 'teacher'
    const { error: facultyError } = await this.supabase.admin
      .from('faculty')
      .insert({
        id: teacherId,
        full_name,
        email,
        role: 'teacher',
        department_id: departmentId,
        campus_id: campusId,
      })

    if (facultyError) {
      await this.supabase.admin.auth.admin.deleteUser(teacherId)
      throw new BadRequestException('Failed to create faculty record: ' + facultyError.message)
    }

    // 3. Set app_metadata
    await this.supabase.admin.auth.admin.updateUserById(teacherId, {
      app_metadata: teacherMetadata,
    })

    await this.auditLogger.log({
      eventType: 'teacher_created',
      userId: user.userId,
      userRole: user.role,
      action: 'created department teacher',
      resourceType: 'faculty',
      resourceId: teacherId,
      status: 'success',
    })

    return {
      success: true,
      message: `Teacher ${full_name} added successfully to your department.`,
      teacher: {
        id: teacherId,
        full_name,
        email,
        role: 'teacher',
      },
    }
  }

  async deleteDepartmentTeacher(teacherId: string, user: AuthUser) {
    const departmentId = user.department_id
    if (!departmentId) {
      throw new ForbiddenException('User is missing department affiliation.')
    }

    // Verify teacher belongs to this department and is NOT HOD
    const { data: teacher, error: findError } = await this.supabase.admin
      .from('faculty')
      .select('id, full_name, role, department_id')
      .eq('id', teacherId)
      .single()

    if (findError || !teacher) {
      throw new NotFoundException('Teacher not found.')
    }

    if (teacher.department_id !== departmentId) {
      throw new ForbiddenException('Cannot remove a teacher from another department.')
    }

    if (teacher.role === 'hod') {
      throw new BadRequestException('Cannot remove department Head of Department.')
    }

    // Clear any assigned_by references pointing to this teacher
    await this.supabase.admin
      .from('current_teacher_course_assignments')
      .update({ assigned_by: null })
      .eq('assigned_by', teacherId)

    // Delete any course assignments for this teacher
    await this.supabase.admin
      .from('current_teacher_course_assignments')
      .delete()
      .eq('teacher_id', teacherId)

    // Delete from faculty table
    const { error: deleteFacultyError } = await this.supabase.admin
      .from('faculty')
      .delete()
      .eq('id', teacherId)

    if (deleteFacultyError) {
      throw new InternalServerErrorException(`Failed to delete teacher record: ${deleteFacultyError.message}`)
    }

    // Delete auth account and verify outcome (F68)
    const { error: authDeleteError } = await this.supabase.admin.auth.admin.deleteUser(teacherId)

    if (authDeleteError) {
      this.serverLogger.warn(
        'Account cleanup pending',
      )
      await this.auditLogger.log({
        eventType: 'teacher_deleted_partial_warning',
        userId: user.userId,
        userRole: user.role,
        action: 'teacher auth cleanup pending',
        resourceType: 'faculty',
        resourceId: teacherId,
        status: 'failure',
      })
      return {
        success: true,
        warning: `Teacher profile was deleted, but Auth account cleanup failed: ${authDeleteError.message}`,
        message: `Teacher ${teacher.full_name} removed from department (auth cleanup incomplete).`,
      }
    }

    await this.auditLogger.log({
      eventType: 'teacher_deleted',
      userId: user.userId,
      userRole: user.role,
      action: 'deleted department teacher',
      resourceType: 'faculty',
      resourceId: teacherId,
      status: 'success',
    })

    return {
      success: true,
      message: `Teacher ${teacher.full_name} removed successfully.`,
    }
  }
}
