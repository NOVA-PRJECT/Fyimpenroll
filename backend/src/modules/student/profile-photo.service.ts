import { randomUUID } from 'node:crypto'
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common'
import { SupabaseService } from '../../core/database/supabase.service'
import { StorageCleanupService } from '../../core/database/storage-cleanup.service'
import { AuditLoggerService } from '../../core/logging/audit-logger.service'
import { AuthUser } from '../../core/auth/types'
import {
  PROFILE_PHOTO_BUCKET,
  PROFILE_PHOTO_SIGNED_URL_TTL_SECONDS,
  UploadedPhotoFile,
  isProfilePhotoEligible,
  isValidProfilePhotoPathForUser,
  resolveProfilePhotoState,
  validateUploadedProfilePhoto,
} from './profile-photo-eligibility'

export interface ProfilePhotoStatusResult {
  eligible: boolean
  required: boolean
  completed: boolean
  photoUrl: string | null
  updatedAt: string | null
}

@Injectable()
export class ProfilePhotoService {
  private readonly logger = new Logger(ProfilePhotoService.name)
  private static readonly activeStudentLocks = new Map<string, Promise<unknown>>()

  constructor(
    private readonly supabase: SupabaseService,
    private readonly storageCleanup: StorageCleanupService,
    private readonly auditLogger: AuditLoggerService,
  ) {}

  /** Serializes concurrent upload/remove mutations per student within this backend process. */
  private async withStudentLock<T>(userId: string, operation: () => Promise<T>): Promise<T> {
    const previous = ProfilePhotoService.activeStudentLocks.get(userId) ?? Promise.resolve()
    const current = previous.catch(() => undefined).then(operation)
    ProfilePhotoService.activeStudentLocks.set(userId, current)
    try {
      return await current
    } finally {
      if (ProfilePhotoService.activeStudentLocks.get(userId) === current) {
        ProfilePhotoService.activeStudentLocks.delete(userId)
      }
    }
  }

  private async loadAuthoritativeStudent(userId: string) {
    const { data, error } = await this.supabase.admin
      .from('students')
      .select('id, campus_id, department_id, current_semester, profile_photo_path, profile_photo_updated_at, departments(code, name)')
      .eq('id', userId)
      .maybeSingle()
    if (error) {
      throw new InternalServerErrorException('Could not load student profile photo status.')
    }
    if (!data) {
      throw new NotFoundException('Student profile not found.')
    }
    const dept = (data as any).departments
    const departmentCode = Array.isArray(dept) ? dept[0]?.code : dept?.code
    const departmentName = Array.isArray(dept) ? dept[0]?.name : dept?.name
    return {
      id: data.id as string,
      campusId: data.campus_id as string | null,
      departmentId: data.department_id as string | null,
      currentSemester: data.current_semester as number,
      departmentCode: departmentCode as string | null,
      departmentName: departmentName as string | null,
      profilePhotoPath: (data.profile_photo_path as string | null) ?? null,
      profilePhotoUpdatedAt: (data.profile_photo_updated_at as string | null) ?? null,
    }
  }

  async createSignedPhotoUrl(userId: string, objectPath: string | null | undefined): Promise<string | null> {
    if (!isValidProfilePhotoPathForUser(userId, objectPath)) return null
    const { data, error } = await this.supabase.storage
      .from(PROFILE_PHOTO_BUCKET)
      .createSignedUrl(objectPath!, PROFILE_PHOTO_SIGNED_URL_TTL_SECONDS)
    if (error || !data?.signedUrl) {
      this.logger.warn(`Failed to generate signed URL for ${objectPath}: ${error?.message || 'missing url'}`)
      return null
    }
    return data.signedUrl
  }

