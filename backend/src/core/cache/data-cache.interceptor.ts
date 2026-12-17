import { dataScope } from '../auth/data-scope'
import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common'
import { defer, lastValueFrom, Observable } from 'rxjs'
import { canonicalDataUrl, dataReadDomains, dataChangeDomains, projectReadData } from '@fyimp/contracts'
import { DataCacheService } from './data-cache.service'
import { createRequestMetrics, formatServerTiming, readContext } from './read-context'
@Injectable()
export class DataCacheInterceptor implements NestInterceptor {
  constructor(private readonly cache: DataCacheService) {}
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest(), res = context.switchToHttp().getResponse(), user = req.user
    if (!user) return next.handle()
    const path = canonicalDataUrl(req.originalUrl || req.url)
    const scope = dataScope(user)
    res.setHeader('X-Data-Scope', scope)
    const domains = req.method === 'GET' ? dataReadDomains(path) : []
    if (/\/progress(?:\?|$)|\/export(?:\/|-)/.test(path)) return next.handle()
    const metrics = createRequestMetrics()
    const started = performance.now()
    return defer(() => readContext.run({ force: req.headers['x-refresh-data'] === '1', scope, actorId: user.userId, cacheReferences: req.method === 'GET',
      verifiedCampusSettings: req.method === 'GET' ? user.verifiedCampusSettings : undefined, pending: new Map(), metrics }, async () => {
      const emitTiming = () => {
        if (typeof res.setHeader !== 'function' || res.headersSent) return
        const value = formatServerTiming(metrics, performance.now() - started, req._authGuardMs)
        const existing = typeof res.getHeader === 'function' ? res.getHeader('Server-Timing') : undefined
        res.setHeader('Server-Timing', existing ? `${String(existing)}, ${value}` : value)
      }
      const load = () => lastValueFrom(next.handle())
      try {
        if (req.method !== 'GET') {
          const result = await load()
          if (path !== '/api/timetable/manual/preview') await this.cache.invalidate(dataChangeDomains(path))
          return result
        }
        if (readContext.getStore()!.force) await this.cache.invalidate(domains)
        if (!domains.length) return await load()
        const result = await this.cache.get(scope + ':' + path, domains,
          async () => ({ value: await load(), updatedAt: Date.now() }), readContext.getStore()!.force)
        res.setHeader('X-Data-Updated-At', String(result.updatedAt))
        return projectReadData(path, result.value)
      } finally {
        emitTiming()
      }
    }))
  }
}
