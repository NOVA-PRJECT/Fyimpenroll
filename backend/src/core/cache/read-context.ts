import { AsyncLocalStorage } from 'node:async_hooks'

export interface TimingSpan {
  name: string
  dur: number
  desc?: string
}

export interface RequestMetrics {
  cacheHits: number
  cacheMisses: number
  cacheErrors: number
  cacheMs: number
  dbQueries: number
  dbMs: number
  spans: TimingSpan[]
}

export interface ReadContext {
  force: boolean
  scope: string
  actorId?: string
  cacheReferences?: boolean
  verifiedCampusSettings?: Record<string, unknown>
  pending: Map<string, Promise<unknown>>
  metrics?: RequestMetrics
}

export function createRequestMetrics(): RequestMetrics {
  return { cacheHits: 0, cacheMisses: 0, cacheErrors: 0, cacheMs: 0, dbQueries: 0, dbMs: 0, spans: [] }
}

export function recordTimingSpan(name: string, dur: number, desc?: string): void {
  readContext.getStore()?.metrics?.spans.push({ name, dur, desc })
}

export function formatServerTiming(metrics: RequestMetrics, totalMs: number, authMs?: number): string {
  const parts = [`total;dur=${totalMs.toFixed(1)}`]
  if (typeof authMs === 'number' && Number.isFinite(authMs)) {
    parts.push(`auth;dur=${authMs.toFixed(1)}`)
  }
  parts.push(`db;dur=${metrics.dbMs.toFixed(1)};desc="queries=${metrics.dbQueries}"`)
  parts.push(`cache;dur=${metrics.cacheMs.toFixed(1)};desc="hits=${metrics.cacheHits} misses=${metrics.cacheMisses} errors=${metrics.cacheErrors}"`)
  for (const span of metrics.spans) {
    const safeName = span.name.replace(/[^a-zA-Z0-9_-]/g, '_')
    const safeDesc = span.desc ? `;desc="${span.desc.replace(/"/g, '')}"` : ''
    parts.push(`${safeName};dur=${span.dur.toFixed(1)}${safeDesc}`)
  }
  return parts.join(', ')
}

export const readContext = new AsyncLocalStorage<ReadContext>()
export function requestOnce<T>(key: string, load: () => Promise<T>): Promise<T> {
  const context = readContext.getStore()
  if (!context) return load()
  const pending = context.pending.get(key)
  if (pending) return pending as Promise<T>
  const result = load()
  context.pending.set(key, result)
  return result
}