  /**
   * Batch-signs valid per-student profile photo paths in a single Storage request.
   * Never performs N+1 fallback requests; invalid paths or signing failures safely yield null.
   */
  async createSignedPhotoUrls(
    entries: Array<{ userId: string; objectPath: string | null | undefined }>,
  ): Promise<Map<string, string | null>> {
    const result = new Map<string, string | null>()
    const pathToUserId = new Map<string, string>()

    for (const entry of entries) {
      if (!entry?.userId) continue
      result.set(entry.userId, null)
      if (!entry.objectPath) continue
      if (!isValidProfilePhotoPathForUser(entry.userId, entry.objectPath)) {
        this.logger.warn(`Skipping invalid profile photo path for student ${entry.userId}`)
        continue
      }
      pathToUserId.set(entry.objectPath, entry.userId)
    }

    const validPaths = Array.from(pathToUserId.keys())
    if (validPaths.length === 0) return result

    try {
      const bucket = this.supabase.storage.from(PROFILE_PHOTO_BUCKET) as any
      if (typeof bucket?.createSignedUrls !== 'function') {
        this.logger.warn('Storage client does not support batch createSignedUrls; returning null photoUrls')
        return result
      }
      const { data, error } = await bucket.createSignedUrls(
        validPaths,
        PROFILE_PHOTO_SIGNED_URL_TTL_SECONDS,
      )
      if (error || !Array.isArray(data)) {
        this.logger.warn(`Batch signed URL generation failed: ${error?.message || 'invalid response'}`)
        return result
      }
      for (const item of data) {
        const itemPath = item?.path as string | undefined
        const signedUrl = item?.signedUrl as string | undefined
        const ownerId = itemPath ? pathToUserId.get(itemPath) : undefined
        if (ownerId && signedUrl && !item?.error) {
          result.set(ownerId, signedUrl)
        }
      }
      return result
    } catch (err) {
      this.logger.warn(`Batch signed URL generation threw: ${err instanceof Error ? err.message : String(err)}`)
      return result
    }
  }

  async getStatus(user: AuthUser): Promise<ProfilePhotoStatusResult> {
    if (user.role !== 'student') {
      throw new ForbiddenException('Profile photo onboarding applies only to eligible students.')
    }
    const student = await this.loadAuthoritativeStudent(user.userId)
    const state = resolveProfilePhotoState({
      role: user.role,
      departmentCode: student.departmentCode,
      departmentName: student.departmentName,
      currentSemester: student.currentSemester,
      profilePhotoPath: student.profilePhotoPath,
    })

    if (!state.eligible) {
      return {
        eligible: false,
        required: false,
        completed: true,
        photoUrl: null,
        updatedAt: null,
      }
    }

    if (!student.profilePhotoPath) {
      return {
        eligible: true,
        required: true,
        completed: false,
        photoUrl: null,
        updatedAt: null,
      }
    }

    const photoUrl = await this.createSignedPhotoUrl(user.userId, student.profilePhotoPath)
    if (!photoUrl) {
      throw new ServiceUnavailableException('Unable to access profile photo right now. Please retry.')
    }

    return {
      eligible: true,
      required: false,
      completed: true,
      photoUrl,
      updatedAt: student.profilePhotoUpdatedAt,
    }
  }

