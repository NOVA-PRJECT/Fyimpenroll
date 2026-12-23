import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common'
import { z } from 'zod'
import { SupabaseService } from '../../core/database/supabase.service'
import { formatSafeError } from '../../core/logging/safe-error'
import { AuthUser } from '../../core/auth/types'
import { getBlueprintPathways, getStudentSlotDefinition, isCourseEligibleForSlot } from '../../core/utils/slotRules'
import {
  PastRegistrationState,
  isPastRegistrationsEnabled,
  resolvePastRegistrationState,
} from './past-registration-state'

export const SubmitPastRegistrationSchema = z.object({
  semester: z.number().int().min(1).max(9),
  pathway_id: z.string().trim().min(1).max(128),
  slots: z.record(z.string().regex(/^slot_[1-8]$/), z.string().uuid()),
  note: z.string().trim().max(500).optional().default(''),
  confirmed: z.literal(true, {
    error: 'Please confirm your selected papers before submitting.',
  }),
}).strict()

export interface ResolvedSlot {
  slot: number
  name: string
  rule: string
  target: string
  required: boolean
  courses: Array<{
    id: string
    course_code: string
    title: string
    credits: number
    category: string
    department_name: string
  }>
}

@Injectable()
export class PastRegistrationsService {
  private readonly logger = new Logger(PastRegistrationsService.name)
  private readonly inFlight = new Set<string>()

  constructor(private readonly supabase: SupabaseService) {}

  private assertEnabled() {
    if (!isPastRegistrationsEnabled()) {
      throw new ForbiddenException('Past semester registration collection is not currently active.')
    }
  }

  private async loadStudentProfile(userId: string) {
    const { data, error } = await this.supabase.admin
      .from('students')
      .select('id, full_name, register_number, current_semester, academic_year_joined, department_id, campus_id, departments(name, code), campuses(name)')
      .eq('id', userId)
      .maybeSingle()
    if (error) throw new InternalServerErrorException('Could not load student profile.')
    if (!data) throw new NotFoundException('Student profile not found.')
    return data as any
  }

  private async loadBlueprintForSemester(departmentId: string, semester: number) {
    const [blueprintRes, deptsRes, coursesRes] = await Promise.all([
      this.supabase.admin
        .from('semester_blueprints')
        .select('*')
        .eq('department_id', departmentId)
        .eq('semester', semester)
        .maybeSingle(),
      this.supabase.admin.from('departments').select('id, name, code'),
      this.supabase.admin
        .from('courses')
        .select('id, course_code, title, credits, category, semester, department_id')
        .eq('semester', semester)
        .order('course_code', { ascending: true }),
    ])

    if (blueprintRes.error || deptsRes.error || coursesRes.error) {
      throw new InternalServerErrorException('Could not load semester curriculum options.')
    }
    if (!blueprintRes.data) {
      throw new NotFoundException(`No blueprint is configured for Semester ${semester}.`)
    }
    const pathways = getBlueprintPathways(blueprintRes.data)
    if (!pathways.length) {
      throw new NotFoundException(`No pathways are configured for Semester ${semester}.`)
    }

    const departments = deptsRes.data || []
    const deptMap = new Map<string, string>()
    const deptNames = new Map<string, string>()
    for (const d of departments as any[]) {
      deptNames.set(d.id, d.name || '')
      if (d.code) {
        deptMap.set(d.code, d.id)
        deptMap.set(String(d.code).toUpperCase(), d.id)
        deptMap.set(String(d.code).toLowerCase(), d.id)
      }
      if (d.id) deptMap.set(d.id, d.id)
    }

    const courses = (coursesRes.data || []) as any[]
    const courseById = new Map<string, any>(courses.map(c => [c.id, c]))

    const resolvedPathways = pathways.map((pathway: any, index: number) => {
      const id = String(pathway.id || `pathway_${index + 1}`)
      const name = String(pathway.name || `Pathway ${index + 1}`)
      const slots: ResolvedSlot[] = []
      for (let slotNum = 1; slotNum <= 8; slotNum++) {
        const def = getStudentSlotDefinition(pathway, slotNum, departmentId)
        if (!def?.rule) continue
        const target = String(def.target ?? '')
        const slotName = String(def.name || `Paper ${slotNum}`)
        const required = slotNum <= 6 && def.required !== false && def.is_required !== false
        const eligible = courses
          .filter(c => isCourseEligibleForSlot(c, def.rule, target, departmentId, deptMap, semester, slotName))
          .map(c => ({
            id: c.id,
            course_code: c.course_code,
            title: c.title,
            credits: Number(c.credits) || 0,
            category: c.category,
            department_name: deptNames.get(c.department_id) || '',
          }))
        slots.push({ slot: slotNum, name: slotName, rule: def.rule, target, required, courses: eligible })
      }
      return { id, name, slots }
    })

    return { resolvedPathways, courseById }
  }

  async getStatus(user: AuthUser): Promise<PastRegistrationState> {
    if (!isPastRegistrationsEnabled()) {
      return { enabled: false, required: false, missing_semesters: [], completed_semesters: [] }
    }
    const student = await this.loadStudentProfile(user.userId)
    return resolvePastRegistrationState(this.supabase.admin, {
      role: user.role,
      userId: user.userId,
      departmentId: student.department_id,
      currentSemester: student.current_semester,
      enabled: true,
    })
  }

