export interface SafeErrorSummary {
  name: string
  code?: string
  status?: number
  message: string
}

const MAX_SAFE_MESSAGE_LENGTH = 240

/** Strip credentials, tokens, emails, UUIDs, URL query params, and control characters before logging. */
export function sanitizeErrorMessage(raw: unknown): string {
  const text = typeof raw === 'string'
    ? raw
    : raw instanceof Error
      ? raw.message
      : raw && typeof raw === 'object' && 'message' in raw && typeof (raw as any).message === 'string'
        ? (raw as any).message
        : ''
  if (!text) return ''
  return text
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [redacted]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[jwt]')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[email]')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[id]')
    .replace(/(https?:\/\/[^\s?#]+)\?[^\s#]*/gi, '$1?[redacted]')
    .replace(/((?:apikey|api_key|token|secret|password|authorization)=)[^&\s;,]+/gi, '$1[redacted]')
    .trim()
    .slice(0, MAX_SAFE_MESSAGE_LENGTH)
}

export function summarizeSafeError(error: unknown): SafeErrorSummary {
  const record = error && typeof error === 'object' ? (error as Record<string, unknown>) : null
  const name = error instanceof Error
    ? error.name
    : typeof record?.name === 'string' && record.name.trim()
      ? record.name.trim().slice(0, 64)
      : 'Error'
  const rawCode = record?.code
  const code = (typeof rawCode === 'string' || typeof rawCode === 'number')
    ? String(rawCode).trim().slice(0, 48)
    : undefined
  const rawStatus = record?.status ?? record?.statusCode
  const status = typeof rawStatus === 'number' && Number.isInteger(rawStatus) && rawStatus >= 100 && rawStatus <= 599
    ? rawStatus
    : undefined
  const message = sanitizeErrorMessage(error) || 'Unexpected error'
  return { name, ...(code ? { code } : {}), ...(status ? { status } : {}), message }
}

export function formatSafeError(error: unknown): string {
  const summary = summarizeSafeError(error)
  const meta = [summary.name, summary.code ? `code=${summary.code}` : '', summary.status ? `status=${summary.status}` : '']
    .filter(Boolean)
    .join(' ')
  return `${meta}: ${summary.message}`
}

export function getRetryAfterSeconds(resetMs: number | undefined, nowMs = Date.now(), fallbackSeconds = 60): number {
  if (typeof resetMs !== 'number' || !Number.isFinite(resetMs)) return fallbackSeconds
  return Math.max(1, Math.ceil((resetMs - nowMs) / 1000))
}

export function formatRetryWait(retryAfterSeconds: number): string {
  const seconds = Math.max(1, Math.ceil(retryAfterSeconds))
  if (seconds < 60) return `${seconds} second${seconds === 1 ? '' : 's'}`
  const minutes = Math.ceil(seconds / 60)
  return `${minutes} minute${minutes === 1 ? '' : 's'}`
}
