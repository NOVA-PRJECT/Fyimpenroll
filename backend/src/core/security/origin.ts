import { ForbiddenException } from '@nestjs/common'

const DEFAULT_DEV_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:3001',
  'http://127.0.0.1:3001',
]

function normalizeOriginEntry(entry: string): string | null {
  try {
    const url = new URL(entry)
    if (url.origin === 'null') return null
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.origin
  } catch {
    return null
  }
}

export function validateOriginConfiguration(
  env: { NODE_ENV?: string; FRONTEND_URL?: string } = process.env,
): string[] {
  const isProd = env.NODE_ENV === 'production'
  const rawEntries = env.FRONTEND_URL
    ? env.FRONTEND_URL.split(',').map((o) => o.trim()).filter(Boolean)
    : []

  if (isProd) {
    if (rawEntries.length === 0) {
      throw new Error('FRONTEND_URL must be configured with one or more HTTPS origins in production')
    }
    const normalized: string[] = []
    for (const entry of rawEntries) {
      const origin = normalizeOriginEntry(entry)
      if (!origin || !origin.startsWith('https://')) {
        throw new Error(`Invalid production FRONTEND_URL entry: must be an HTTPS origin`)
      }
      if (!normalized.includes(origin)) normalized.push(origin)
    }
    return normalized
  }

  if (rawEntries.length === 0) {
    return [...DEFAULT_DEV_ORIGINS]
  }

  const normalized: string[] = []
  for (const entry of rawEntries) {
    const origin = normalizeOriginEntry(entry)
    if (origin && !normalized.includes(origin)) normalized.push(origin)
  }
  return normalized.length > 0 ? normalized : [...DEFAULT_DEV_ORIGINS]
}

export function getAllowedFrontendOrigins(): string[] {
  return validateOriginConfiguration()
}

export function getPrimaryFrontendOrigin(): string {
  const allowed = getAllowedFrontendOrigins()
  return allowed[0] || DEFAULT_DEV_ORIGINS[0]
}

export function isAllowedCorsOrigin(origin: string): boolean {
  const parsedOrigin = normalizeOriginEntry(origin)
  if (!parsedOrigin) return false
  return getAllowedFrontendOrigins().includes(parsedOrigin)
}

export function assertAllowedMutatingOrigin(request: {
  headers?: Record<string, unknown>
  method?: string
}): void {
  const mutatingMethods = new Set(['POST', 'PUT', 'DELETE', 'PATCH'])
  const method = (request.method || '').toUpperCase()
  if (!mutatingMethods.has(method)) return

  const isProd = process.env.NODE_ENV === 'production'
  const secFetchSite = String(request.headers?.['sec-fetch-site'] || '').toLowerCase()
  if (secFetchSite === 'cross-site' && isProd) {
    throw new ForbiddenException('Cross-site request rejected')
  }

  const originHeader = String(request.headers?.['origin'] || request.headers?.['referer'] || '').trim()
  if (!originHeader) {
    // Allow non-browser callers (native mobile clients, server-to-server proxies).
    return
  }

  const parsedOrigin = normalizeOriginEntry(originHeader)
  if (!parsedOrigin) {
    if (isProd) throw new ForbiddenException('Cross-site request rejected')
    return
  }

  const allowedOrigins = getAllowedFrontendOrigins()
  if (!allowedOrigins.includes(parsedOrigin) && isProd) {
    throw new ForbiddenException('Cross-site request rejected')
  }
}