  async getBlueprint(semester: number, user: AuthUser) {
    this.assertEnabled()
    if (!Number.isInteger(semester) || semester < 1 || semester > 9) {
      throw new BadRequestException('Select a valid previous semester (1–9).')
    }
    const student = await this.loadStudentProfile(user.userId)
    const state = await resolvePastRegistrationState(this.supabase.admin, {
      role: user.role,
      userId: user.userId,
      departmentId: student.department_id,
      currentSemester: student.current_semester,
      enabled: true,
    })
    if (!state.missing_semesters.includes(semester)) {
      throw new ConflictException(`Semester ${semester} does not require past registration submission.`)
    }
    const { resolvedPathways } = await this.loadBlueprintForSemester(student.department_id, semester)
    const dept = Array.isArray(student.departments) ? student.departments[0] : student.departments
    const campus = Array.isArray(student.campuses) ? student.campuses[0] : student.campuses
    return {
      semester,
      department_name: dept?.name || '',
      campus_name: campus?.name || '',
      current_semester: student.current_semester,
      joining_year: student.academic_year_joined ?? null,
      register_number: student.register_number || '',
      pathways: resolvedPathways,
      missing_semesters: state.missing_semesters,
    }
  }

  async submit(rawBody: unknown, user: AuthUser) {
    this.assertEnabled()
    const parsed = SubmitPastRegistrationSchema.safeParse(rawBody)
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0].message)
    }
    const input = parsed.data
    const lockKey = `${user.userId}:${input.semester}`
    if (this.inFlight.has(lockKey)) {
      throw new ConflictException('A submission for this semester is already in progress. Please wait.')
    }
    this.inFlight.add(lockKey)
    try {
      const student = await this.loadStudentProfile(user.userId)
      const state = await resolvePastRegistrationState(this.supabase.admin, {
        role: user.role,
        userId: user.userId,
        departmentId: student.department_id,
        currentSemester: student.current_semester,
        enabled: true,
      })
      if (!state.missing_semesters.includes(input.semester)) {
        throw new ConflictException(`Semester ${input.semester} has already been recorded or does not require submission.`)
      }

      const { resolvedPathways, courseById } = await this.loadBlueprintForSemester(student.department_id, input.semester)
      const pathway = resolvedPathways.find(p => p.id === input.pathway_id)
      if (!pathway) {
        throw new BadRequestException('Selected pathway is not valid for this semester blueprint.')
      }

      const allowedSlotNumbers = new Set(pathway.slots.map(s => s.slot))
      for (const slotKey of Object.keys(input.slots)) {
        const slotNum = Number(slotKey.slice(5))
        if (!allowedSlotNumbers.has(slotNum)) {
          throw new BadRequestException(`Slot ${slotNum} is not part of the selected pathway.`)
        }
      }

      const chosenCourseIds = new Set<string>()
      const slotCourses: Record<string, string> = {}
      for (const slotDef of pathway.slots) {
        const slotKey = `slot_${slotDef.slot}`
        const courseId = input.slots[slotKey]
        if (!courseId) {
          if (slotDef.required && !input.note) {
            throw new BadRequestException(`Please select a paper for ${slotDef.name} (or add a note if the old paper is not listed).`)
          }
          continue
        }
        if (chosenCourseIds.has(courseId)) {
          throw new BadRequestException('The same course cannot be selected in multiple slots.')
        }
        const eligibleIds = new Set(slotDef.courses.map(c => c.id))
        if (!eligibleIds.has(courseId)) {
          throw new BadRequestException(`Selected course is not eligible for ${slotDef.name}.`)
        }
        const course = courseById.get(courseId)
        if (!course) {
          throw new BadRequestException(`Selected course for ${slotDef.name} was not found.`)
        }
        chosenCourseIds.add(courseId)
        slotCourses[slotKey] = courseId
      }

      if (chosenCourseIds.size === 0 && !input.note) {
        throw new BadRequestException('Please select at least one paper or explain why in the note field.')
      }

      const { data: saved, error: rpcError } = await this.supabase.admin.rpc('submit_past_student_registration', {
        p_student_id: user.userId,
        p_semester: input.semester,
        p_pathway_id: pathway.id,
        p_slot_courses: slotCourses,
        p_note: input.note,
      })

      if (rpcError) {
        const code = String((rpcError as any).code || '')
        const msg = String((rpcError as any).message || '')
        if (code === 'P4091' || code === '23505' || /already been recorded/i.test(msg)) {
          throw new ConflictException(`Semester ${input.semester} has already been recorded.`)
        }
        if (code === '22023' || code === 'P4090') {
          throw new BadRequestException(msg || 'Invalid past semester registration submission.')
        }
        this.logger.error(`submit_past_student_registration failed: ${formatSafeError(rpcError)}`)
        throw new InternalServerErrorException('Could not save your past semester registration. Please try again.')
      }

      const remaining = state.missing_semesters.filter(sem => sem !== input.semester)
      const completed = [...new Set([...state.completed_semesters, input.semester])].sort((a, b) => a - b)
      return {
        success: true,
        id: (saved as any)?.id ?? null,
        semester: input.semester,
        academic_year: (saved as any)?.academic_year ?? null,
        term_version: (saved as any)?.term_version ?? -1,
        total_credits: (saved as any)?.total_credits ?? 0,
        remaining_semesters: remaining,
        completed_semesters: completed,
      }
    } finally {
      this.inFlight.delete(lockKey)
    }
  }
}
