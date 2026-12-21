import { isValidRegisterNumber, normalizeRegisterNumber, registerNumberErrorMessage } from '@fyimp/contracts'
import { AccountPasswordService } from '../../core/security/account-password.service'
import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common'
import { DataCacheService } from '../../core/cache/data-cache.service'
import { SupabaseService } from '../../core/database/supabase.service'
import { AuditLoggerService } from '../../core/logging/audit-logger.service'
import { AuthUser } from '../../core/auth/types'
import { ProfilePhotoService } from './profile-photo.service'
import { resolveProfilePhotoState } from './profile-photo-eligibility'
import { resolveRegisterNumberState } from './register-number.util'

@Injectable()
export class StudentService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly passwords: AccountPasswordService,
    @Optional() private readonly profilePhoto?: ProfilePhotoService,
    @Optional() private readonly auditLogger?: AuditLoggerService,
    @Optional() private readonly cache?: DataCacheService,
  ) {}

  async getDashboardSummary(user: AuthUser) {
    const loadSettings = (campusId: string) => user.verifiedCampusSettings && campusId === user.campus_id
      ? Promise.resolve({ data: user.verifiedCampusSettings, error: null }) : this.supabase.admin.from('campus_settings')
      .select('deadline, min_credits, max_credits, academic_year').eq('campus_id', campusId).maybeSingle()
    const [studentResult, verifiedSettings] = await Promise.all([
      this.supabase.admin
      .from('students')
      .select(`
        campus_id,
        department_id,
        full_name,
        register_number,
        current_semester,
        academic_year_joined,
        must_change_password,
        profile_photo_path,
        profile_photo_updated_at,
        departments (name, code),
        campuses (name)
      `)
      .eq('id', user.userId)
      .single(),
      user.campus_id ? loadSettings(user.campus_id) : Promise.resolve(null),
    ])
    const { data: student, error } = studentResult

    if (error || !student) {
      throw new NotFoundException('Student record not found')
    }

    const effectiveCampusId = student.campus_id || user.campus_id

    const settingsResult = verifiedSettings && effectiveCampusId === user.campus_id
      ? verifiedSettings
      : effectiveCampusId ? await loadSettings(effectiveCampusId) : { data: null, error: null }
    if (settingsResult.error) throw new ServiceUnavailableException('Campus settings are temporarily unavailable. Please retry.')
    const settings = settingsResult.data

    const academicYear = settings?.academic_year || null

    let regQuery = this.supabase.admin
      .from('current_student_registrations')
      .select(`
        id,
        total_credits,
        slot_1_course_id,
        slot_2_course_id,
        slot_3_course_id,
        slot_4_course_id,
        slot_5_course_id,
        slot_6_course_id,
        slot_7_course_id,
        slot_8_course_id,
        allocation_metadata,
        selections
      `)
      .eq('student_id', user.userId)
      .eq('semester', student.current_semester)

    if (academicYear) {
      regQuery = regQuery.eq('academic_year', academicYear)
    }

    let prefQuery = this.supabase.admin
      .from('registration_preferences')
      .select('id, preferences, submitted_at')
      .eq('student_id', user.userId)
      .eq('semester', student.current_semester)

    if (academicYear) {
      prefQuery = prefQuery.eq('academic_year', academicYear)
    }

    let allocRunPromise: Promise<any> = Promise.resolve({ data: null, error: null })
    if (effectiveCampusId) {
      let allocQuery = this.supabase.admin
        .from('current_system_logs')
        .select('id, status, completed_at')
        .eq('log_type', 'allocation_run')
        .eq('campus_id', effectiveCampusId)
        .eq('semester', student.current_semester)
        .eq('status', 'completed')
      if (academicYear) {
        allocQuery = allocQuery.eq('academic_year', academicYear)
      }
      allocRunPromise = Promise.resolve(
        allocQuery
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      )
    }

    const [regResWith8, prefRes, allocRunRes] = await Promise.all([
      regQuery.maybeSingle(),
      prefQuery.maybeSingle(),
      allocRunPromise,
    ])

    let reg: any = regResWith8.data
    if (regResWith8.error && (regResWith8.error.message?.includes('slot_7_course_id') || regResWith8.error.message?.includes('slot_8_course_id'))) {
      let fallbackQuery = this.supabase.admin
        .from('current_student_registrations')
        .select(`
          id,
          total_credits,
          slot_1_course_id,
          slot_2_course_id,
          slot_3_course_id,
          slot_4_course_id,
          slot_5_course_id,
          slot_6_course_id,
          allocation_metadata,
          selections
        `)
        .eq('student_id', user.userId)
        .eq('semester', student.current_semester)

      if (academicYear) {
        fallbackQuery = fallbackQuery.eq('academic_year', academicYear)
      }
      const { data: fallbackReg } = await fallbackQuery.maybeSingle()
      reg = fallbackReg
    }

    const pref = prefRes.data
    const allocationCompleted = !!allocRunRes?.data
    const hasRegistration =
      !!reg &&
      [1, 2, 3, 4, 5, 6, 7, 8].some((s) => !!(reg as any)[`slot_${s}_course_id`])

    const deadline = settings?.deadline ? new Date(settings.deadline) : null
    const now = new Date()
    const isOpen = student.current_semester <= 10 && deadline ? now < deadline : false
    const msRemaining = deadline && isOpen ? deadline.getTime() - now.getTime() : null
    const hoursRemaining = msRemaining !== null ? Math.max(0, Math.floor(msRemaining / (1000 * 60 * 60))) : null
    const isClosingSoon = isOpen && hoursRemaining !== null && hoursRemaining <= 24

    const registrationWindow = {
      isOpen,
      deadline: settings?.deadline || null,
      isClosingSoon,
      hoursRemaining,
      academicYear: settings?.academic_year || null,
      minCredits: settings?.min_credits ?? 20,
      maxCredits: settings?.max_credits ?? 24,
    }

    const dept = (student as any).departments
    const departmentName = (Array.isArray(dept) ? dept[0]?.name : dept?.name) ?? 'Unknown'
    const departmentCode = (Array.isArray(dept) ? dept[0]?.code : dept?.code) ?? ''
    const photoState = resolveProfilePhotoState({
      role: 'student',
      departmentCode,
      departmentName,
      currentSemester: student.current_semester,
      profilePhotoPath: (student as any).profile_photo_path,
    })
    const photoUrl = photoState.eligible && (student as any).profile_photo_path && this.profilePhoto
      ? await this.profilePhoto.createSignedPhotoUrl(user.userId, (student as any).profile_photo_path)
      : null

    const registerNumberState = resolveRegisterNumberState({
      role: 'student',
      currentSemester: student.current_semester,
      registerNumber: (student as any).register_number,
      departmentCode,
      academicYearJoined: student.academic_year_joined,
    })

    const studentInfo = {
      id: user.userId,
      full_name: student.full_name ?? '',
      register_number: (student as any).register_number ?? '',
      current_semester: student.current_semester ?? 1,
      academic_year_joined: student.academic_year_joined ?? '—',
      department_name: departmentName,
      department_code: departmentCode,
      campus_name: (student.campuses as any)?.name ?? 'Unknown',
    }

    // Resolve enrolled / allocated courses
    const enrolledCourses: any[] = []
    let totalRegisteredCredits = 0

    if (reg || pref) {
      const courseIdsToFetch = new Set<string>()
      const slotCourseMap = new Map<number, { courseId: string; status: string; isConfirmed: boolean }>()

      const meta = {
        ...(typeof reg?.allocation_metadata === 'object' && reg?.allocation_metadata ? reg.allocation_metadata : {}),
      }

      // Reconstruct preferences map
      const prefs: Record<string, { course_id: string; rank: number }[]> = {}
      if (pref?.preferences) {
        if (Array.isArray(pref.preferences)) {
          for (const item of pref.preferences) {
            prefs[`slot_${item.slot}`] = item.choices || []
          }
        } else if (typeof pref.preferences === 'object') {
          Object.assign(prefs, pref.preferences)
        }
      }

      for (let s = 1; s <= 8; s++) {
        const slotKey = `slot_${s}`
        const cid = (reg as any)?.[`${slotKey}_course_id`]
        const slotMeta = meta[slotKey]
        const slotPrefs = prefs[slotKey]

        if (cid) {
          courseIdsToFetch.add(cid)
          let statusText = 'Confirmed Enrolled'
          if (slotMeta?.allocated_by === 'fixed') statusText = 'Core Fixed'
          else if (slotMeta?.allocated_by?.startsWith('rank_')) statusText = `Allocated by Algorithm (${slotMeta.allocated_by.replace('_', ' ')})`
          else if (slotMeta?.allocated_by === 'algorithm') statusText = 'Allocated by Algorithm'
          else if (slotMeta?.allocated_by === 'hod') statusText = 'Allocated by HOD'

          slotCourseMap.set(s, { courseId: cid, status: statusText, isConfirmed: true })
        } else if (Array.isArray(slotPrefs) && slotPrefs.length > 0) {
          const rank1Id = slotPrefs.find((p: any) => p.rank === 1)?.course_id
          if (rank1Id) {
            courseIdsToFetch.add(rank1Id)
            const isUnallocated = slotMeta?.allocated_by === 'unallocated'
            const statusText = isUnallocated
              ? 'Unallocated (Pending HOD Resolution)'
              : 'Preference Choice 1 (Pending)'
            slotCourseMap.set(s, { courseId: rank1Id, status: statusText, isConfirmed: false })
          }
        }
      }

      if (courseIdsToFetch.size > 0) {
        const { data: courses } = await this.supabase.admin
          .from('courses')
          .select(`
            id,
            course_code,
            title,
            credits,
            category,
            department_id,
            departments ( name )
          `)
          .in('id', Array.from(courseIdsToFetch))

        const courseDetailsMap = new Map((courses || []).map((c: any) => [c.id, c]))

        for (const [slotNum, slotInfo] of slotCourseMap.entries()) {
          const c = courseDetailsMap.get(slotInfo.courseId)
          if (c) {
            const cr = Number(c.credits) || 0
            if (slotInfo.isConfirmed) totalRegisteredCredits += cr
            enrolledCourses.push({
              slotNumber: slotNum,
              id: c.id,
              courseCode: c.course_code,
              title: c.title,
              credits: cr,
              category: c.category || 'General',
              departmentName: (c.departments as any)?.name || 'General',
              status: slotInfo.status,
              isConfirmed: slotInfo.isConfirmed,
            })
          }
        }

        enrolledCourses.sort((a, b) => a.slotNumber - b.slotNumber)
      }
    }

    return {
      studentInfo,
      hasSubmission: !!reg || !!pref,
      hasRegistration,
      allocationCompleted,
      must_change_password: student.must_change_password,
      profile_photo: {
        ...photoState,
        photoUrl,
        updatedAt: photoState.eligible ? ((student as any).profile_photo_updated_at ?? null) : null,
      },
      register_number: registerNumberState,
      enrolledCourses,
      totalRegisteredCredits,
      registrationWindow,
    }
  }

  async getRegisterNumberStatus(user: AuthUser) {
    const { data: student, error } = await this.supabase.admin
      .from('students')
      .select('id, register_number, current_semester, academic_year_joined, departments(code, name)')
      .eq('id', user.userId)
      .maybeSingle()
    if (error || !student) throw new NotFoundException('Student record not found')
    const dept = (student as any).departments
    const departmentCode = Array.isArray(dept) ? dept[0]?.code : dept?.code
    return resolveRegisterNumberState({
      role: 'student',
      currentSemester: student.current_semester,
      registerNumber: student.register_number,
      departmentCode,
      academicYearJoined: student.academic_year_joined,
    })
  }

  async updateRegisterNumber(rawValue: string, user: AuthUser, ipAddress?: string) {
    const { data: student, error: fetchError } = await this.supabase.admin
      .from('students')
      .select('id, register_number, current_semester, academic_year_joined, campus_id, department_id, departments(code, name)')
      .eq('id', user.userId)
      .maybeSingle()
    if (fetchError || !student) throw new NotFoundException('Student record not found')

    const dept = (student as any).departments
    const departmentCode = Array.isArray(dept) ? dept[0]?.code : dept?.code
    const normalized = normalizeRegisterNumber(rawValue)
    if (!isValidRegisterNumber(normalized, departmentCode, student.academic_year_joined)) {
      throw new BadRequestException(registerNumberErrorMessage(departmentCode, student.academic_year_joined))
    }

    const { data: conflict } = await this.supabase.admin
      .from('students')
      .select('id')
      .ilike('register_number', normalized)
      .neq('id', user.userId)
      .maybeSingle()
    if (conflict) {
      throw new ConflictException('That register number is already assigned to another student.')
    }

    const previous = student.register_number
    const { error: updateError } = await this.supabase.admin
      .from('students')
      .update({ register_number: normalized })
      .eq('id', user.userId)
    if (updateError) {
      if (updateError.code === '23505') {
        throw new ConflictException('That register number is already assigned to another student.')
      }
      throw new InternalServerErrorException('Could not update register number.')
    }

    await this.cache?.invalidate(['people', 'enrollment', 'assignments', 'timetable'])
    await this.auditLogger?.log({
      eventType: 'student_register_number_updated',
      userId: user.userId,
      userRole: user.role,
      action: 'student updated register number',
      resourceType: 'student',
      resourceId: user.userId,
      status: 'success',
      metadata: {
        previous_register_number: previous,
        register_number: normalized,
        current_semester: student.current_semester,
        ip_address: ipAddress ?? 'unknown',
      },
    })

    const state = resolveRegisterNumberState({
      role: 'student',
      currentSemester: student.current_semester,
      registerNumber: normalized,
      departmentCode,
      academicYearJoined: student.academic_year_joined,
    })
    return { success: true, message: 'Register number updated successfully.', register_number: state }
  }

  changePassword(currentPassword: string, newPassword: string, user: AuthUser) {
    return this.passwords.changePassword(currentPassword, newPassword, user)
  }
}
