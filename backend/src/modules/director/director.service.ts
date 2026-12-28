import { SettingsUpdateSchema, CreditRangeSchema, parseSemesterParity } from '@fyimp/contracts'
import { z } from 'zod'
import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common'
import { SupabaseService } from '../../core/database/supabase.service'
import { readCampusSemesterParity } from '../../core/database/semester-parity'
import { AuditLoggerService } from '../../core/logging/audit-logger.service'
import { formatSafeError } from '../../core/logging/safe-error'
import { AuthUser } from '../../core/auth/types'
import { termOperation } from '../../core/database/term-operation'
import { attendanceSettings, CampusAttendanceSettingsSchema, campusSetupError } from '../campus-attendance/campus-settings'

@Injectable()
export class DirectorService {
  private readonly logger = new Logger(DirectorService.name)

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

    const [campusRes, settingsRes] = await Promise.all([
      this.supabase.admin
        .from('campuses')
        .select('*')
        .eq('id', faculty.campus_id)
        .maybeSingle(),
      user.verifiedCampusSettings
        ? Promise.resolve({ data: user.verifiedCampusSettings, error: null })
        : this.supabase.admin
            .from('campus_settings')
            .select('deadline, min_credits, max_credits, academic_year, last_promoted_at, term_version, term_started_at, semester_parity')
            .eq('campus_id', faculty.campus_id)
            .maybeSingle(),
    ])

    if (campusRes.error) {
      this.logger.error(`Failed to load campus: ${formatSafeError(campusRes.error)}`)
      throw new InternalServerErrorException('Unable to load campus settings')
    }
    if (settingsRes.error) {
      this.logger.error(`Failed to load campus_settings: ${formatSafeError(settingsRes.error)}`)
      throw new InternalServerErrorException('Unable to load campus settings')
    }

    const campus = campusRes.data
    const settings = settingsRes.data

    let settingsWithParity: Record<string, any> | null = null
    if (settings) {
      let semester_parity = null
      if (Object.prototype.hasOwnProperty.call(settings, 'semester_parity')) {
        semester_parity = parseSemesterParity(settings.semester_parity)
        if (!semester_parity) {
          this.logger.error('Invalid semester_parity value in campus_settings projection')
          throw new InternalServerErrorException('Unable to verify campus semester parity')
        }
      } else {
        semester_parity = await readCampusSemesterParity(this.supabase, faculty.campus_id)
        if (!semester_parity) {
          throw new InternalServerErrorException('Unable to verify campus semester parity')
        }
      }
      settingsWithParity = { ...settings, semester_parity }
    }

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
      this.logger.error(`Failed to update campus settings: ${formatSafeError(error)}`)
      throw new InternalServerErrorException({
        statusCode: 500,
        code: 'SETTINGS_UPDATE_FAILED',
        message: 'Unable to update campus settings right now. Please try again.',
      })
    }

    if (!updated || updated.length === 0) {
      throw new NotFoundException({
        statusCode: 404,
        code: 'SETTINGS_NOT_FOUND',
        message: 'Campus settings are not initialized for this campus.',
      })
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
