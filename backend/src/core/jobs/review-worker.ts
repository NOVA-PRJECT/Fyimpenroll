import { readContext } from '../cache/read-context'
import { formatSafeError } from '../logging/safe-error'
import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common'
import { SupabaseService } from '../database/supabase.service'
import { StorageCleanupService } from '../database/storage-cleanup.service'
import { PROFILE_PHOTO_BUCKET } from '../../modules/student/profile-photo-eligibility'
import { AllocationService } from '../../modules/allocation/allocation.service'
import { runGenerationJob } from '../../modules/timetable/solver/job'
import { getRedisClient } from '../../modules/timetable/solver/redisClient'

const MIN_IDLE_POLL_MS = 5000
const MAX_IDLE_POLL_MS = 120000

@Injectable()
export class ReviewWorker implements OnModuleDestroy {
  private readonly logger = new Logger(ReviewWorker.name)
  private stopped = false
  private controller?: AbortController
  private running?: Promise<void>
  private readonly sleepers = new Set<() => void>()
  constructor(private readonly supabase: SupabaseService, private readonly allocation: AllocationService) {}
  stop() {
    this.stopped = true
    this.controller?.abort()
    for (const wake of [...this.sleepers]) wake()
  }
  onModuleDestroy() { this.stop(); return this.running }
  run() {
    return this.running ??= this.poll()
  }
  private sleep(ms: number): Promise<void> {
    if (this.stopped) return Promise.resolve()
    return new Promise(resolve => {
      const done = () => {
        clearTimeout(timer)
        this.sleepers.delete(done)
        resolve()
      }
      const timer = setTimeout(done, ms)
      this.sleepers.add(done)
    })
  }
  private async poll() {
    const loop = async (name: 'expensiveWork' | 'cleanupAccounts', work: () => Promise<boolean>) => {
      let idleDelayMs = MIN_IDLE_POLL_MS
      while (!this.stopped) {
        let didWork = false
        try { didWork = await work() } catch (error) { this.logger.error(`Worker operation failed (${name}): ${formatSafeError(error)}`) }
        if (this.stopped) break
        if (didWork) {
          idleDelayMs = MIN_IDLE_POLL_MS
        } else {
          await this.sleep(idleDelayMs)
          idleDelayMs = Math.min(MAX_IDLE_POLL_MS, idleDelayMs * 2)
        }
      }
    }
    await Promise.all([loop('expensiveWork', () => this.expensiveWork()), loop('cleanupAccounts', () => this.cleanupAccounts())])
  }
  async cleanupAccounts(): Promise<boolean> {
    const hasStorage = typeof (this.supabase as any)?.storage?.from === 'function'
    const storageCleanup = hasStorage ? new StorageCleanupService(this.supabase) : null
    const { data: tasks, error } = await this.supabase.admin.rpc('claim_auth_cleanup')
    if (error) throw Object.assign(new Error(`Cleanup claim failed: ${error.message}`), { code: error.code })
    const authTasks = tasks || []
    await Promise.all(authTasks.map(async (task: any) => {
      let failure: string | null = null
      try {
        if (storageCleanup && (task.scope === 'campus' || task.scope === 'department')) {
          await storageCleanup.deleteUserFolder(PROFILE_PHOTO_BUCKET, task.user_id, 'account_cleanup')
        }
        const { error } = await this.supabase.admin.auth.admin.deleteUser(task.user_id)
        if (error && error.status !== 404 && error.code !== 'user_not_found') failure = error.message
      } catch (error) { failure = error instanceof Error ? error.message : 'Auth deletion failed' }
      const { error: acknowledgement } = await this.supabase.admin.rpc('finish_auth_cleanup', {
        p_id: task.id, p_fence: task.fence, p_error: failure,
      })
      if (acknowledgement) this.logger.warn(`Cleanup acknowledgement failed; lease will retry: ${formatSafeError(acknowledgement)}`)
    }))
    const storageProcessed = storageCleanup ? (await storageCleanup.processPendingTasks()) || 0 : 0
    return authTasks.length > 0 || storageProcessed > 0
  }
  async expensiveWork(): Promise<boolean> {
    const { data: job, error } = await this.supabase.admin.rpc('claim_review_job')
    if (error) throw Object.assign(new Error(`Worker claim failed: ${error.message}`), { code: error.code })
    if (!job || this.stopped) return false
    const controller = this.controller = new AbortController()
    let renewing = false
    const heartbeat = setInterval(async () => {
      if (renewing) return
      renewing = true
      try {
        const { data, error } = await this.supabase.admin.rpc('renew_review_job', { p_id: job.id, p_fence: job.fence })
        if (error || data !== true) {
          this.logger.warn(`Worker lease renewal aborted (${error ? formatSafeError(error) : 'claim lost'})`)
          controller.abort()
        }
      } catch (error) {
        this.logger.warn(`Worker lease renewal failed: ${formatSafeError(error)}`)
        controller.abort()
      } finally { renewing = false }
    }, 15000)
    let failure: string | null = null
    try {
      const user = { userId: job.actor_id, email: '', role: 'campus_director' as const, campus_id: job.campus_id, term_version: job.term_version }
      await readContext.run({ scope: 'worker:' + job.id, actorId: job.actor_id, force: false, cacheReferences: false, pending: new Map() }, async () => {
        if (job.kind === 'allocation') {
          await this.allocation.runAllocation({ academicYear: job.academic_year, semester: job.semester }, user, { runId: job.id, fencingToken: job.fence })
        } else {
          await runGenerationJob(job.id, job.academic_year, job.semester, job.actor_id, this.supabase.admin,
            getRedisClient(), job.campus_id, job.payload.dynamicConstraints || [], job.payload.rules ? { rules: job.payload.rules } : undefined,
            job.fence, job.term_version, controller.signal)
        }
      })
      if (controller.signal.aborted) failure = 'Worker stopped or claim lost'
    } catch (error) { failure = error instanceof Error ? error.message : 'Worker failed' }
    finally { clearInterval(heartbeat); this.controller = undefined }
    if (this.stopped) return false // The next process reconciles committed work or reclaims the expired lease.
    const { error: finishError } = await this.supabase.admin.rpc('finish_review_job', { p_id: job.id, p_fence: job.fence, p_error: failure })
    if (finishError) this.logger.warn(`Worker completion acknowledgement failed: ${formatSafeError(finishError)}`)
    return true
  }
}
