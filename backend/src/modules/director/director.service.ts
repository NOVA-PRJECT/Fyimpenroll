import { SettingsUpdateSchema, CreditRangeSchema } from '@fyimp/contracts'
import { z } from 'zod'
import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common'
import { SupabaseService } from '../../core/database/supabase.service'
import { readCampusSemesterParity } from '../../core/database/semester-parity'
import { AuditLoggerService } from '../../core/logging/audit-logger.service'
import { AuthUser } from '../../core/auth/types'
import { termOperation } from '../../core/database/term-operation'
import { attendanceSettings, CampusAttendanceSettingsSchema, campusSetupError } from '../campus-attendance/campus-settings'

@Injectable()
export class DirectorService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly auditLogger: AuditLoggerService,
  ) {}

  async getAttendanceSettings(user: AuthUser) {
    if (user.role !== 'campus_director' || !user.campus_id) throw new BadRequestException('A campus director with an assigned campus is required')
    const { data, error } = await this.supabase.admin.from('campuses').select('*').eq('id', user.campus_id).maybeSingle()
    if (error) throw new InternalServerErrorException('Unable to load campus attendance settings')
    if (!data) throw new NotFoundException('Campus not found')
    return { campus_name: data.name, settings: attendanceSettings(data), setup_error: campusSetupError(data) }
  }

  async updateAttendanceSettings(body: unknown, user: AuthUser) {
    if (user.role !== 'campus_director' || !user.campus_id) throw new BadRequestException('A campus director with an assigned campus is required')
    const parsed = CampusAttendanceSettingsSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0].message)
    const { data, error } = await this.supabase.admin.from('campuses').update(parsed.data).eq('id', user.campus_id).select('id').maybeSingle()
    if (error) throw new InternalServerErrorException('Unable to save campus attendance settings')
    if (!data) throw new NotFoundException('Campus not found')
    await this.auditLogger.log({ eventType: 'campus_attendance_settings_updated', userId: user.userId, userRole: user.role,
      action: 'Updated campus geofence and attendance timings', resourceType: 'campus', resourceId: user.campus_id, status: 'success', metadata: parsed.data })
    return { success: true }
  }

  async getSettings(user: AuthUser) {
    const { data: faculty, error: facultyError } = user.full_name && user.campus_id
      ? { data: { full_name: user.full_name, campus_id: user.campus_id }, error: null }
      : await this.supabase.admin
      .from('faculty')
      .select('full_name, campus_id')
      .eq('id', user.userId)
      .single()

    if (facultyError || !faculty) {
      throw new NotFoundException('Director profile not found')
    }

    const { data: campus } = await this.supabase.admin
      .from('campuses')
      .select('*')
      .eq('id', faculty.campus_id)
      .single()

    const { data: settings } = user.verifiedCampusSettings
      ? { data: user.verifiedCampusSettings } : await this.supabase.admin
      .from('campus_settings')
      .select('deadline, min_credits, max_credits, academic_year, last_promoted_at, term_version, term_started_at')
      .eq('campus_id', faculty.campus_id)
      .maybeSingle()

    const semester_parity = await readCampusSemesterParity(this.supabase, faculty.campus_id)
    const settingsWithParity = settings ? { ...settings, semester_parity } : null

    // Determine operational setup status (F54)
    let setupStatus: 'ready' | 'incomplete_geofence' | 'incomplete_registration_window' | 'uninitialized' = 'ready'
    if (!settings) {
      setupStatus = 'uninitialized'
    } else if (campusSetupError(campus)) {
      setupStatus = 'incomplete_geofence'
    } else if (!settings.academic_year || !settings.deadline) {
      setupStatus = 'incomplete_registration_window'
    }

    return {
      directorName: faculty.full_name,
      campusId: faculty.campus_id,
      campusName: campus?.name ?? 'Unknown',
      settings: settingsWithParity,
      setup_status: setupStatus,
      is_ready: setupStatus === 'ready',
    }
  }

  async updateSettings(
    body: {
      deadline?: string | null
      min_credits?: number
      max_credits?: number
      academic_year?: number | string
      semester_parity?: 'odd' | 'even'
    },
    user: AuthUser,
  ) {
    const campusId = user.campus_id
    if (!campusId) throw new BadRequestException('Campus ID missing')

    const parsed = SettingsUpdateSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0].message)
    body = parsed.data
    const { data: current, error: settingsError } = await this.supabase.admin.from('campus_settings').select('min_credits,max_credits').eq('campus_id', campusId).single()
    if (settingsError || !current) throw new NotFoundException('Campus settings unavailable')
    if (!CreditRangeSchema.safeParse({ min_credits: body.min_credits ?? current.min_credits, max_credits: body.max_credits ?? current.max_credits }).success) {
      throw new BadRequestException('Credit limits must be integers and minimum cannot exceed maximum')
    }
    const updatePayload: Record<string, any> = {}
    if (body.deadline !== undefined) updatePayload.deadline = body.deadline
    if (body.min_credits !== undefined) updatePayload.min_credits = body.min_credits
    if (body.max_credits !== undefined) updatePayload.max_credits = body.max_credits
    if (body.academic_year !== undefined) updatePayload.academic_year = body.academic_year
    if (body.semester_parity !== undefined) updatePayload.semester_parity = body.semester_parity

    if (Object.keys(updatePayload).length === 0) {
      throw new BadRequestException('No settings provided to update')
    }

    // F54: Verify that a row was actually affected; never silently succeed on 0 rows
    const { data: updated, error } = await termOperation(this.supabase.admin, user, 'update_campus_settings', { ...updatePayload, p_actor_id: user.userId })

    if (error) {
      throw new InternalServerErrorException(`Failed to update campus settings: ${error.message}`)
    }

    if (!updated || updated.length === 0) {
      throw new NotFoundException(
        `Campus settings record not found for campus ${campusId} (F54: cannot update non-existent settings row)`
      )
    }

    await this.auditLogger.log({
      eventType: 'settings_modified',
      userId: user.userId,
      userRole: user.role,
      action: 'modified campus settings',
      resourceType: 'campus_settings',
      resourceId: campusId,
      status: 'success',
      metadata: updatePayload,
    })

    return { success: true, message: 'Settings updated successfully' }
  }
}
