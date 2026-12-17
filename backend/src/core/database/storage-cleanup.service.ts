import { Injectable, Logger } from '@nestjs/common'
import { SupabaseService } from './supabase.service'

export interface StorageCleanupTarget {
  bucketId: string
  objectPath: string
  studentId?: string | null
  reason: string
}

function isNotFoundError(message?: string | null): boolean {
  if (!message) return false
  const lower = message.toLowerCase()
  return lower.includes('not found') || lower.includes('no such key') || lower.includes('404')
}

@Injectable()
export class StorageCleanupService {
  private readonly logger = new Logger(StorageCleanupService.name)

  constructor(private readonly supabase: SupabaseService) {}

  /**
   * Attempts bounded immediate removal from Supabase Storage. Any objects that still fail
   * deletion are durably persisted in storage_cleanup_tasks for ReviewWorker exponential-backoff retries.
   */
  async deleteOrEnqueue(targets: StorageCleanupTarget[]): Promise<{ deleted: number; enqueued: number }> {
    const deduped = new Map<string, StorageCleanupTarget>()
    for (const target of targets) {
      const objectPath = target.objectPath?.trim()
      if (!target.bucketId || !objectPath) continue
      deduped.set(`${target.bucketId}\0${objectPath}`, { ...target, objectPath })
    }
    if (deduped.size === 0) return { deleted: 0, enqueued: 0 }

    const byBucket = new Map<string, StorageCleanupTarget[]>()
    for (const item of deduped.values()) {
      const list = byBucket.get(item.bucketId) || []
      list.push(item)
      byBucket.set(item.bucketId, list)
    }

    let deleted = 0
    const failed: StorageCleanupTarget[] = []

    for (const [bucketId, items] of byBucket.entries()) {
      const paths = items.map(item => item.objectPath)
      let removed = false
      let lastError = 'Unknown storage deletion failure'

      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const { error } = await this.supabase.storage.from(bucketId).remove(paths)
          if (!error || isNotFoundError(error.message)) {
            removed = true
            break
          }
          lastError = error.message || lastError
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err)
        }
        if (attempt < 2) {
          await new Promise(resolve => setTimeout(resolve, 150))
        }
      }

      if (removed) {
        deleted += items.length
      } else {
        this.logger.error(
          `Immediate Storage cleanup failed for bucket=${bucketId} paths=[${paths.join(', ')}]: ${lastError}`,
        )
        failed.push(...items.map(item => ({ ...item, reason: `${item.reason}: ${lastError}`.slice(0, 200) })))
      }
    }

    const enqueued = failed.length > 0 ? await this.enqueue(failed) : 0
    return { deleted, enqueued }
  }

  /** Lists and removes/enqueues all objects under a user's folder prefix inside a bucket. */
  async deleteUserFolder(bucketId: string, userId: string, reason: string): Promise<{ deleted: number; enqueued: number }> {
    try {
      const { data: objects, error } = await this.supabase.storage.from(bucketId).list(userId, { limit: 100 })
      if (error) {
        this.logger.error(`Failed to list Storage folder ${bucketId}/${userId}: ${error.message}`)
        throw new Error(error.message)
      }
      if (!objects || objects.length === 0) return { deleted: 0, enqueued: 0 }
      const targets = objects
        .filter(obj => obj?.name)
        .map(obj => ({
          bucketId,
          objectPath: `${userId}/${obj.name}`,
          studentId: userId,
          reason,
        }))
      return this.deleteOrEnqueue(targets)
    } catch (err) {
      throw err instanceof Error ? err : new Error(String(err))
    }
  }

  async enqueue(targets: StorageCleanupTarget[]): Promise<number> {
    if (targets.length === 0) return 0
    const now = new Date().toISOString()
    const rows = targets.map(t => ({
      bucket_id: t.bucketId,
      object_path: t.objectPath,
      student_id: t.studentId ?? null,
      reason: t.reason,
      status: 'pending',
      next_attempt: now,
      updated_at: now,
    }))
    const { error } = await this.supabase.admin
      .from('storage_cleanup_tasks')
      .upsert(rows, { onConflict: 'bucket_id,object_path' })
    if (error) {
      this.logger.error(`Failed to enqueue storage_cleanup_tasks: ${error.message}`)
      return 0
    }
    return rows.length
  }

  async processPendingTasks(): Promise<number> {
    const { data: tasks, error } = await this.supabase.admin.rpc('claim_storage_cleanup')
    if (error) throw new Error(`Storage cleanup claim failed: ${error.message}`)
    const list = tasks || []
    await Promise.all(
      list.map(async (task: any) => {
        let failure: string | null = null
        try {
          const { error: removeError } = await this.supabase.storage.from(task.bucket_id).remove([task.object_path])
          if (removeError && !isNotFoundError(removeError.message)) {
            failure = removeError.message
          }
        } catch (err) {
          failure = err instanceof Error ? err.message : 'Storage object removal failed'
        }
        const { error: ackError } = await this.supabase.admin.rpc('finish_storage_cleanup', {
          p_id: task.id,
          p_fence: task.fence,
          p_error: failure,
        })
        if (ackError) {
          this.logger.warn(`Storage cleanup acknowledgement failed; lease will retry: ${ackError.message}`)
        }
      }),
    )
    return list.length
  }
}
