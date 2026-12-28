import { formatSafeError } from '../../core/logging/safe-error'
import { enqueueReviewJob } from '../../core/jobs/review-queue'
import { termOperation } from '../../core/database/term-operation'
import type { Request, Response } from 'express'
import { timetableProgressKey } from './solver/progress-key'
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  OnModuleInit,
  OnModuleDestroy,
  UnprocessableEntityException,
  ServiceUnavailableException,
} from '@nestjs/common'
import { z } from 'zod'
import { mutateTeacherAssignments } from '../../core/database/teacher-mutations'
import { SupabaseService } from '../../core/database/supabase.service'
import { AuditLoggerService, AuditEvents } from '../../core/logging/audit-logger.service'
import { ServerLoggerService } from '../../core/logging/server-logger.service'
import { AuthUser } from '../../core/auth/types'
import { AuthorizationPolicy } from '../../core/auth/authorization-policy'
import { runGenerationJob } from './solver/job'
import { getRedisClient } from './solver/redisClient'
import { FileConstraintStoreService } from './solver/file-constraint-store.service'
import * as crypto from 'crypto'
import { RuleDefinitionSchema } from './solver/schemas'
import { readReviewDraft, readManualDraft } from './solver/review-draft'
import { loadTimetableAudience, belongsToCohort } from './timetable-audience'
import { fetchAllPaginated, fetchByIdChunks } from '../../core/database/pagination.util'

@Injectable()
export class TimetableService implements OnModuleInit, OnModuleDestroy {
  async cancelJob(id: string, user: AuthUser) {
    const { error } = await this.supabase.admin.rpc('cancel_review_job', { p_id: id, p_actor: user.userId })
    if (error?.code === 'P4030') throw new ForbiddenException(error.message)
    if (error?.code === 'P4090') throw new ConflictException(error.message)
    if (error) throw new BadRequestException(error.message)
    await getRedisClient().set(timetableProgressKey(user.campus_id || '', user.term_version || 0, id), JSON.stringify({ status: 'failed', progress: 0, stepMessage: 'Cancelled by director', jobId: id }), { ex: 3600 }).catch(() => {})
    return { success: true }
  }
  private recoveryTimer?: ReturnType<typeof setInterval>
  constructor(
    private readonly supabase: SupabaseService,
    private readonly auditLogger: AuditLoggerService,
    private readonly serverLogger: ServerLoggerService,
  ) {}

  async onModuleInit() {
    if (process.env.RUN_REVIEW_WORKER !== 'true') return
    await this.recoverExpiredWorkers()
    this.recoveryTimer = setInterval(() => { void this.recoverExpiredWorkers() }, 30 * 60 * 1000)
    this.recoveryTimer.unref()
  }
  onModuleDestroy() { if (this.recoveryTimer) clearInterval(this.recoveryTimer) }
  private async recoverExpiredWorkers() {
    try {
      const { error } = await this.supabase.admin.rpc('recover_expired_timetable_workers')
      if (error) this.serverLogger.warn(`Timetable worker recovery unavailable: ${formatSafeError(error)}`)
    } catch (error) { this.serverLogger.warn(`Timetable worker recovery unavailable: ${formatSafeError(error)}`) }
  }

  private readonly fileConstraintStore = new FileConstraintStoreService()

  // ──────────────── Constraints (R19, R20) ────────────────
  async getConstraints(_semester: string | undefined, user?: AuthUser) {
    return { ...this.fileConstraintStore.getBaseConstraints(), campusId: user?.campus_id ?? user?.userId };
  }

  async updateConstraints(_body?: unknown, _user?: AuthUser) {
    throw new BadRequestException('Rules are saved in your browser and sent with generation requests. Server files are read-only.');
  }

  private async publicationState(campusId: string, academicYear: number, semester: number, term?: number) {
    const [
      { data, error, count },
      { data: outcome, error: outcomeError },
    ] = await Promise.all([
      this.supabase.admin.from('current_timetable_entries')
        .select('id, published_at', { count: 'exact' })
        .eq('campus_id', campusId).eq('academic_year', academicYear).eq('semester', semester)
        .eq('status', 'published').order('published_at', { ascending: false }).limit(1),
      this.supabase.admin.from('cohort_schedule_outcomes')
        .select('outcome,finalized_at').eq('campus_id', campusId).eq('academic_year', academicYear).eq('semester', semester)
        .eq('term_version', term ?? 0).maybeSingle(),
    ])
    if (error) throw new ServiceUnavailableException('Could not verify timetable publication. Please retry.')
    if (outcomeError) throw new ServiceUnavailableException('Could not verify cohort scheduling outcome')
    return { finalized: !!data?.length || !!outcome, schedulingStatus: outcome?.outcome || (data?.length ? 'published' : 'pending'),
      published: !!data?.length, publishedAt: data?.[0]?.published_at ?? null, publishedCount: count ?? 0 }
  }