  async uploadPhoto(
    user: AuthUser,
    file: UploadedPhotoFile | undefined | null,
    ip: string,
  ): Promise<ProfilePhotoStatusResult & { success: true }> {
    if (user.role !== 'student') {
      throw new ForbiddenException('Only eligible students can upload a profile photo.')
    }

    const validation = validateUploadedProfilePhoto(file)
    if (validation.ok === false) {
      throw new BadRequestException((validation as { ok: false; message: string }).message)
    }

    return this.withStudentLock(user.userId, async () => {
      const student = await this.loadAuthoritativeStudent(user.userId)
      const eligible = isProfilePhotoEligible({
        role: user.role,
        departmentCode: student.departmentCode,
        departmentName: student.departmentName,
        currentSemester: student.currentSemester,
      })

      if (!eligible) {
        throw new ForbiddenException('Profile photo setup is not available for your department or semester.')
      }

      const oldPath = student.profilePhotoPath
      const newPath = `${user.userId}/profile-${randomUUID()}.${validation.ext}`
      const updatedAt = new Date().toISOString()

      // 1. Upload new versioned object first (never overwrite oldPath in-place)
      const { error: uploadError } = await this.supabase.storage
        .from(PROFILE_PHOTO_BUCKET)
        .upload(newPath, validation.buffer, {
          contentType: validation.contentType,
          upsert: false,
        })

      if (uploadError) {
        this.logger.error(`Storage upload failed for student ${user.userId}: ${uploadError.message}`)
        throw new ServiceUnavailableException('Failed to upload profile photo. Please retry.')
      }

      // 2. CAS update scoped strictly to the authenticated student's ID and expected previous path
      let updateQuery = this.supabase.admin
        .from('students')
        .update({
          profile_photo_path: newPath,
          profile_photo_updated_at: updatedAt,
        })
        .eq('id', user.userId)

      updateQuery = oldPath
        ? updateQuery.eq('profile_photo_path', oldPath)
        : updateQuery.is('profile_photo_path', null)

      const { data: updatedRow, error: dbError } = await updateQuery
        .select('id, profile_photo_path')
        .maybeSingle()

      // 3. Roll back newly uploaded object if DB update failed or lost a concurrent race
      if (dbError || !updatedRow) {
        await this.storageCleanup.deleteOrEnqueue([
          {
            bucketId: PROFILE_PHOTO_BUCKET,
            objectPath: newPath,
            studentId: user.userId,
            reason: dbError ? 'upload_db_failure_rollback' : 'upload_concurrency_rollback',
          },
        ])
        if (dbError) {
          this.logger.error(`DB update failed after photo upload for ${user.userId}: ${dbError.message}`)
          throw new InternalServerErrorException('Could not save profile photo record. Please retry.')
        }
        throw new ConflictException('Your profile photo was updated concurrently. Please reload and retry.')
      }

      // 4. Only after DB commit succeeds, delete previous object (durably enqueued if deletion fails)
      if (oldPath && oldPath !== newPath) {
        await this.storageCleanup.deleteOrEnqueue([
          {
            bucketId: PROFILE_PHOTO_BUCKET,
            objectPath: oldPath,
            studentId: user.userId,
            reason: 'profile_photo_replaced',
          },
        ])
      }

      await this.auditLogger.log({
        eventType: oldPath ? 'profile_photo_replaced' : 'profile_photo_uploaded',
        userId: user.userId,
        userRole: user.role,
        action: oldPath ? 'replaced student profile photo' : 'uploaded first-time student profile photo',
        resourceType: 'student',
        resourceId: user.userId,
        status: 'success',
        ipAddress: ip,
        metadata: {
          department_code: student.departmentCode,
          semester: student.currentSemester,
          content_type: validation.contentType,
          size_bytes: validation.buffer.length,
        },
      })

      const photoUrl = await this.createSignedPhotoUrl(user.userId, newPath)
      return {
        success: true,
        eligible: true,
        required: false,
        completed: true,
        photoUrl,
        updatedAt,
      }
    })
  }

  async removePhoto(user: AuthUser, ip: string): Promise<ProfilePhotoStatusResult & { success: true }> {
    if (user.role !== 'student') {
      throw new ForbiddenException('Only eligible students can remove their profile photo.')
    }

    return this.withStudentLock(user.userId, async () => {
      const student = await this.loadAuthoritativeStudent(user.userId)
      const eligible = isProfilePhotoEligible({
        role: user.role,
        departmentCode: student.departmentCode,
        departmentName: student.departmentName,
        currentSemester: student.currentSemester,
      })

      if (!eligible) {
        throw new ForbiddenException('Profile photo management is not available for your department or semester.')
      }

      const oldPath = student.profilePhotoPath
      if (!oldPath) {
        return {
          success: true,
          eligible: true,
          required: true,
          completed: false,
          photoUrl: null,
          updatedAt: null,
        }
      }

      // 1. Clear DB record first with CAS scoped to authenticated student's ID
      const { data: clearedRow, error: dbError } = await this.supabase.admin
        .from('students')
        .update({
          profile_photo_path: null,
          profile_photo_updated_at: null,
        })
        .eq('id', user.userId)
        .eq('profile_photo_path', oldPath)
        .select('id')
        .maybeSingle()

      if (dbError) {
        this.logger.error(`Failed to clear profile_photo_path for ${user.userId}: ${dbError.message}`)
        throw new InternalServerErrorException('Could not remove profile photo. Please retry.')
      }
      if (!clearedRow) {
        throw new ConflictException('Your profile photo changed concurrently. Please reload and retry.')
      }

      // 2. Delete Storage object after DB clears (durably enqueued if deletion fails)
      await this.storageCleanup.deleteOrEnqueue([
        {
          bucketId: PROFILE_PHOTO_BUCKET,
          objectPath: oldPath,
          studentId: user.userId,
          reason: 'profile_photo_removed',
        },
      ])

      await this.auditLogger.log({
        eventType: 'profile_photo_removed',
        userId: user.userId,
        userRole: user.role,
        action: 'removed student profile photo',
        resourceType: 'student',
        resourceId: user.userId,
        status: 'success',
        ipAddress: ip,
        metadata: {
          department_code: student.departmentCode,
          semester: student.currentSemester,
        },
      })

      return {
        success: true,
        eligible: true,
        required: true,
        completed: false,
        photoUrl: null,
        updatedAt: null,
      }
    })
  }
}
