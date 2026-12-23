import { Injectable, Logger } from '@nestjs/common'
import { SupabaseService } from '../database/supabase.service'
import { formatSafeError } from './safe-error'

@Injectable()
export class ServerLoggerService {
  private readonly logger = new Logger(ServerLoggerService.name)

  constructor(private readonly supabase: SupabaseService) {}

  async logServerError(
    route: string,
    error: unknown,
    context?: { userId?: string; method?: string; body?: unknown; [key: string]: unknown },
  ): Promise<void> {
    const errorMessage = formatSafeError(error)
    const safeRoute = route.split(/[?#]/)[0].replace(/\b[0-9a-f-]{36}\b/gi, ':id')
    this.logger.error(`[${safeRoute}] ${errorMessage}`)

    try {
      const { error: dbError } = await this.supabase.admin.from('system_logs').insert({
        log_type: 'server_error',
        status: 'failure',
        route: safeRoute,
        error_message: errorMessage,
        error_stack: null,
        user_id: null,
        metadata: /^(GET|POST|PUT|PATCH|DELETE)$/.test(context?.method ?? '') ? { method: context?.method } : {},
      })

      if (dbError) this.logger.warn(`Failed to persist server error: ${formatSafeError(dbError)}`)
    } catch {
      // Fire-and-forget: do not let logging failure crash the request
    }
  }

  error(message: string, context?: string): void {
    this.logger.error(message, context)
  }

  warn(message: string, context?: string): void {
    this.logger.warn(message, context)
  }

  log(message: string, context?: string): void {
    this.logger.log(message, context)
  }
}
