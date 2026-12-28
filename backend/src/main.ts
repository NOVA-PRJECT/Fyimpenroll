import { NestFactory } from '@nestjs/core'
import { randomUUID } from 'node:crypto'
import { Logger } from '@nestjs/common'
import { configureManualTimetableBodyParser } from './core/http/manual-timetable-body-parser'
import { json, NextFunction, Request, Response } from 'express'
import { AppModule } from './app.module'
import { ReviewWorker } from './core/jobs/review-worker'
import { isAllowedCorsOrigin, validateOriginConfiguration } from './core/security/origin'
// eslint-disable-next-line @typescript-eslint/no-var-requires
const cookieParser = require('cookie-parser')

async function bootstrap() {
  const logger = new Logger('Bootstrap')
  const app = await NestFactory.create(AppModule)
  // A campus draft contains every scheduled period and can exceed Express's
  // default 100 KB. Keep the larger bound specific to the manual editor API.
  configureManualTimetableBodyParser(app)
  // One submission can contain edits across the entire class and all components.
  const assessmentJson = json({ limit: '4mb' })
  app.use('/api/assessments', (req: Request, res: Response, next: NextFunction) => assessmentJson(req, res, next))

  // Match the actual ingress. Do not accept arbitrary leftmost forwarded headers.
  const proxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 0)
  if (!Number.isInteger(proxyHops) || proxyHops < 0 || proxyHops > 5) throw new Error('TRUST_PROXY_HOPS must be 0–5')
  ;(app.getHttpAdapter().getInstance() as any).set('trust proxy', proxyHops)
  app.enableShutdownHooks()
  app.use((req: any, res: any, next: any) => {
    const requestId = randomUUID()
    req.requestId = requestId
    res.setHeader('X-Request-ID', requestId)
    res.on('finish', () => {
      if (res.statusCode >= 500) logger.error(`${requestId} ${req.method} ${req.route?.path || 'unmatched'} ${res.statusCode}`)
    })
    next()
  })

  app.use(cookieParser())

  const isProd = process.env.NODE_ENV === 'production'

  // Defensive security headers and cache control
  app.use((_req: any, res: any, next: any) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate')
    res.setHeader('Pragma', 'no-cache')
    res.setHeader('Expires', '0')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
    if (isProd) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
    }
    next()
  })
  validateOriginConfiguration()

  app.enableCors({
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
      // Allow server-to-server proxies, mobile clients, and non-browser callers
      if (!origin) return callback(null, true)
      if (isAllowedCorsOrigin(origin)) return callback(null, true)

      callback(new Error(`Origin ${origin} not allowed by CORS`))
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Cookie', 'X-Refresh-Data'],
    exposedHeaders: ['Content-Disposition', 'X-Request-ID', 'Server-Timing', 'X-Data-Scope', 'X-Data-Updated-At'],
  })

  const port = process.env.PORT || 4000
  await app.listen(port, '0.0.0.0')
  if (process.env.RUN_REVIEW_WORKER === 'true') {
    void app.get(ReviewWorker).run()
    logger.log('Queue processing enabled in the API process')
  }

  logger.log(`NestJS Backend running at http://127.0.0.1:${port}`)
  logger.log(`Supabase database & auth connected`)
}

bootstrap()