  async getEntries(academicYear: number, semester: number, departmentId: string | undefined, user: AuthUser) {
    const scope = AuthorizationPolicy.resolveTimetableScope(user)
    if (user.role === 'teaching_staff' && !scope.campusId) throw new ForbiddenException('Teaching staff requires a campus affiliation')
    const publication = ['campus_director','student'].includes(user.role) && scope.campusId
      ? await this.publicationState(scope.campusId, academicYear, semester, user.term_version) : undefined

    if (publication?.schedulingStatus === 'not_required') return { academicYear, semester, publication,
      schedulingStatus: 'not_required', classroomTimetableRequired: false, departments: [], entries: [], conflicts: [] }

    let campusDeptIds: string[] = []
    let campusDepartments: any[] = []
    if (scope.campusId) {
      const { data: depts, error: deptsErr } = await this.supabase.admin
        .from('departments')
        .select('id, name, code')
        .eq('campus_id', scope.campusId)
        .order('name')

      if (deptsErr) {
        throw new InternalServerErrorException(`Failed to resolve campus departments: ${deptsErr.message}`)
      }
      campusDeptIds = (depts || []).map((d: any) => d.id)
      campusDepartments = depts || []
    }

    // If campus director and campus has no departments, return empty results immediately
    if (user.role === 'campus_director' && campusDeptIds.length === 0) {
      return {
        academicYear,
        semester,
        publication,
        departments: [],
        entries: [],
        conflicts: [],
      }
    }

    // Verify requested department parameter against actor's authorized scope
    if (departmentId) {
      if (user.role === 'campus_director') {
        if (!campusDeptIds.includes(departmentId)) {
          throw new ForbiddenException('Requested department does not belong to your campus')
        }
      } else if (user.role === 'teaching_staff') {
        if (!campusDeptIds.includes(departmentId)) throw new ForbiddenException('Requested department does not belong to your campus')
      } else if (user.role === 'hod') {
        if (departmentId !== user.department_id) {
          throw new ForbiddenException('HOD can only view timetable entries for their own department')
        }
      } else if (user.role === 'student') {
        if (user.department_id && departmentId !== user.department_id) {
          throw new ForbiddenException('Students can only view timetable entries for their enrolled department')
        }
      }
    }

    let audience: Awaited<ReturnType<typeof loadTimetableAudience>> | undefined
    let manual: any = null
    if (user.role === 'campus_director' && scope.campusId) {
      try {
        audience = await loadTimetableAudience(this.supabase.admin, scope.campusId, academicYear, semester)
      } catch {
        throw new ServiceUnavailableException('Could not load timetable enrollment. Please retry.')
      }
      campusDepartments = campusDepartments.filter(d => audience!.departmentCounts.has(d.id))
        .map(d => ({ ...d, registeredStudentCount: audience!.departmentCounts.get(d.id) }))
      if (campusDepartments.length === 0 || (departmentId && !audience.departmentCounts.has(departmentId))) {
        return { academicYear, semester, publication, departments: campusDepartments, entries: [], conflicts: [] }
      }
      manual = await readManualDraft(this.supabase.admin, scope.campusId, academicYear, semester)
      if (manual && !publication?.published) {
        const courseIds = [...new Set<string>(manual.entries.map((entry: any) => entry.courseId))]
        const catalogue = await fetchByIdChunks<any>(courseIds, ids => this.supabase.admin.from('courses')
          .select('id,title,course_code,category,department_id').in('id', ids).order('id'), true)
        const assignments = await fetchAllPaginated<any>(this.supabase.admin.from('current_teacher_course_assignments').select('course_id,teacher_id')
          .eq('campus_id', scope.campusId).eq('academic_year', academicYear).eq('semester', semester).order('id'))
        const teachers = new Map(assignments.filter((assignment: any) => Boolean(assignment.teacher_id)).map((assignment: any) => [assignment.course_id, assignment.teacher_id]))
        const entries = manual.entries.map((entry: any, index: number) => {
          const course = catalogue.find((course: any) => course.id === entry.courseId)
          return { ...entry, id: `manual-${index}`, courseName: course?.title, courseCode: course?.course_code,
            category: course?.category, departmentId: course?.department_id,
            departmentName: campusDepartments.find(department => department.id === course?.department_id)?.name,
            teacherId: teachers.get(entry.courseId) ?? null,
            enrolledDepartmentIds: audience!.courseDepartments.get(entry.courseId) || [],
            status: publication?.published ? 'published' : 'draft' }
        })
        const conflicts = (manual.report?.remaining || []).map((item: any) => ({ ...item,
          reason: `${item.periods} ${item.sessionType} period(s) remain unscheduled.`,
          enrolledDepartmentIds: audience!.courseDepartments.get(item.courseId) || [], conflictingStudentCount: 0 }))
        return { academicYear, semester, publication, departments: campusDepartments, manualDraft: true,
          manualMode: manual.mode, overrideReason: manual.reason, violations: manual.report?.violations || [],
          unscheduledPeriods: manual.report?.unscheduledPeriods || 0,
          entries: departmentId ? entries.filter((entry: any) => belongsToCohort(entry, departmentId)) : entries,
          conflicts: departmentId ? conflicts.filter((entry: any) => belongsToCohort(entry, departmentId)) : conflicts }
      }
      const review = publication?.published ? null : await readReviewDraft(this.supabase.admin, scope.campusId, academicYear, semester)
      if (review) {
        const decorate = <T extends { courseId: string }>(entry: T) => ({ ...entry,
          enrolledDepartmentIds: audience!.courseDepartments.get(entry.courseId) || [] })
        const entries = review.entries.map(decorate)
        const conflicts = review.conflicts.map(decorate)
        return {
          academicYear, semester, departments: campusDepartments, reviewDraft: true,
          publication,
          unscheduledPeriods: review.unscheduledPeriods, diagnostics: review.diagnostics,
          entries: departmentId ? entries.filter((entry: any) => belongsToCohort(entry, departmentId)) : entries,
          conflicts: departmentId ? conflicts.filter((entry: any) => belongsToCohort(entry, departmentId)) : conflicts,
        }
      }
    }

    // Check teacher assigned courses across campuses (supporting visiting cross-campus instruction)
    let teacherAssignedCourseIds: string[] = []
    if (user.role === 'teacher') {
      const { data: assignments } = await this.supabase.admin
        .from('current_teacher_course_assignments')
        .select('course_id')
        .eq('teacher_id', user.userId)
      teacherAssignedCourseIds = (assignments || []).map((a: any) => a.course_id)
    }

    let studentCourseIds: string[] = []
    if (user.role === 'student') {
      const fields = Array.from({ length: 8 }, (_, i) => `slot_${i + 1}_course_id`)
      const registrations = await fetchAllPaginated<any>(this.supabase.admin.from('current_student_registrations')
        .select(fields.join(',')).eq('student_id', user.userId).eq('campus_id', scope.campusId)
        .eq('academic_year', academicYear).eq('semester', semester).order('id'))
      studentCourseIds = [...new Set<string>(registrations.flatMap(row => fields.map(field => row[field]).filter(Boolean)))]
      if (!studentCourseIds.length) return { academicYear, semester, departments: [], entries: [], conflicts: [] }
    }

    let deptsFetchQuery = this.supabase.admin.from('departments').select('id, name, code').order('name')
    if (scope.campusId && campusDeptIds.length > 0) {
      deptsFetchQuery = deptsFetchQuery.in('id', campusDeptIds)
    }
    const { data: allDepartmentsData } = audience ? { data: campusDepartments } : await deptsFetchQuery

    let query = this.supabase.admin
      .from('current_timetable_entries')
      .select(`
        id,
        academic_year,
        semester,
        time_slot_id,
        course_id,
        department_id,
        campus_id,
        teacher_id,
        is_lab_block,
        status,
        session_type,
        time_slots (
          id,
          day_of_week,
          period_number
        ),
        courses (
          id,
          course_code,
          title,
          category,
          credits,
          department_id
        )
      `)
      .eq('academic_year', academicYear)
      .eq('semester', semester)

    if (user.role === 'teaching_staff') query = query.eq('campus_id', scope.campusId).eq('status', 'published')

    // STUDENTS only see published entries, NEVER drafts or generated unreviewed schedules
    if (user.role === 'student') {
      query = query.eq('status', 'published').eq('campus_id', scope.campusId).in('course_id', studentCourseIds)
    }

    // Apply strict server-derived department / assignment scoping (R05, R06)
    if (user.role === 'student') {
      // Enrollment, rather than catalogue ownership, determines a student's courses.
    } else if (user.role === 'teacher') {
      if (teacherAssignedCourseIds.length === 0) {
        return {
          academicYear,
          semester,
          departments: allDepartmentsData || [],
          entries: [],
          conflicts: [],
        }
      }
      query = query.in('course_id', teacherAssignedCourseIds)
      if (departmentId) {
        query = query.eq('department_id', departmentId)
      }
    } else if (departmentId && !audience) {
      query = query.eq('department_id', departmentId)
    } else if (user.role === 'hod' && user.department_id) {
      query = query.eq('department_id', user.department_id)
    } else if (scope.campusId) {
      if (campusDeptIds.length > 0) {
        query = query.or(`campus_id.eq.${scope.campusId},and(campus_id.is.null,department_id.in.(${campusDeptIds.join(',')}))`)
      } else {
        query = query.eq('campus_id', scope.campusId)
      }
    } else if (!scope.isUniversityScope) {
      return {
        academicYear,
        semester,
        departments: allDepartmentsData || [],
        entries: [],
        conflicts: [],
      }
    }

    const entries = await fetchAllPaginated<any>(query.order('id'))

    const formattedEntries = (entries || []).map((entry: any) => ({
      id: entry.id,
      day: entry.time_slots?.day_of_week,
      period: entry.time_slots?.period_number,
      slotId: entry.time_slot_id,
      departmentId: entry.department_id,
      campusId: entry.campus_id,
      teacherId: entry.teacher_id,
      courseId: entry.courses?.id,
      courseCode: entry.courses?.course_code,
      courseName: entry.courses?.title,
      category: entry.courses?.category,
      credits: entry.courses?.credits,
      isLabBlock: entry.is_lab_block,
      sessionType: entry.session_type,
      status: entry.status,
      ...(audience ? { enrolledDepartmentIds: audience.courseDepartments.get(entry.course_id) || [] } : {}),
    }))

    // STUDENTS never receive conflict rows!
    if (user.role === 'student') {
      return {
        academicYear,
        semester,
        departments: allDepartmentsData || [],
        entries: formattedEntries,
        conflicts: [],
      }
    }

    // Query unresolved conflicts for this academic year & semester
    let conflictQuery = this.supabase.admin
      .from('timetable_conflicts')
      .select(`
        id,
        course_id,
        blocking_course_id,
        reason,
        conflicting_student_count,
        courses:course_id (
          id,
          course_code,
          title,
          category,
          department_id,
          departments (
            id,
            name,
            code
          )
        )
      `)
      .eq('academic_year', academicYear)
      .eq('semester', semester)
      .eq('resolved', false)

    const { data: rawConflicts, error: conflictErr } = await conflictQuery
    if (conflictErr) {
      this.serverLogger.warn('[Timetable getEntries conflictQuery error]')
    }

    let formattedConflicts = (rawConflicts || []).map((c: any) => ({
      id: c.id,
      courseId: c.course_id,
      courseCode: c.courses?.course_code,
      courseName: c.courses?.title || 'Unknown Course',
      category: c.courses?.category,
      departmentId: c.courses?.department_id,
      departmentName: c.courses?.departments?.name,
      departmentCode: c.courses?.departments?.code,
      reason: c.reason,
      conflictingStudentCount: c.conflicting_student_count || 0,
      ...(audience ? { enrolledDepartmentIds: audience.courseDepartments.get(c.course_id) || [] } : {}),
    }))

    if (scope.campusId && campusDeptIds.length > 0) {
      formattedConflicts = formattedConflicts.filter(
        (c: any) => !c.departmentId || campusDeptIds.includes(c.departmentId),
      )
    }

    if (departmentId) {
      formattedConflicts = formattedConflicts.filter((c: any) => audience ? belongsToCohort(c, departmentId) : c.departmentId === departmentId)
    }

    // Published manual timetables use real delivery IDs and current HOD-assigned
    // teachers. The publication's recorded exceptions remain visible separately.
    if (manual) {
      formattedConflicts = (manual.report?.remaining || []).map((item: any) => ({ ...item,
        reason: `${item.periods} ${item.sessionType} period(s) remain unscheduled.`,
        enrolledDepartmentIds: audience?.courseDepartments.get(item.courseId) || [], conflictingStudentCount: 0 }))
      if (departmentId) formattedConflicts = formattedConflicts.filter((entry: any) => belongsToCohort(entry, departmentId))
    }

    return {
      academicYear,
      semester,
      publication,
      ...(manual ? { manualDraft: true, manualMode: manual.mode, overrideReason: manual.reason,
        violations: manual.report?.violations || [], unscheduledPeriods: manual.report?.unscheduledPeriods || 0 } : {}),
      departments: allDepartmentsData || [],
      entries: audience && departmentId ? formattedEntries.filter(entry => belongsToCohort(entry, departmentId)) : formattedEntries,
      conflicts: formattedConflicts,
    }
  }

