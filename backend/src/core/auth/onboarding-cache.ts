import type { SupabaseService } from '../database/supabase.service'

export function hasClearedPastRegistrations(
  meta: Record<string, any> | undefined,
  departmentId?: string | null,
  currentSemester?: number | null,
): boolean {
  if (!currentSemester || currentSemester < 2 || currentSemester > 10) return true
  if (!departmentId || !meta) return false
  return meta.past_reg_done_sem === currentSemester && meta.past_reg_done_dept === departmentId
}

export function isPhotoExemptCached(
  meta: Record<string, any> | undefined,
  departmentId?: string | null,
  currentSemester?: number | null,
): boolean {
  if (!departmentId || !currentSemester || !meta) return false
  return (
    meta.photo_checked_dept === departmentId &&
    meta.photo_checked_sem === currentSemester &&
    meta.photo_eligible === false
  )
}

/**
 * Merges non-authoritative cache keys into auth.users.app_metadata without blocking the request.
 * Mutates user.app_metadata in memory so multiple patches within one request never overwrite each other.
 */
export function patchAppMetadata(
  supabase: SupabaseService,
  user: { id: string; app_metadata?: Record<string, any> },
  patch: Record<string, any>,
  onWarn?: (message: string) => void,
): void {
  const merged = { ...(user.app_metadata || {}), ...patch }
  user.app_metadata = merged
  const update = supabase?.admin?.auth?.admin?.updateUserById
  if (typeof update !== 'function') return
  Promise.resolve(update.call(supabase.admin.auth.admin, user.id, { app_metadata: merged }))
    .then((result: any) => {
      if (result?.error && onWarn) {
        onWarn(`Non-blocking metadata cache sync failed for ${user.id}: ${result.error.message}`)
      }
    })
    .catch(() => {
      if (onWarn) onWarn(`Non-blocking metadata cache sync threw for ${user.id}`)
    })
}
