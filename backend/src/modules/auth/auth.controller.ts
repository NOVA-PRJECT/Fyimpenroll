import { dataScope } from '../../core/auth/data-scope'
import { ChangePasswordSchema, RecoveryConfirmSchema, RecoveryPasswordSchema } from '@fyimp/contracts'
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
  UnauthorizedException,
} from '@nestjs/common'
import { Request, Response } from 'express'
import { AuthService } from './auth.service'
import { AuthGuard } from '../../core/auth/guards/auth.guard'
import { CurrentUser } from '../../core/auth/decorators/current-user.decorator'
import { AuthUser } from '../../core/auth/types'
import { z } from 'zod'
import { RateLimitGuard } from '../../core/security/rate-limit.guard'
import { RateLimit } from '../../core/security/rate-limit.decorator'
import { Optional } from '@nestjs/common'
import { DashboardEntryService } from './dashboard-entry.service'
import { assertAllowedMutatingOrigin } from '../../core/security/origin'

function sanitizeRecoveryRedirect(nextParam?: string): string {
  if (typeof nextParam !== 'string') return '/reset-password/confirm'
  const trimmed = nextParam.trim()
  if (trimmed === '/reset-password/confirm') return trimmed
  return '/reset-password/confirm'
}

function setNoStoreHeaders(res: Response) {
  res.setHeader?.('Cache-Control', 'private, no-store, no-cache, must-revalidate')
  res.setHeader?.('Pragma', 'no-cache')
  res.setHeader?.('Expires', '0')
}

function clearPortalAuthCookies(res: Response) {
  res.clearCookie?.('auth_token', { path: '/' })
  res.clearCookie?.('refresh_token', { path: '/' })
  res.clearCookie?.('user_role', { path: '/' })
  res.clearCookie?.('session_ended', { path: '/' })
}

const LoginSchema = z.object({
  email: z.string().email('Invalid email address'),
  password: z.string().min(1, 'Password is required'),
  preloadDashboard: z.boolean().optional(),
})

