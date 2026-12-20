import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Header,
  HttpCode, InternalServerErrorException, Param, ParseUUIDPipe, Post, UseGuards,
} from '@nestjs/common'
import { z } from 'zod'
import { CurrentUser } from '../../core/auth/decorators/current-user.decorator'
import { Roles } from '../../core/auth/decorators/roles.decorator'
import { AuthGuard } from '../../core/auth/guards/auth.guard'
import { RolesGuard } from '../../core/auth/guards/roles.guard'
import { AuthUser } from '../../core/auth/types'
import { readContext } from '../../core/cache/read-context'
import { fetchAllPaginated, fetchByIdChunks } from '../../core/database/pagination.util'
import { SupabaseService } from '../../core/database/supabase.service'
import { AuditLoggerService } from '../../core/logging/audit-logger.service'
import { FacultyService } from './faculty.service'
import { calculateSheet, Component, Mark, points, rulesSchema, selectComponents } from './assessment-selection'

const command = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('load') }),
  z.strictObject({ action: z.literal('create'), name: z.string().trim().min(1).max(100),
    type: z.string().trim().min(1).max(60), maximum_marks: points.positive() }),
  z.strictObject({ action: z.literal('save'), component_id: z.uuid(),
    marks: z.array(z.strictObject({ student_id: z.uuid(), marks_obtained: points })).min(1) }),
  z.strictObject({ action: z.literal('generate'), groups: rulesSchema }),
])

@Controller('api/assessments')
@UseGuards(AuthGuard, RolesGuard)
@Roles('teacher')
export class AssessmentController {
  constructor(private readonly faculty: FacultyService, private readonly db: SupabaseService,
    private readonly audit: AuditLoggerService) {}

  private async snapshot(course: string, delivery: string, user: AuthUser) {
    const { scope, roster } = await this.faculty.getRosterContext(course, user, delivery, true)
    const components = await fetchAllPaginated<Component>(this.db.admin.from('assessment_components')
      .select('id,name,type,maximum_marks').match(scope).order('name').order('id'))
    const enrolled = new Set(roster.students.map(s => s.id))
    const marks = await fetchByIdChunks<Mark>(components.map(c => c.id), ids =>
      this.db.admin.from('assessment_marks').select('component_id,student_id,marks_obtained')
        .eq('course_id', course).in('component_id', ids).order('component_id').order('student_id'))
    return { scope, students: roster.students, components, marks: marks.filter(m => enrolled.has(m.student_id)) }
  }

  @Post(':course/:delivery')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  async run(@Param('course', ParseUUIDPipe) course: string, @Param('delivery', ParseUUIDPipe) delivery: string,
    @CurrentUser() user: AuthUser, @Body() body: unknown) {
    if (user.role !== 'teacher') throw new ForbiddenException()
    const parsed = command.safeParse(body)
    if (!parsed.success) throw new BadRequestException('Check component details, marks and selection rules.')
    const input = parsed.data
    const log = (status: 'success' | 'failure', count?: number) => this.audit.log({
      eventType: 'assessment_' + input.action, action: input.action, resourceType: 'assessment',
      resourceId: course, userId: user.userId, userRole: user.role, status,
      metadata: { course_id: course, delivery_id: delivery, student_count: count },
    })
    try {
      if (input.action === 'create' || input.action === 'save') {
        const { data, error } = await this.db.admin.rpc('write_assessment', {
          p_actor: user.userId, p_course: course, p_delivery: delivery, p_input: input,
        })
        if (error?.code === 'P4030') throw new ForbiddenException('You are no longer assigned to this course.')
        if (error?.code === '23505') throw new ConflictException('Choose a unique component name.')
        if (error?.code === 'P4090') throw new ConflictException('Roster changed. Reopen assessments.')
        if (error && ['22023', '23514', '21000'].includes(error.code)) {
          throw new BadRequestException('Check the component, student IDs and mark limits.')
        }
        if (error || !data) throw new InternalServerErrorException()
        await log('success', data.saved)
        return data
      }
      const before = await this.snapshot(course, delivery, user)
      if (input.action === 'load') return before
      const selections = await selectComponents(before.students, before.components, before.marks, input.groups)
      // The request cache otherwise reuses completed database reads across the AI call.
      readContext.getStore()?.pending.clear()
      const after = await this.snapshot(course, delivery, user)
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        throw new ConflictException('The roster or marks changed. Reopen assessments and generate again.')
      }
      const results = calculateSheet(selections, after.components, after.marks)
      await log('success', results.length)
      return { results }
    } catch (error) {
      await log('failure')
      throw error
    }
  }
}
