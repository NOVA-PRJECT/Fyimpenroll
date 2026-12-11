import { coordinateRefresh } from './security/refresh-coordinator'
import { sessionRedirect } from './security/session-response'

export const PROFILE_PHOTO_MAX_BYTES = 5 * 1024 * 1024
export const PROFILE_PHOTO_ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const
export const PROFILE_PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp'

export interface ProfilePhotoStatus {
  eligible: boolean
  required: boolean
  completed: boolean
  photoUrl: string | null
  updatedAt: string | null
}

export type ProfilePhotoValidationResult =
  | { ok: true }
  | { ok: false; error: string }

export function getStudentInitials(fullName: string | null | undefined): string {
  const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].charAt(0).toUpperCase()
  return `${parts[0].charAt(0)}${parts[parts.length - 1].charAt(0)}`.toUpperCase()
}

export function validateProfilePhotoFile(file: { type?: string; size?: number; name?: string } | null | undefined): ProfilePhotoValidationResult {
  if (!file) {
    return { ok: false, error: 'Please select an image file first.' }
  }
  const type = (file.type || '').toLowerCase()
  if (!PROFILE_PHOTO_ALLOWED_TYPES.includes(type as (typeof PROFILE_PHOTO_ALLOWED_TYPES)[number])) {
    return { ok: false, error: 'Only JPEG, PNG, and WebP images are supported.' }
  }
  const size = typeof file.size === 'number' ? file.size : 0
  if (size <= 0) {
    return { ok: false, error: 'The selected image file is empty.' }
  }
  if (size > PROFILE_PHOTO_MAX_BYTES) {
    return { ok: false, error: 'Profile photo must be 5 MB or smaller.' }
  }
  return { ok: true }
}

export async function fetchProfilePhotoStatus(signal?: AbortSignal): Promise<{
  status: ProfilePhotoStatus | null
  redirectTo: string | null
  error?: string
}> {
  const response = await fetch('/api/student/profile-photo', {
    method: 'GET',
    credentials: 'include',
    cache: 'no-store',
    signal,
  })
  const payload = await response.json().catch(() => ({}))
  const redirectTo = sessionRedirect(response.status, payload)
  if (redirectTo) {
    return { status: null, redirectTo }
  }
  if (!response.ok) {
    return {
      status: null,
      redirectTo: null,
      error: payload?.message || 'Unable to verify your profile photo status. Please try again.',
    }
  }
  return {
    status: {
      eligible: Boolean(payload.eligible),
      required: Boolean(payload.required),
      completed: Boolean(payload.completed),
      photoUrl: typeof payload.photoUrl === 'string' ? payload.photoUrl : null,
      updatedAt: typeof payload.updatedAt === 'string' ? payload.updatedAt : null,
    },
    redirectTo: null,
  }
}

function sendPhotoUploadXhr(
  file: File,
  onProgress?: (percent: number) => void,
): Promise<{ status: number; payload: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api/student/profile-photo', true)
    xhr.withCredentials = true
    xhr.timeout = 60000

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)))
      }
    }

    xhr.onload = () => {
      let payload: Record<string, unknown> = {}
      try {
        payload = xhr.responseText ? JSON.parse(xhr.responseText) : {}
      } catch {
        payload = {}
      }
      resolve({ status: xhr.status, payload })
    }

    xhr.onerror = () => reject(new Error('Network error while uploading your photo. Please check your connection and retry.'))
    xhr.ontimeout = () => reject(new Error('Upload timed out. Please try again.'))

    const formData = new FormData()
    formData.append('photo', file)
    xhr.send(formData)
  })
}

export async function uploadProfilePhoto(
  file: File,
  onProgress?: (percent: number) => void,
): Promise<{
  ok: boolean
  status?: ProfilePhotoStatus
  redirectTo?: string | null
  error?: string
}> {
  let result = await sendPhotoUploadXhr(file, onProgress)

  if (result.status === 401) {
    const refreshed = await coordinateRefresh()
    if (refreshed.success) {
      result = await sendPhotoUploadXhr(file, onProgress)
    } else if (!refreshed.outage) {
      return { ok: false, redirectTo: '/login', error: 'Your session has expired. Please sign in again.' }
    } else {
      return { ok: false, error: refreshed.error || 'Authentication service is temporarily unavailable. Please retry.' }
    }
  }

  const redirectTo = sessionRedirect(result.status, result.payload as {
    must_change_password?: boolean
    consent_required?: boolean
    profile_photo_required?: boolean
  })
  if (redirectTo && redirectTo !== '/profile-photo') {
    return { ok: false, redirectTo }
  }

  if (result.status === 413) {
    return {
      ok: false,
      error: 'The upload exceeds the hosting proxy payload limit (4.5 MB). Please choose or compress an image under 4.5 MB.',
    }
  }

  if (result.status < 200 || result.status >= 300) {
    const msg = typeof result.payload?.message === 'string'
      ? result.payload.message
      : Array.isArray(result.payload?.message)
        ? String(result.payload.message[0] || 'Upload failed.')
        : 'Unable to upload your profile photo. Please try again.'
    return { ok: false, error: msg }
  }

  if (onProgress) onProgress(100)
  return {
    ok: true,
    status: {
      eligible: Boolean(result.payload.eligible),
      required: Boolean(result.payload.required),
      completed: Boolean(result.payload.completed),
      photoUrl: typeof result.payload.photoUrl === 'string' ? result.payload.photoUrl : null,
      updatedAt: typeof result.payload.updatedAt === 'string' ? result.payload.updatedAt : null,
    },
  }
}

export async function removeProfilePhoto(): Promise<{
  ok: boolean
  redirectTo?: string | null
  error?: string
}> {
  const response = await fetch('/api/student/profile-photo', {
    method: 'DELETE',
    credentials: 'include',
    cache: 'no-store',
  })
  const payload = await response.json().catch(() => ({}))
  const redirectTo = sessionRedirect(response.status, payload)
  if (redirectTo && redirectTo !== '/profile-photo') {
    return { ok: false, redirectTo }
  }
  if (!response.ok) {
    return {
      ok: false,
      error: payload?.message || 'Unable to remove your profile photo. Please try again.',
    }
  }
  return { ok: true, redirectTo: '/profile-photo' }
}
