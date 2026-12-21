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
import { ProfilePhotoService } from '../student/profile-photo.service'
import { calculateSheet, Component, Mark, points, selectComponents } from './assessment-selection'

const component = z.strictObject({
  id: z.uuid(), name: z.string().trim().min(1).max(100), type: z.string().trim().min(1).max(60),
  maximum_marks: points.positive(), revision: z.number().int().nonnegative().nullable(), deleted: z.literal(false),
})
// Converted component scores can include hundredths. Keep the entry mode out of the RPC.
const markIds = { component_id: z.uuid(), student_id: z.uuid() }
const batchMark = z.union([
  z.strictObject({ ...markIds, marks_obtained: points.nullable() }),
  z.strictObject({
    ...markIds, scaled: z.literal(true),
    marks_obtained: z.number().min(0).max(999999).refine(n => Math.round(n * 100) / 100 === n),
  }).transform(({ component_id, student_id, marks_obtained }) => ({ component_id, student_id, marks_obtained })),
])
const batch = z.strictObject({
  action: z.literal('batch'),
  components: z.array(z.union([component, z.strictObject({
    id: z.uuid(), revision: z.number().int().nonnegative(), deleted: z.literal(true),
  })])).refine(rows => new Set(rows.map(c => c.id.toLowerCase())).size === rows.length),
  marks: z.array(batchMark).refine(rows => new Set(rows.map(m => (m.student_id + m.component_id).toLowerCase())).size === rows.length),
})
const command = z.discriminatedUnion('action', [
  batch,
  z.strictObject({ action: z.literal('load') }),
  z.strictObject({ action: z.literal('create'), name: z.string().trim().min(1).max(100),
    type: z.string().trim().min(1).max(60), maximum_marks: points.positive() }),
  z.strictObject({ action: z.literal('save'), component_id: z.uuid(),
    marks: z.array(z.strictObject({ student_id: z.uuid(), marks_obtained: points })).min(1) }),
  z.strictObject({ action: z.literal('generate'), prompt: z.string().trim().min(1).max(1500) }),
])

@Controller('api/assessments')
@UseGuards(AuthGuard, RolesGuard)
@Roles('teacher')
export class AssessmentController {
  constructor(private readonly faculty: FacultyService, private readonly db: SupabaseService,
    private readonly audit: AuditLoggerService, private readonly photos: ProfilePhotoService) {}

  private async snapshot(course: string, delivery: string, user: AuthUser) {
    const { scope, roster } = await this.faculty.getRosterContext(course, user, delivery, true)
    const components = await fetchAllPaginated<Component>(this.db.admin.from('assessment_components')
      .select('id,name,type,maximum_marks,revision').match(scope).order('name').order('id'))
    const enrolled = new Set(roster.students.map(s => s.id))
    const marks = await fetchByIdChunks<Mark>(components.map(c => c.id), ids =>
      this.db.admin.from('assessment_marks').select('component_id,student_id,marks_obtained')
        .eq('course_id', course).in('component_id', ids).order('component_id').order('student_id'))
    const students = roster.students.map(({ profile_photo_path, ...student }) => student)
    return { scope, students, components, marks: marks.filter(m => enrolled.has(m.student_id)),
      photoPaths: roster.students.map(s => ({ userId: s.id, objectPath: s.profile_photo_path })) }
  }

  @Post(':course/:delivery')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  async run(@Param('course', ParseUUIDPipe) course: string, @Param('delivery', ParseUUIDPipe) delivery: string,
    @CurrentUser() user: AuthUser, @Body() body: unknown) {
    if (user.role !== 'teacher') throw new ForbiddenException()
    const parsed = command.safeParse(body)
    if (!parsed.success) throw new BadRequestException('Check component details and instructions. Enter whole numbers for marks and maximums.')
    const input = parsed.data
    const log = (status: 'success' | 'failure', count?: number) => this.audit.log({
      eventType: 'assessment_' + input.action, action: input.action, resourceType: 'assessment',
      resourceId: course, userId: user.userId, userRole: user.role, status,
      metadata: { course_id: course, delivery_id: delivery, student_count: count,
        ...(input.action === 'batch' ? { changed_marks: input.marks.length,
          removed_components: input.components.filter(c => c.deleted).length } : {}) },
    })
    try {
      if (input.action === 'create' || input.action === 'save' || input.action === 'batch') {
        const { data, error } = await this.db.admin.rpc(input.action === 'batch' ? 'save_assessment_book' : 'write_assessment', {
          p_actor: user.userId, p_course: course, p_delivery: delivery, p_input: input,
        })
        if (error?.code === 'P4030') throw new ForbiddenException('You are no longer assigned to this course.')
        if (error?.code === '23505') throw new ConflictException('Choose a unique component name.')
        if (error?.code === 'P4090') throw new ConflictException('The roster or mark book changed. Copy your edits and reload this paper.')
        if (error && ['22023', '23514', '21000'].includes(error.code)) {
          throw new BadRequestException('Check the component, student IDs and mark limits.')
        }
        if (error || !data) throw new InternalServerErrorException()
        await log('success', input.action === 'batch' ? new Set(input.marks.map(m => m.student_id)).size : data.saved)
        return data
      }
      const before = await this.snapshot(course, delivery, user)
      if (input.action === 'load') {
        const signed = await this.photos.createSignedPhotoUrls(before.photoPaths)
        return { teacherId: user.userId, components: before.components, marks: before.marks,
          students: before.students.map(s => ({ ...s, photoUrl: signed.get(s.id) ?? null })) }
      }
      // Match the Final Marksheet list even immediately after adding or renaming a column.
      const catalogue = [...before.components].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
      const { selections, explanation, aiExplanation } = await selectComponents(before.students, catalogue, before.marks, input.prompt)
      // The request cache otherwise reuses completed database reads across the AI call.
      readContext.getStore()?.pending.clear()
      const after = await this.snapshot(course, delivery, user)
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        throw new ConflictException('The roster or marks changed. Reopen assessments and generate again.')
      }
      const results = calculateSheet(selections, after.components, after.marks)
      await log('success', results.length)
      return { results, explanation, aiExplanation, columns: after.components.map(({ id, name }) => ({ id, name })) }
    } catch (error) {
      await log('failure')
      throw error
    }
  }
}
