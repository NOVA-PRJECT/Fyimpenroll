import { Injectable, BadRequestException, InternalServerErrorException, UnauthorizedException } from '@nestjs/common'
import type { Request, Response } from 'express'
import { SupabaseService } from '../database/supabase.service'
import { AuthUser, Role } from '../auth/types'
import { assertAuthProviderAvailable, authProviderCall } from '../auth/provider-error'
import { AuditLoggerService } from '../logging/audit-logger.service'
import { assertPasswordNotCompromised } from './password-security'
import { getPrimaryFrontendOrigin } from './origin'
import {
  RecoveryConfirmSchema,
  RecoveryRequestSchema,
  RecoveryUpdatePasswordSchema,
  ChangePasswordSchema,
} from '@fyimp/contracts'
@Injectable()
export class AccountPasswordService {
  constructor(private readonly supabase: SupabaseService, private readonly auditLogger: AuditLoggerService) {}
  async changePassword(currentPassword: string, newPassword: string, user: AuthUser) {
    const parsed = ChangePasswordSchema.safeParse({ current_password: currentPassword, new_password: newPassword })
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0].message)
    if (!currentPassword || !newPassword) {
      throw new BadRequestException('Current password and new password are required.')
    }
    if (currentPassword === newPassword) {
      throw new BadRequestException({ code: 'PASSWORD_UNCHANGED', field: 'new_password', message: 'Your new password must be different from your current password.' })
    }

    // 1. Verify current password
    const verifyAuthClient = this.supabase.createAuthClient()
    const { error: verifyError } = await authProviderCall(verifyAuthClient.auth.signInWithPassword({
      email: user.email,
      password: currentPassword,
    }))
    assertAuthProviderAvailable(verifyError)

    if (verifyError) {
      if (!verifyError.code || verifyError.code === 'invalid_credentials') {
        throw new BadRequestException({ code: 'CURRENT_PASSWORD_INCORRECT', field: 'current_password', message: 'Current password is incorrect. Check it and try again.' })
      }
      throw new BadRequestException({ code: 'PASSWORD_VERIFICATION_FAILED', message: 'Your current password could not be verified. Sign in again or contact your campus administrator.' })
    }

    await assertPasswordNotCompromised(newPassword)
    // 2. Update to new password in Supabase Auth.
    // NOTE (R02): Mark pending_profile_sync: true as server-trusted proof before clearing must_change_password
    const { error: pwError } = await authProviderCall(this.supabase.admin.auth.admin.updateUserById(
      user.userId,
      {
        password: newPassword,
        app_metadata: {
          role: user.role,
          department_id: user.department_id,
          campus_id: user.campus_id,
          must_change_password: true,
          pending_profile_sync: true,
        },
      },
    ))

    assertAuthProviderAvailable(pwError)
    if (pwError) {
      const code = pwError.code === 'same_password' ? 'PASSWORD_UNCHANGED' : pwError.code === 'weak_password' ? 'PASSWORD_TOO_WEAK' : 'NEW_PASSWORD_REJECTED'
      const message = code === 'PASSWORD_UNCHANGED' ? 'Your new password must be different from your current password.'
        : code === 'PASSWORD_TOO_WEAK' ? 'Choose a stronger new password. Avoid common or previously leaked passwords.'
        : 'The new password was not accepted. Choose a different password and try again.'
      throw new BadRequestException({ code, field: 'new_password', message })
    }

    // 3. Clear flag in database profile if student
    if (user.role === 'student') {
      const { error: flagError } = await this.supabase.admin
        .from('students')
        .update({ must_change_password: false })
        .eq('id', user.userId)

      if (flagError) {
        return {
          success: false,
          code: 'SYNC_FAILED',
          message: 'Password updated in auth system, but student profile synchronization failed. Please retry synchronization.',
          canRetrySync: true,
        }
      }
    }

    // 4. Since database sync succeeded, clear must_change_password and pending_profile_sync in Auth metadata
    const { error: metadataError } = await this.supabase.admin.auth.admin.updateUserById(user.userId, {
      app_metadata: {
        role: user.role,
        department_id: user.department_id,
        campus_id: user.campus_id,
        must_change_password: false,
        pending_profile_sync: false,
      },
    })

    if (metadataError) return { success: false, code: 'SYNC_FAILED', canRetrySync: true, message: 'Password updated; authentication metadata synchronization needs retry.' }

    // 5. Sign in to obtain fresh session tokens
    const refreshAuthClient = this.supabase.createAuthClient()
    const { data: signInData } = await refreshAuthClient.auth.signInWithPassword({
      email: user.email,
      password: newPassword,
    })

    await this.auditLogger.log({
      eventType: 'password_changed',
      userId: user.userId,
      userRole: user.role,
      action: 'user changed password',
      resourceType: 'user',
      resourceId: user.userId,
      status: 'success',
      ipAddress: 'authenticated_session',
    })

    return {
      success: true,
      token: signInData?.session?.access_token,
      refreshToken: signInData?.session?.refresh_token,
      expiresIn: signInData?.session?.expires_in,
      message: 'Password changed successfully',
    }
  }

  // ── Password Reset Flow (PKCE + SSR Cookie Session) ─────────────────────────

  async requestPasswordRecovery(req: Request | undefined, res: Response | undefined, body: unknown) {
    const parsed = RecoveryRequestSchema.safeParse(body)
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0]?.message || 'Please enter a valid email address.')
    }

    const email = parsed.data.email.trim().toLowerCase()
    const recoveryClient = this.supabase.createRecoveryServerClient(req, res)
    const redirectTo = `${getPrimaryFrontendOrigin()}/reset-password/confirm`

    const { error } = await authProviderCall(
      recoveryClient.auth.resetPasswordForEmail(email, { redirectTo }),
    )
    assertAuthProviderAvailable(error)

    return {
      success: true,
      message: 'If an account is registered for that email, a password reset link has been sent.',
    }
  }

  async verifyRecoveryToken(req: Request | undefined, res: Response | undefined, body: unknown) {
    const parsed = RecoveryConfirmSchema.safeParse(body)
    if (!parsed.success) {
      throw new BadRequestException('A valid recovery token and type=recovery are required.')
    }

    const serverClient = this.supabase.createRecoveryServerClient(req, res)
    const { data: recovered, error: recoveryError } = await authProviderCall(
      serverClient.auth.verifyOtp({
        token_hash: parsed.data.token_hash,
        type: 'recovery',
      }),
    )
    assertAuthProviderAvailable(recoveryError)

    if (recoveryError || !recovered?.user || !recovered.session) {
      this.supabase.clearRecoveryCookies(req, res)
      throw new UnauthorizedException({
        code: 'RECOVERY_TOKEN_INVALID',
        message: 'This recovery link is invalid, expired, or has already been used. Request a new link.',
      })
    }

    return { verified: true }
  }

  async hasActiveRecoverySession(req: Request | undefined, res: Response | undefined) {
    if (!this.supabase.hasRecoveryCookies(req)) {
      return { authenticated: false }
    }

    const serverClient = this.supabase.createRecoveryServerClient(req, res)
    const { data, error } = await authProviderCall(serverClient.auth.getUser())
    assertAuthProviderAvailable(error)

    if (error || !data?.user) {
      this.supabase.clearRecoveryCookies(req, res)
      return { authenticated: false }
    }

    return { authenticated: true }
  }

  private async getVerifiedRecoveryUser(req: Request | undefined, res: Response | undefined) {
    if (!this.supabase.hasRecoveryCookies(req)) {
      throw new UnauthorizedException({
        code: 'RECOVERY_SESSION_EXPIRED',
        message: 'Your password recovery session has expired. Request a new password reset link.',
      })
    }

    const serverClient = this.supabase.createRecoveryServerClient(req, res)
    const { data, error } = await authProviderCall(serverClient.auth.getUser())
    assertAuthProviderAvailable(error)

    if (error || !data?.user) {
      this.supabase.clearRecoveryCookies(req, res)
      throw new UnauthorizedException({
        code: 'RECOVERY_SESSION_EXPIRED',
        message: 'Your password recovery session has expired. Request a new password reset link.',
      })
    }

    return { serverClient, user: data.user }
  }

  private async syncRecoveredAccountFlags(
    userId: string,
    role: Role,
    appMetadata: Record<string, any>,
  ): Promise<{ success: boolean; code?: string; canRetrySync?: boolean; message?: string }> {
    const needsMetadataReset =
      appMetadata.must_change_password === true || appMetadata.pending_profile_sync === true

    if (role === 'student') {
      const { error: studentError } = await this.supabase.admin
        .from('students')
        .update({ must_change_password: false })
        .eq('id', userId)

      if (studentError) {
        await this.supabase.admin.auth.admin
          .updateUserById(userId, {
            app_metadata: { ...appMetadata, must_change_password: true, pending_profile_sync: true },
          })
          .catch(() => {})
        return {
          success: false,
          code: 'SYNC_FAILED',
          canRetrySync: true,
          message: 'Password was updated in authentication system, but student profile synchronization failed. Please retry synchronization.',
        }
      }
    }

    if (needsMetadataReset) {
      const { error: metadataError } = await this.supabase.admin.auth.admin.updateUserById(userId, {
        app_metadata: {
          ...appMetadata,
          must_change_password: false,
          pending_profile_sync: false,
        },
      })

      if (metadataError) {
        return {
          success: false,
          code: 'SYNC_FAILED',
          canRetrySync: true,
          message: 'Password updated; authentication metadata synchronization needs retry.',
        }
      }
    }

    return { success: true }
  }

  async updatePasswordFromRecoverySession(req: Request | undefined, res: Response | undefined, body: unknown) {
    const parsed = RecoveryUpdatePasswordSchema.safeParse(body)
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0]?.message || 'A valid new password of 8–256 characters is required.')
    }

    await assertPasswordNotCompromised(parsed.data.newPassword)

    const { serverClient, user } = await this.getVerifiedRecoveryUser(req, res)
    const userId = user.id
    const appMetadata = { ...(user.app_metadata || {}) }
    const role = (appMetadata.role as Role) || 'student'

    const { error: updateError } = await authProviderCall(
      serverClient.auth.updateUser({ password: parsed.data.newPassword }),
    )
    assertAuthProviderAvailable(updateError)

    if (updateError) {
      if (updateError.status === 401 || updateError.status === 403 || updateError.code === 'session_not_found') {
        this.supabase.clearRecoveryCookies(req, res)
        throw new UnauthorizedException({
          code: 'RECOVERY_SESSION_EXPIRED',
          message: 'Your password recovery session has expired. Request a new password reset link.',
        })
      }
      const code =
        updateError.code === 'same_password'
          ? 'PASSWORD_UNCHANGED'
          : updateError.code === 'weak_password'
            ? 'PASSWORD_TOO_WEAK'
            : 'NEW_PASSWORD_REJECTED'
      const message =
        code === 'PASSWORD_UNCHANGED'
          ? 'Your new password must be different from your current password.'
          : code === 'PASSWORD_TOO_WEAK'
            ? 'Choose a stronger new password. Avoid common or previously leaked passwords.'
            : 'The new password was not accepted. Choose a different password and try again.'
      throw new BadRequestException({ code, field: 'new_password', message })
    }

    const syncResult = await this.syncRecoveredAccountFlags(userId, role, appMetadata)
    if (!syncResult.success) {
      return syncResult
    }

    await serverClient.auth.signOut({ scope: 'local' }).catch(() => {})
    this.supabase.clearRecoveryCookies(req, res)

    await this.auditLogger
      .log({
        eventType: 'password_reset',
        userId,
        userRole: role,
        action: 'user reset password via recovery',
        resourceType: 'user',
        resourceId: userId,
        status: 'success',
        ipAddress: req?.ip || req?.socket?.remoteAddress || 'recovery_session',
      })
      .catch(() => {})

    return { success: true, message: 'Password updated successfully.' }
  }

  async syncRecoveryPasswordStatus(req: Request | undefined, res: Response | undefined) {
    const { serverClient, user } = await this.getVerifiedRecoveryUser(req, res)
    const result = await this.syncPasswordStatus(user.id)
    if (result.success) {
      await serverClient.auth.signOut({ scope: 'local' }).catch(() => {})
      this.supabase.clearRecoveryCookies(req, res)
    }
    return result
  }

  async completePasswordReset(_untrustedUserId: string | undefined, _body?: { newPassword?: string; token_hash?: string }) {
    throw new BadRequestException('Direct password reset submission is disabled. Verify your recovery link via /api/auth/recovery/confirm first.')
  }

  async syncPasswordStatus(userId: string) {
    // Allows safe retry of synchronization ONLY after Auth password update succeeded (R02)
    const { data: authUserData, error: userError } = await this.supabase.admin.auth.admin.getUserById(userId)
    if (userError || !authUserData?.user) {
      throw new BadRequestException('User authentication record not found.')
    }

    const authUser = authUserData.user
    const role = (authUser.app_metadata?.role as Role) || 'student'

    // Server-trusted proof check (R02): caller cannot call sync without prior verified Auth update
    const hasPendingSync = authUser.app_metadata?.pending_profile_sync === true
    if (!hasPendingSync) {
      throw new BadRequestException('No verified pending password update found for synchronization. Please complete the password change process.')
    }

    if (role === 'student') {
      const { error: studentError } = await this.supabase.admin
        .from('students')
        .update({ must_change_password: false })
        .eq('id', userId)

      if (studentError) {
        return {
          success: false,
          code: 'SYNC_FAILED',
          message: 'Student profile synchronization failed on retry. Please try again.',
          canRetrySync: true,
        }
      }
    }

    // Database update succeeded: clear metadata flags
    const { error: authError } = await this.supabase.admin.auth.admin.updateUserById(userId, {
      app_metadata: {
        ...(authUser.app_metadata || {}),
        must_change_password: false,
        pending_profile_sync: false,
      },
    })

    if (authError) {
      throw new InternalServerErrorException('Failed to update authentication metadata on sync retry.')
    }

    return { success: true, message: 'Password synchronization complete.' }
  }
}
