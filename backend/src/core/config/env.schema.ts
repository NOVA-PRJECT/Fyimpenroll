import { z } from 'zod'
import { validateOriginConfiguration } from '../security/origin'

const OptionalNonEmpty = z.string().trim().min(1).optional()

const BackendEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).optional().default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).optional().default(4000),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).optional().default(0),
  RUN_REVIEW_WORKER: z.enum(['true', 'false']).optional(),
  FRONTEND_URL: z.string().optional(),
  SUPABASE_URL: OptionalNonEmpty,
  SUPABASE_SERVICE_ROLE_KEY: OptionalNonEmpty,
  SUPABASE_ANON_KEY: OptionalNonEmpty,
  UPSTASH_REDIS_REST_URL: OptionalNonEmpty,
  UPSTASH_REDIS_REST_TOKEN: OptionalNonEmpty,
  EXPORT_MAX_ROWS: z.coerce.number().int().min(1).max(100000).optional(),
  EXPORT_MAX_CELLS: z.coerce.number().int().min(1).optional(),
}).passthrough()

/**
 * Validates backend startup environment without printing secret values.
 * Enforces strict required keys and HTTPS FRONTEND_URL when NODE_ENV=production.
 */
export function validateBackendEnv(rawEnv: Record<string, unknown>): Record<string, unknown> {
  const normalized: Record<string, unknown> = { ...rawEnv }
  for (const key of [
    'SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY',
    'SUPABASE_ANON_KEY',
    'UPSTASH_REDIS_REST_URL',
    'UPSTASH_REDIS_REST_TOKEN',
    'RUN_REVIEW_WORKER',
    'EXPORT_MAX_ROWS',
    'EXPORT_MAX_CELLS',
  ]) {
    if (normalized[key] === '') normalized[key] = undefined
  }

  const parsed = BackendEnvSchema.safeParse(normalized)
  const issues: string[] = []

  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = issue.path.length > 0 ? issue.path.join('.') : 'env'
      issues.push(`${key}: ${issue.message}`)
    }
  } else {
    const env = parsed.data
    const hasRedisUrl = Boolean(env.UPSTASH_REDIS_REST_URL)
    const hasRedisToken = Boolean(env.UPSTASH_REDIS_REST_TOKEN)
    if (hasRedisUrl !== hasRedisToken) {
      issues.push('UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN must be configured together')
    }

    if (env.NODE_ENV === 'production') {
      for (const requiredKey of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_ANON_KEY'] as const) {
        if (!env[requiredKey]) {
          issues.push(`${requiredKey}: required in production`)
        }
      }
      if (env.SUPABASE_URL) {
        try {
          const url = new URL(env.SUPABASE_URL)
          if (url.protocol !== 'https:') issues.push('SUPABASE_URL: must use https:// in production')
        } catch {
          issues.push('SUPABASE_URL: must be a valid URL')
        }
      }
      try {
        validateOriginConfiguration({ NODE_ENV: env.NODE_ENV, FRONTEND_URL: env.FRONTEND_URL })
      } catch (err) {
        issues.push(`FRONTEND_URL: ${err instanceof Error ? err.message : 'invalid production origin configuration'}`)
      }
    }
  }

  if (issues.length > 0) {
    throw new Error(`Invalid backend environment configuration (${issues.join('; ')})`)
  }

  return rawEnv
}
