import { ForbiddenException } from '@nestjs/common'

const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:3001',
  'http://127.0.0.1:3001',
]

export function getAllowedFrontendOrigins(): string[] {
  const configured = process.env.FRONTEND_URL
    ? process.env.FRONTEND_URL.split(',').map((o) => o.trim()).filter(Boolean)
    : []
  return configured.length > 0 ? configured : DEFAULT_ALLOWED_ORIGINS
}

export function getPrimaryFrontendOrigin(): string {
  for (const candidate of getAllowedFrontendOrigins()) {
    try {
      return new URL(candidate).origin
    } catch {
      // Skip malformed entry
    }
  }
  return DEFAULT_ALLOWED_ORIGINS[0]
}

export function assertAllowedMutatingOrigin(request: {
  headers?: Record<string, unknown>
  method?: string
}): void {
  const mutatingMethods = new Set(['POST', 'PUT', 'DELETE', 'PATCH'])
  const method = (request.method || '').toUpperCase()
  if (!mutatingMethods.has(method)) return

  const secFetchSite = String(request.headers?.['sec-fetch-site'] || '').toLowerCase()
  if (secFetchSite === 'cross-site' && process.env.NODE_ENV === 'production') {
    throw new ForbiddenException('Cross-site request rejected')
  }

  const originHeader = String(request.headers?.['origin'] || request.headers?.['referer'] || '')
  if (!originHeader) {
    return
  }

  const allowedOrigins = getAllowedFrontendOrigins()
  try {
    const parsedOrigin = new URL(originHeader).origin
    const isAllowed = allowedOrigins.some((allowed) => {
      try {
        return new URL(allowed).origin === parsedOrigin
      } catch {
        return allowed === parsedOrigin
      }
    })

    if (!isAllowed && process.env.NODE_ENV === 'production') {
      throw new ForbiddenException('Cross-site request rejected')
    }
  } catch (err: any) {
    if (err instanceof ForbiddenException) throw err
  }
}