  // ──────────────── Generate (F33, F41, F42) ────────────────
  async generate(academicYear: number, semester: number, dynamicConstraints: any[] | undefined, user: AuthUser, rules?: unknown) {
    if (!user.campus_id) throw new BadRequestException('An explicit campus is required for generation')
    if ((await this.publicationState(user.campus_id, academicYear, semester, user.term_version)).finalized) {
      throw new ConflictException('This timetable is already published. Generation is locked for this campus, academic year and semester.')
    }
    const parsedRules = rules === undefined ? undefined : z.array(RuleDefinitionSchema).min(1).max(100).safeParse(rules)
    if (parsedRules && !parsedRules.success) throw new BadRequestException(parsedRules.error.issues[0].message)
    const effectiveRules = parsedRules?.success ? parsedRules.data : this.fileConstraintStore.getEffectiveConstraints(user.campus_id, semester).rules
    if (dynamicConstraints?.some(rule => !rule.typedRule)) throw new BadRequestException('Use structured scheduling rules; free-text rules cannot be enforced')
    let settingsQuery = this.supabase.admin
      .from('campus_settings')
      .select('deadline, academic_year')

    if (user.campus_id) {
      settingsQuery = settingsQuery.eq('campus_id', user.campus_id)
    }

    const { data: campusSettings } = await settingsQuery.maybeSingle()

    // Guard F41: Closed registration window precondition
    if (campusSettings?.deadline) {
      const deadline = new Date(campusSettings.deadline)
      if (new Date() < deadline) {
        throw new BadRequestException(
          `Registration window is still open until ${deadline.toLocaleString('en-IN')}. Please close registrations before generating timetable (F41).`,
        )
      }
    } else {
      throw new BadRequestException(
        'Campus registration window deadline is not configured. Registrations must be closed before generation (F41).',
      )
    }

    return enqueueReviewJob(this.supabase.admin, 'timetable', user, academicYear, semester, {
      dynamicConstraints: dynamicConstraints || [], ...(effectiveRules ? { rules: effectiveRules } : {}),
    })
  }

