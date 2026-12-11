import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Optional } from '@nestjs/common'
import { DataCacheService } from '../cache/data-cache.service'
import { databaseFetch } from '../cache/database-fetch'
import { createClient, SupabaseClient } from '@supabase/supabase-js'
import { createServerClient, parseCookieHeader, serializeCookieHeader, type CookieOptions } from '@supabase/ssr'
import type { Request, Response } from 'express'

export const RECOVERY_SESSION_COOKIE_KEY = 'fyimp-recovery-session'
const MAX_RECOVERY_COOKIE_AGE_SECONDS = 3600

function readRequestCookies(req?: Request): { name: string; value: string }[] {
  const rawHeader = req?.headers?.cookie
  if (typeof rawHeader === 'string' && rawHeader.length > 0) {
    return parseCookieHeader(rawHeader)
  }
  const parsed = (req as any)?.cookies
  if (parsed && typeof parsed === 'object') {
    return Object.entries(parsed)
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
      .map(([name, value]) => ({ name, value }))
  }
  return []
}

function appendSetCookieHeader(res: Response | undefined, serializedCookie: string) {
  if (!res) return
  if (typeof (res as any).appendHeader === 'function') {
    ;(res as any).appendHeader('Set-Cookie', serializedCookie)
    return
  }
  if (typeof res.append === 'function') {
    res.append('Set-Cookie', serializedCookie)
    return
  }
  if (typeof res.setHeader === 'function') {
    const existing = res.getHeader?.('Set-Cookie')
    const list = Array.isArray(existing)
      ? existing.map(String)
      : existing
        ? [String(existing)]
        : []
    res.setHeader('Set-Cookie', [...list, serializedCookie])
  }
}

const boundedFetch: typeof fetch = (input, init) => fetch(input, {
  ...init,
  signal: init?.signal
    ? AbortSignal.any([init.signal, AbortSignal.timeout(15000)])
    : AbortSignal.timeout(15000),
})

@Injectable()
export class SupabaseService {
  private readonly logger = new Logger(SupabaseService.name)
  private readonly supabaseUrl: string
  private readonly supabaseServiceRoleKey: string
  private readonly supabaseAnonKey: string
  private adminClientInstance: SupabaseClient
  private storageClientInstance: SupabaseClient

  constructor(private readonly configService: ConfigService, @Optional() cache?: DataCacheService) {
    this.supabaseUrl = this.configService.get<string>('SUPABASE_URL') || process.env.SUPABASE_URL || ''
    this.supabaseServiceRoleKey = this.configService.get<string>('SUPABASE_SERVICE_ROLE_KEY') || process.env.SUPABASE_SERVICE_ROLE_KEY || ''
    this.supabaseAnonKey = this.configService.get<string>('SUPABASE_ANON_KEY') || process.env.SUPABASE_ANON_KEY || ''

    if (!this.supabaseUrl || !this.supabaseServiceRoleKey) {
      this.logger.error('Missing Supabase credentials (SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY)')
    }

    this.adminClientInstance = createClient(this.supabaseUrl, this.supabaseServiceRoleKey, {
      global: {
        fetch: databaseFetch(boundedFetch, cache),
        headers: {
          Authorization: `Bearer ${this.supabaseServiceRoleKey}`,
        },
      },
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    })

    // Dedicated service-role client without databaseFetch's text() wrapper for binary Storage ops.
    this.storageClientInstance = createClient(this.supabaseUrl, this.supabaseServiceRoleKey, {
      global: {
        fetch: boundedFetch,
        headers: {
          Authorization: `Bearer ${this.supabaseServiceRoleKey}`,
        },
      },
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    })
  }

  get admin(): SupabaseClient {
    return this.adminClientInstance
  }

  get storage(): SupabaseClient['storage'] {
    return this.storageClientInstance.storage
  }

  createAuthClient(signal?: AbortSignal): SupabaseClient {
    return createClient(this.supabaseUrl, this.supabaseAnonKey, {
      global: { fetch: signal ? (input, init) => boundedFetch(input, { ...init, signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal }) : boundedFetch },
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    })
  }

  createLogoutClient(signal: AbortSignal): SupabaseClient {
    return createClient(this.supabaseUrl, this.supabaseServiceRoleKey, {
      global: { fetch: (input, init) => boundedFetch(input, { ...init, signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal }) },
      auth: { autoRefreshToken: false, persistSession: false },
    })
  }

  getClientForToken(token: string): SupabaseClient {
    return createClient(this.supabaseUrl, this.supabaseAnonKey, {
      global: {
        fetch: boundedFetch,
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    })
  }

  /**
   * Request-scoped SSR client isolated to password-recovery HttpOnly cookies so
   * existing portal auth cookies (auth_token / refresh_token) are untouched.
   */
  createRecoveryServerClient(req?: Request, res?: Response, storageKey = RECOVERY_SESSION_COOKIE_KEY): SupabaseClient {
    const isProd = process.env.NODE_ENV === 'production'
    return createServerClient(this.supabaseUrl, this.supabaseAnonKey, {
      global: { fetch: boundedFetch },
      cookieOptions: {
        name: storageKey,
        httpOnly: true,
        secure: isProd,
        sameSite: 'lax',
        path: '/',
      },
      cookies: {
        getAll() {
          return readRequestCookies(req)
        },
        setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[], headers: Record<string, string>) {
          if (!res) return
          for (const [headerName, headerValue] of Object.entries(headers || {})) {
            res.setHeader?.(headerName, headerValue)
          }
          for (const { name, value, options } of cookiesToSet) {
            const isClearing = !value || options?.maxAge === 0
            const cookieAttrs: CookieOptions = {
              ...options,
              httpOnly: true,
              secure: isProd,
              sameSite: 'lax',
              path: '/',
              maxAge: isClearing
                ? 0
                : Math.min(options?.maxAge ?? MAX_RECOVERY_COOKIE_AGE_SECONDS, MAX_RECOVERY_COOKIE_AGE_SECONDS),
            }
            appendSetCookieHeader(res, serializeCookieHeader(name, value, cookieAttrs))
          }
        },
      },
    })
  }

  hasRecoveryCookies(req?: Request, storageKey = RECOVERY_SESSION_COOKIE_KEY): boolean {
    return readRequestCookies(req).some(
      (cookie) =>
        (cookie.name === storageKey || cookie.name.startsWith(`${storageKey}.`)) &&
        Boolean(cookie.value),
    )
  }

  clearRecoveryCookies(req?: Request, res?: Response, storageKey = RECOVERY_SESSION_COOKIE_KEY): void {
    if (!res) return
    const isProd = process.env.NODE_ENV === 'production'
    const names = new Set<string>([
      storageKey,
      `${storageKey}-code-verifier`,
      `${storageKey}-flows-code-verifier`,
    ])
    for (const cookie of readRequestCookies(req)) {
      if (cookie.name === storageKey || cookie.name.startsWith(`${storageKey}.`) || cookie.name.startsWith(`${storageKey}-`)) {
        names.add(cookie.name)
      }
    }
    for (const name of names) {
      appendSetCookieHeader(
        res,
        serializeCookieHeader(name, '', {
          httpOnly: true,
          secure: isProd,
          sameSite: 'lax',
          path: '/',
          maxAge: 0,
        }),
      )
    }
  }
}
