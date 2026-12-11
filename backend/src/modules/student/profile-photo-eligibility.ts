import type { Role } from '../../core/auth/types'

export const PROFILE_PHOTO_BUCKET = 'profile-photos'
export const PROFILE_PHOTO_MAX_BYTES = 5 * 1024 * 1024
export const PROFILE_PHOTO_SIGNED_URL_TTL_SECONDS = 300

export type ProfilePhotoExt = 'jpg' | 'png' | 'webp'

export interface ProfilePhotoEligibilityInput {
  role?: Role | string | null
  departmentCode?: string | null
  departmentName?: string | null
  currentSemester?: number | null
}

export interface ProfilePhotoState {
  eligible: boolean
  required: boolean
  completed: boolean
}

export interface UploadedPhotoFile {
  buffer: Buffer
  mimetype?: string
  size?: number
  originalname?: string
}

/**
 * Exact server-side eligibility check from authoritative DB department & semester fields.
 * Never uses substring or fuzzy matching so similar department names/codes are never matched.
 */
export function isProfilePhotoEligible(input: ProfilePhotoEligibilityInput): boolean {
  if (input.role !== 'student') return false

  const code = String(input.departmentCode ?? '').trim().toUpperCase()
  const name = String(input.departmentName ?? '').trim().toLowerCase()
  const semester = Number(input.currentSemester)

  if (code === 'IT' && name === 'information technology') {
    return true
  }

  if (code === 'PES' && name === 'physical education & sports' && semester === 4) {
    return true
  }

  return false
}

export function resolveProfilePhotoState(
  input: ProfilePhotoEligibilityInput & { profilePhotoPath?: string | null },
): ProfilePhotoState {
  const eligible = isProfilePhotoEligible(input)
  if (!eligible) {
    return { eligible: false, required: false, completed: true }
  }
  const hasPhoto = Boolean(input.profilePhotoPath && input.profilePhotoPath.trim().length > 0)
  return {
    eligible: true,
    required: !hasPhoto,
    completed: hasPhoto,
  }
}

export function isValidProfilePhotoPathForUser(userId: string, objectPath: string | null | undefined): boolean {
  if (!userId || !objectPath) return false
  const escaped = userId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`^${escaped}/profile(-[0-9a-f-]+)?\\.(jpg|jpeg|png|webp)$`).test(objectPath)
}

function detectImageFormat(buffer: Buffer): { ext: ProfilePhotoExt; contentType: string } | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: 'jpg', contentType: 'image/jpeg' }
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { ext: 'png', contentType: 'image/png' }
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', contentType: 'image/webp' }
  }
  return null
}

const ALLOWED_MIME_TO_CONTENT_TYPE: Record<string, string> = {
  'image/jpeg': 'image/jpeg',
  'image/jpg': 'image/jpeg',
  'image/png': 'image/png',
  'image/webp': 'image/webp',
}

export function validateUploadedProfilePhoto(
  file: UploadedPhotoFile | undefined | null,
): { ok: true; ext: ProfilePhotoExt; contentType: string; buffer: Buffer } | { ok: false; message: string } {
  if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
    return { ok: false, message: 'A valid profile photo file (JPEG, PNG, or WebP) is required.' }
  }

  if (file.buffer.length > PROFILE_PHOTO_MAX_BYTES || (typeof file.size === 'number' && file.size > PROFILE_PHOTO_MAX_BYTES)) {
    return { ok: false, message: 'Profile photo must be 5 MB or smaller.' }
  }

  const normalizedMime = String(file.mimetype || '').trim().toLowerCase()
  const expectedContentType = ALLOWED_MIME_TO_CONTENT_TYPE[normalizedMime]
  if (!expectedContentType) {
    return { ok: false, message: 'Only JPEG, PNG, and WebP images are allowed.' }
  }

  const detected = detectImageFormat(file.buffer)
  if (!detected) {
    return { ok: false, message: 'Invalid image file content. Upload a valid JPEG, PNG, or WebP photo.' }
  }

  if (detected.contentType !== expectedContentType) {
    return { ok: false, message: 'Image file content does not match its declared file type.' }
  }

  return {
    ok: true,
    ext: detected.ext,
    contentType: detected.contentType,
    buffer: file.buffer,
  }
}