  // ──────────────── Teacher Substitution (F33, F37, R08) ────────────────
  async substituteTeacher(entryId: string, newTeacherId: string | null, user: AuthUser) {
    const result = await mutateTeacherAssignments(this.supabase, user, {
      p_actor_id: user.userId, p_operation: 'substitute', p_entry_id: entryId, p_teacher_id: newTeacherId || null,
    })
    await this.auditLogger.log({ eventType: AuditEvents.TIMETABLE_GENERATED, userId: user.userId, userRole: user.role,
      action: `assigned teacher ${newTeacherId || 'none'} to timetable entry ${entryId}`,
      resourceType: 'timetable', resourceId: entryId, status: 'success', metadata: { entryId, newTeacherId } })
    return { ...result, message: 'Teacher assignment saved successfully' }
  }

  // ──────────────── Job Status ────────────────
  async getJobStatus(academicYear: number, semester: number, user: AuthUser) {
    // Database term scope is authoritative; cached jobs may belong to a concluded term.
    let query = this.supabase.admin
      .from('current_system_logs')
      .select('id, status, progress, error_message, created_at')
      .eq('log_type', 'timetable_job')
      .eq('academic_year', academicYear)
      .eq('semester', semester)
      .order('created_at', { ascending: false })
      .limit(1)

    if (user.campus_id) {
      query = query.eq('campus_id', user.campus_id)
    }

    const { data: job } = await query.maybeSingle()

    if (!job) {
      return { status: 'idle', progress: 0, jobId: null }
    }

    return {
      status: job.status,
      progress: job.progress,
      jobId: job.id,
      errorMessage: job.error_message,
    }
  }

