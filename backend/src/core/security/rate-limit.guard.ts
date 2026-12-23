import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { RateLimiterService } from './rate-limiter.service'
import { RATE_LIMIT_KEY, RateLimitType } from './rate-limit.decorator'
import { formatRetryWait, getRetryAfterSeconds } from '../logging/safe-error'

const RATE_LIMIT_LABELS: Record<RateLimitType, string> = {
  admin: 'Too many requests',
  timetable: 'Too many timetable generation requests',
  registration: 'Too many registration submissions',
  register_number: 'Too many register number update attempts',
  password_change: 'Too many password update or reset attempts',
  campus_sign_in: 'Too many campus sign-in attempts',
}

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly rateLimiter: RateLimiterService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const rateLimitType = this.reflector.getAllAndOverride<RateLimitType>(RATE_LIMIT_KEY, [
      context.getHandler(),
      context.getClass(),
    ])

    if (!rateLimitType) {
      return true
    }

    const request = context.switchToHttp().getRequest()
    const user = request.user
    const ip =
      request.ip ||
      request.socket?.remoteAddress ||
      'unknown-ip'

    const identifier = user?.userId || ip

    let limiter = this.rateLimiter.adminCrudLimiter
    if (rateLimitType === 'timetable') {
      limiter = this.rateLimiter.timetableGenerateLimiter
    } else if (rateLimitType === 'registration') {
      limiter = this.rateLimiter.registrationSubmitLimiter
    } else if (rateLimitType === 'register_number') {
      limiter = this.rateLimiter.registerNumberLimiter
    } else if (rateLimitType === 'password_change') {
      limiter = this.rateLimiter.passwordChangeLimiter
    } else if (rateLimitType === 'campus_sign_in') {
      limiter = this.rateLimiter.campusSignInLimiter
    }

    const result = await this.rateLimiter.checkLimit(limiter, identifier)
    if (!result.success) {
      const retryAfterSeconds = getRetryAfterSeconds(result.reset)
      const response = context.switchToHttp().getResponse()
      response?.setHeader?.('Retry-After', String(retryAfterSeconds))
      throw new HttpException(
        {
          code: 'RATE_LIMITED',
          scope: rateLimitType,
          retryAfterSeconds,
          message: `${RATE_LIMIT_LABELS[rateLimitType] || 'Too many requests'}. Please try again in ${formatRetryWait(retryAfterSeconds)}.`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }

    return true
  }
}