@Controller('api/auth')
export class AuthController {
  constructor(private readonly authService: AuthService, @Optional() private readonly entry?: DashboardEntryService) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const parsed = LoginSchema.safeParse(body)
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0].message)
    }

    const ip = req.ip || req.socket?.remoteAddress || 'unknown'
    const startedAt = performance.now()
    let result: Awaited<ReturnType<AuthService['login']>>
    try {
      result = await this.authService.login(parsed.data.email, parsed.data.password, ip)
    } catch (error: any) {
      if (error?.getStatus?.() === HttpStatus.TOO_MANY_REQUESTS) {
        const payload = error.getResponse?.()
        if (payload && typeof payload === 'object' && typeof payload.retryAfterSeconds === 'number') {
          res.setHeader?.('Retry-After', String(payload.retryAfterSeconds))
        }
      }
      throw error
    }
    const authenticatedAt = performance.now()

    const cookieBase = {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax' as const,
      path: '/',
    }

    res.clearCookie('session_ended', { path: '/' })
    // Access token cookie (expires according to Supabase JWT expiresIn or 1 hr)
    res.cookie('auth_token', result.token, {
      ...cookieBase,
      maxAge: (result.expiresIn || 3600) * 1000,
    })

    // Refresh token cookie (7 days)
    if (result.refreshToken) {
      res.cookie('refresh_token', result.refreshToken, {
        ...cookieBase,
        maxAge: 60 * 60 * 24 * 7 * 1000,
      })
    }

    const dashboardEntry = parsed.data.preloadDashboard
      ? await this.entry?.load({
        userId: result.userId, email: parsed.data.email, role: result.role,
        department_id: result.department_id, campus_id: result.campus_id,
        must_change_password: result.must_change_password, consent: result.consent,
        profile_photo: result.profile_photo,
        register_number: result.register_number,
        past_registration: result.past_registration,
      }, result.redirectTo)
      : undefined

    res.setHeader?.('Server-Timing', `authentication;dur=${(authenticatedAt - startedAt).toFixed(1)}, dashboard_preload;dur=${(performance.now() - authenticatedAt).toFixed(1)}`)

    return {
      dashboardEntry,
      redirectTo: result.redirectTo,
      role: result.role,
      token: result.token,
      refreshToken: result.refreshToken,
      must_change_password: result.must_change_password,
      consent: result.consent,
      profile_photo: result.profile_photo,
      register_number: result.register_number,
      past_registration: result.past_registration,
    }
  }

  /** Routing facts only: AuthGuard already verified the account and consent. */
  @Get('session')
  @UseGuards(AuthGuard)
  session(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'private, no-store')
    return {
      dataScope: dataScope(user),
      role: user.role,
      must_change_password: !!user.must_change_password,
      consent: user.consent,
      profile_photo: user.profile_photo ?? { eligible: false, required: false, completed: true },
      register_number: user.register_number ?? {
        value: null, valid: true, required: false, department_code: null,
        academic_year_joined: null, expected_prefix: null, format_hint: '',
      },
      past_registration: user.past_registration ?? {
        enabled: false, required: false, missing_semesters: [], completed_semesters: [],
      },
    }
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Body() body: any,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    if ((req as any).cookies?.session_ended) throw new UnauthorizedException('Session has been signed out')
    const token = (req as any).cookies?.refresh_token || body?.refreshToken || body?.refresh_token
    if (typeof token !== 'string' || !token || token.length > 8192) {
      throw new BadRequestException('Refresh token is required')
    }

    const result = await this.authService.refreshSession(token)
    this.authService.assertRefreshAllowed(token)

    const cookieBase = {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax' as const,
      path: '/',
    }

    res.cookie('auth_token', result.token, {
      ...cookieBase,
      maxAge: (result.expiresIn || 3600) * 1000,
    })

    if (result.refreshToken) {
      res.cookie('refresh_token', result.refreshToken, {
        ...cookieBase,
        maxAge: 60 * 60 * 24 * 7 * 1000,
      })
    }

    return {
      token: result.token,
      refreshToken: result.refreshToken,
      role: result.role,
      must_change_password: result.must_change_password,
      register_number: result.register_number,
    }
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const startedAt = performance.now()
    const ip = req.ip || req.socket?.remoteAddress || 'unknown'
    const authHeader = (req.headers as any).authorization as string | undefined
    let token = (req as any).cookies?.auth_token || (authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : undefined)
    let user = (req as any).user as AuthUser | undefined

    const refreshToken = (req as any).cookies?.refresh_token
    const userWithToken = user ? { ...user, token: user.token || token } : token
    const result = await this.authService.logout(userWithToken, ip, { startedAt,
      refreshToken: typeof refreshToken === 'string' && refreshToken.length <= 8192 ? refreshToken : undefined })

    // This fence survives a delayed response from an older refresh request.
    res.cookie('session_ended', '1', { path: '/', sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 7 * 86400000 })
    res.clearCookie('auth_token', { path: '/' })
    res.clearCookie('refresh_token', { path: '/' })
    res.clearCookie('user_role', { path: '/' })
    res.setHeader?.('Server-Timing', `authentication;dur=${result.timings.authentication.toFixed(1)}, revocation;dur=${result.timings.revocation.toFixed(1)}, audit;dur=${result.timings.audit.toFixed(1)}, logout;dur=${(performance.now() - startedAt).toFixed(1)}`)

    return { success: result.success, revoked: result.revoked }
  }

  @Get('profile')
  @UseGuards(AuthGuard)
  async getProfile(@CurrentUser() user: AuthUser) {
    return this.authService.getProfile(user)
  }

  @Post('change-password')
  @UseGuards(AuthGuard, RateLimitGuard)
  @RateLimit('password_change')
  @HttpCode(HttpStatus.OK)
  async changePassword(
    @Body() body: unknown,
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const parsed = ChangePasswordSchema.safeParse(body)
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0].message)
    }

    const result = await this.authService.changePassword(
      parsed.data.current_password,
      parsed.data.new_password,
      user,
    )

    if (result.token) {
      const cookieBase = {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax' as const,
        path: '/',
      }
      res.cookie('auth_token', result.token, {
        ...cookieBase,
        maxAge: (result.expiresIn || 3600) * 1000,
      })
      if (result.refreshToken) {
        res.cookie('refresh_token', result.refreshToken, {
          ...cookieBase,
          maxAge: 60 * 60 * 24 * 7 * 1000,
        })
      }
    }

    return result
  }

  @Post('recovery/request')
  @UseGuards(RateLimitGuard)
  @RateLimit('password_change')
  @HttpCode(HttpStatus.OK)
  async requestRecovery(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    setNoStoreHeaders(res)
    return this.authService.requestPasswordRecovery(req, res, body)
  }

  /**
   * Scanner-safe confirmation landing: validates format and forwards to the
   * frontend confirmation step without calling verifyOtp on GET.
   */
  @Get('recovery/confirm')
  @UseGuards(RateLimitGuard)
  @RateLimit('admin')
  async confirmRecoveryLink(
    @Query('token_hash') tokenHash: string | undefined,
    @Query('type') type: string | undefined,
    @Query('next') next: string | undefined,
    @Res() res: Response,
  ) {
    setNoStoreHeaders(res)
    res.setHeader?.('Referrer-Policy', 'no-referrer')

    const parsed = RecoveryConfirmSchema.safeParse({ token_hash: tokenHash, type })
    if (!parsed.success) {
      return res.redirect(303, '/reset-password/confirm?status=invalid')
    }

    const safeNext = sanitizeRecoveryRedirect(next)
    return res.redirect(
      303,
      `${safeNext}?token_hash=${encodeURIComponent(parsed.data.token_hash)}&type=recovery`,
    )
  }

  @Post('recovery/confirm')
  @UseGuards(RateLimitGuard)
  @RateLimit('password_change')
  @HttpCode(HttpStatus.OK)
  async verifyRecoveryToken(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    assertAllowedMutatingOrigin(req)
    setNoStoreHeaders(res)
    const result = await this.authService.verifyRecoveryToken(req, res, body)
    clearPortalAuthCookies(res)
    return result
  }

  @Get('recovery/session')
  @HttpCode(HttpStatus.OK)
  async getRecoverySession(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    setNoStoreHeaders(res)
    return this.authService.hasActiveRecoverySession(req, res)
  }

  @Post('recovery/update-password')
  @UseGuards(RateLimitGuard)
  @RateLimit('password_change')
  @HttpCode(HttpStatus.OK)
  async updateRecoveredPassword(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    assertAllowedMutatingOrigin(req)
    setNoStoreHeaders(res)
    const result = await this.authService.updatePasswordFromRecoverySession(req, res, body)
    if (result.success) {
      clearPortalAuthCookies(res)
    }
    return result
  }

  @Post('recovery/sync-status')
  @UseGuards(RateLimitGuard)
  @RateLimit('password_change')
  @HttpCode(HttpStatus.OK)
  async syncRecoveredStatus(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    assertAllowedMutatingOrigin(req)
    setNoStoreHeaders(res)
    const result = await this.authService.syncRecoveryPasswordStatus(req, res)
    if (result.success) {
      clearPortalAuthCookies(res)
    }
    return result
  }

  @Post('complete-password-reset')
  @UseGuards(RateLimitGuard)
  @RateLimit('password_change')
  @HttpCode(HttpStatus.OK)
  async completePasswordReset(@Body() body: unknown) {
    const parsed = RecoveryPasswordSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException('A valid recovery link and new password of 8–256 characters are required')
    return this.authService.completePasswordReset(undefined, parsed.data)
  }

  @Post('sync-password-status')
  @UseGuards(AuthGuard, RateLimitGuard)
  @RateLimit('password_change')
  @HttpCode(HttpStatus.OK)
  async syncPasswordStatus(@CurrentUser() user: AuthUser) {
    return this.authService.syncPasswordStatus(user.userId)
  }
}