  async progress(academicYear: number, semester: number, jobId: string, user: AuthUser, req: Request, res: Response) {
    if (user.role !== 'campus_director' || !user.campus_id || !Number.isInteger(user.term_version)) throw new ForbiddenException('A campus director is required')
    const current = await this.getJobStatus(academicYear, semester, user)
    if (current.jobId !== jobId) throw new ForbiddenException('This job is outside the current campus term')
    const redis = getRedisClient()
    res.setHeader('Content-Type', 'text/event-stream')
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('X-Accel-Buffering', 'no')
    res.flushHeaders()
    if (!process.env.UPSTASH_REDIS_REST_URL || !process.env.UPSTASH_REDIS_REST_TOKEN) {
      res.end(`data: ${JSON.stringify({ status: 'unavailable', message: 'Live progress is unavailable. Use Refresh to check the job.' })}\n\n`)
      return
    }
    let closed = false, pending = false, previous = ''
    const send = (value: unknown) => { if (!closed) res.write(`data: ${JSON.stringify(value)}\n\n`) }
    const stop = () => { if (closed) return; closed = true; clearInterval(timer); clearTimeout(timeout); res.end() }
    const tick = async () => {
      if (closed || pending) return
      pending = true
      try {
        const raw = await redis.get(timetableProgressKey(user.campus_id!, user.term_version!, jobId))
        const value = typeof raw === 'string' ? JSON.parse(raw) : raw
        if (value && typeof value === 'object' && (value as any).jobId === jobId) {
          const serialized = JSON.stringify(value)
          if (serialized !== previous) { previous = serialized; send(value) }
          if (['completed', 'failed'].includes((value as any).status)) stop()
        } else if (['completed', 'failed'].includes(current.status)) { send(current); stop() }
        else res.write(': waiting\n\n')
      } catch { send({ status: 'unavailable', message: 'Progress disconnected. Use Refresh to check the job.' }); stop() }
      finally { pending = false }
    }
    const timer = setInterval(() => void tick(), 1000)
    let expires = Date.now() + 10 * 60 * 1000
    try { expires = Math.min(expires, JSON.parse(Buffer.from(user.token!.split('.')[1], 'base64url').toString()).exp * 1000) } catch {}
    const timeout = setTimeout(stop, Math.max(1, expires - Date.now()))
    res.on('close', stop)
    void tick()
  }

  // ──────────────── Publish ────────────────
  async publish(academicYear: number, semester: number, user: AuthUser, force = false) {
    if (!user.campus_id) throw new BadRequestException('Select an explicit campus before publication')
    if (await readManualDraft(this.supabase.admin, user.campus_id, academicYear, semester)) {
      throw new UnprocessableEntityException('Review and publish this timetable from the manual editor.')
    }
    if (await readReviewDraft(this.supabase.admin, user.campus_id, academicYear, semester)) {
      throw new UnprocessableEntityException('This review draft has unscheduled sessions. Resolve them and generate a complete verified timetable before publication.')
    }
    const { data, error } = await termOperation(this.supabase.admin, user, 'publish_timetable_cohort', {
      p_campus_id: user.campus_id, p_academic_year: academicYear, p_semester: semester,
    })
    if (error) throw new BadRequestException(`Publication rejected: ${error.message}`)
    if (data?.success !== true || !Number.isInteger(data.published_count) || data.published_count < 1) {
      throw new InternalServerErrorException('Publication did not commit any timetable sessions.')
    }
    const { count, error: verificationError } = await this.supabase.admin.from('current_timetable_entries')
      .select('id', { count: 'exact', head: true }).eq('campus_id', user.campus_id)
      .eq('academic_year', academicYear).eq('semester', semester).eq('status', 'published')
    if (verificationError || count !== data.published_count) {
      throw new InternalServerErrorException('Publication could not be verified: the saved sessions are still drafts or do not match the reported count. Apply the timetable publication repair migration, then retry.')
    }
    const nowIso = data.published_at
    const publishedCount = data.published_count

    await this.auditLogger.log({
      eventType: AuditEvents.TIMETABLE_PUBLISHED,
      userId: user.userId,
      userRole: user.role,
      action: `published timetable for ${academicYear} sem ${semester}`,
      resourceType: 'timetable',
      status: 'success',
      metadata: { academicYear, semester, publishedCount: publishedCount, forced: force },
    })

    return {
      success: true,
      message: 'Timetable published successfully',
      publishedCount: publishedCount,
      publishedAt: nowIso,
    }
  }
}
