'use client'

export const dynamic = 'force-dynamic'

import { useState, useEffect, Suspense } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import PortalHeader from '@/components/portal/PortalHeader'
import PortalFooter from '@/components/portal/PortalFooter'
import {
  checkRecoverySession,
  confirmRecoveryToken,
  isValidRecoveryTokenFormat,
  retryRecoveryProfileSync,
  submitRecoveredPassword,
} from '@/core/security/password-recovery'
import {
  getChecks,
  getPasswordLevel,
  validatePassword,
} from '@/core/validation/passwordValidation'
import { AlertCircle, ArrowLeft, ArrowRight, Circle, CircleCheck, CircleX, Eye, EyeOff, Info, KeyRound, Link2Off, LoaderCircle, Lock, LockKeyhole, ShieldCheck, X } from 'lucide-react'

function ConfirmResetForm() {
  const router = useRouter()
  const searchParams = useSearchParams()

  const [status, setStatus] = useState<'checking' | 'confirm_link' | 'ready' | 'error'>('checking')
  const [errorMessage, setErrorMessage] = useState('')
  const [confirmError, setConfirmError] = useState('')
  const [verifying, setVerifying] = useState(false)
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [canRetrySync, setCanRetrySync] = useState(false)
  const tokenHash = searchParams.get('token_hash') || ''
  const typeParam = searchParams.get('type') || ''
  const linkStatus = searchParams.get('status') || ''

  useEffect(() => {
    let active = true

    async function initialize() {
      // Idempotent cookie check supports page reloads & React StrictMode without consuming the token.
      const { authenticated } = await checkRecoverySession()
      if (!active) return

      if (authenticated) {
        setStatus('ready')
        if (window.location.search.includes('token_hash')) {
          window.history.replaceState(window.history.state, '', `${window.location.pathname}?verified=1`)
        }
        return
      }

      if (linkStatus === 'invalid' || linkStatus === 'expired') {
        setStatus('error')
        setErrorMessage('Request a new password reset link. This link is invalid, expired, or has already been used.')
        return
      }

      if (isValidRecoveryTokenFormat(tokenHash) && (!typeParam || typeParam === 'recovery')) {
        setStatus('confirm_link')
      } else {
        setStatus('error')
        setErrorMessage('Request a new password reset link. This link does not contain valid recovery proof.')
      }
    }

    initialize()
    return () => {
      active = false
    }
  }, [tokenHash, typeParam, linkStatus])

  const checks = getChecks(password)
  const passwordLevel = getPasswordLevel(password)

  async function handleConfirmLink() {
    if (verifying) return
    setConfirmError('')
    setVerifying(true)
    try {
      const res = await confirmRecoveryToken(tokenHash, typeParam || 'recovery')
      const data = await res.json().catch(() => ({}))
      if (res.ok && data.verified) {
        window.history.replaceState(window.history.state, '', `${window.location.pathname}?verified=1`)
        setStatus('ready')
        return
      }
      if (res.status === 400 || res.status === 401) {
        setStatus('error')
        setErrorMessage(data.message || 'This recovery link is invalid, expired, or has already been used.')
        return
      }
      setConfirmError(data.message || 'Unable to verify recovery link right now. Please try again.')
    } catch (err: unknown) {
      setConfirmError((err instanceof Error ? err.message : '') || 'Unable to verify recovery link right now. Please try again.')
    } finally {
      setVerifying(false)
    }
  }

  async function handleRetrySync() {
    if (submitting) return
    setSubmitting(true)
    setSubmitError('')
    try {
      const syncRes = await retryRecoveryProfileSync()
      const syncData = await syncRes.json().catch(() => ({}))
      if (syncRes.status === 401) {
        setStatus('error')
        setErrorMessage(syncData.message || 'Your password recovery session has expired. Please request a new reset link.')
        setSubmitting(false)
        return
      }
      if (!syncRes.ok || syncData.success === false) {
        setSubmitError(syncData.message || 'Synchronization retry failed. Please try again.')
        setSubmitting(false)
        return
      }

      router.replace(
        '/login?message=Password%20updated%20successfully.%20Please%20log%20in%20with%20your%20new%20password.',
      )
    } catch (err: unknown) {
      setSubmitError((err instanceof Error ? err.message : '') || 'Synchronization request failed. Please check your connection.')
      setSubmitting(false)
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (submitting) return
    setSubmitError('')
    setCanRetrySync(false)

    const validation = validatePassword(password, confirmPassword)
    if (!validation.valid) {
      setSubmitError(
        validation.errors.new_password ||
          validation.errors.confirm_password ||
          'Please verify your password requirements.',
      )
      return
    }

    setSubmitting(true)

    try {
      const resetRes = await submitRecoveredPassword(password)
      const resetData = await resetRes.json().catch(() => ({}))

      if (resetRes.status === 401) {
        setStatus('error')
        setErrorMessage(resetData.message || 'Your password recovery session has expired. Request a new password reset link.')
        setSubmitting(false)
        return
      }

      if (!resetRes.ok || resetData.success === false) {
        const errorMsg =
          resetData.message ||
          'Password update could not be completed. Please try again.'
        setSubmitError(errorMsg)
        setCanRetrySync(resetData.canRetrySync === true)
        setSubmitting(false)
        return
      }

      router.replace(
        '/login?message=Password%20updated%20successfully.%20Please%20log%20in%20with%20your%20new%20password.',
      )
    } catch (err: unknown) {
      setSubmitError((err instanceof Error ? err.message : '') || 'An unexpected error occurred. Please try again.')
      setSubmitting(false)
    }
  }

  // ── Checking / Loading State ──────────────────────────────────────────────
  if (status === 'checking') {
    return (
      <div className="w-full max-w-[460px] flex flex-col items-center">
        <div className="w-full bg-[color:var(--portal-surface,white)] rounded-xl shadow-md overflow-hidden relative border border-[color:var(--portal-strong-border,#E2E8F0)]">
          <div className="bg-[color:var(--portal-primary,#082042)] py-7 px-8 text-center">
            <div className="w-10 h-10 rounded-full bg-white/10 mx-auto mb-3.5 flex items-center justify-center">
              <LoaderCircle size={20} className="text-[color:var(--portal-warning-text,#f7bd40)] animate-spin shrink-0" aria-hidden="true" />
            </div>
            <h1 className="font-serif text-2xl text-white font-medium tracking-tight">
              Verifying Reset Link
            </h1>
            <div className="w-12 h-0.5 bg-[#E0A92C] mx-auto my-3 rounded-full" />
            <p className="text-xs text-[color:var(--portal-info-text,#dce9ff)] max-w-xs mx-auto leading-relaxed">
              Validating your security session with Kannur University...
            </p>
          </div>
        </div>
      </div>
    )
  }

  // ── Scanner-Safe Confirmation Step (requires explicit POST action) ─────────
  if (status === 'confirm_link') {
    return (
      <div className="w-full max-w-[460px] flex flex-col items-center">
        <div className="w-full bg-[color:var(--portal-surface,white)] rounded-xl shadow-md overflow-hidden relative border border-[color:var(--portal-strong-border,#E2E8F0)]">
          <div className="bg-[color:var(--portal-primary,#082042)] py-7 px-8 text-center">
            <div className="w-10 h-10 rounded-full bg-white/10 mx-auto mb-3.5 flex items-center justify-center">
              <ShieldCheck size={20} className="text-[color:var(--portal-warning-text,#f7bd40)] shrink-0" aria-hidden="true" />
            </div>
            <h1 className="font-serif text-2xl text-white font-medium tracking-tight">
              Confirm Password Reset
            </h1>
            <div className="w-12 h-0.5 bg-[#E0A92C] mx-auto my-3 rounded-full" />
            <p className="text-xs text-[color:var(--portal-info-text,#dce9ff)] max-w-xs mx-auto leading-relaxed">
              Click below to verify your single-use recovery link and continue to set a new password.
            </p>
          </div>

          <div className="p-6 md:p-8 space-y-5 bg-[color:var(--portal-surface,white)]">
            {confirmError && (
              <div className="rounded-lg p-3.5 flex items-start gap-3 text-xs bg-[color:var(--portal-danger-bg,#ffdad6)] border border-[color:var(--portal-danger-border,#ba1a1a)]/30 text-[color:var(--portal-danger-text,#93000a)]">
                <AlertCircle size={18} className="text-[color:var(--portal-danger-text,#ba1a1a)] mt-0.5 shrink-0" aria-hidden="true" />
                <span className="flex-1 leading-relaxed">{confirmError}</span>
              </div>
            )}

            <button
              type="button"
              onClick={handleConfirmLink}
              disabled={verifying}
              className="w-full h-11 bg-[color:var(--portal-primary,#082042)] hover:bg-[color:var(--portal-primary,#0B192C)] text-white text-xs font-semibold uppercase tracking-wider rounded-lg transition-colors flex items-center justify-center gap-2 shadow-sm active:scale-[0.99] cursor-pointer disabled:opacity-75 disabled:cursor-not-allowed"
            >
              {verifying ? (
                <>
                  <LoaderCircle size={16} className="animate-spin shrink-0" aria-hidden="true" />
                  <span>Verifying Reset Link...</span>
                </>
              ) : (
                <>
                  <span>Continue to Reset Password</span>
                  <ArrowRight size={16} className="shrink-0" aria-hidden="true" />
                </>
              )}
            </button>

            <div className="pt-1 text-center">
              <Link
                href="/login"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[color:var(--portal-muted,#44474e)] hover:text-[color:var(--portal-brand-text,#082042)] transition-colors py-1"
              >
                <ArrowLeft size={16} className="shrink-0" aria-hidden="true" />
                <span>Back to Sign In</span>
              </Link>
            </div>
          </div>
        </div>
      </div>
    )
  }

  // ── Step D: Expired / Invalid Link State ───────────────────────────────────
  if (status === 'error') {
    return (
      <div className="w-full max-w-[460px] flex flex-col items-center">
        <div className="w-full bg-[color:var(--portal-surface,white)] rounded-xl shadow-md overflow-hidden relative border border-[color:var(--portal-strong-border,#E2E8F0)]">
          <div className="bg-[color:var(--portal-primary,#082042)] py-7 px-8 text-center">
            <div className="w-10 h-10 rounded-full bg-white/10 mx-auto mb-3.5 flex items-center justify-center">
              <Link2Off size={20} className="text-[color:var(--portal-warning-text,#f7bd40)] shrink-0" aria-hidden="true" />
            </div>
            <h1 className="font-serif text-2xl text-white font-medium tracking-tight">
              Link Expired
            </h1>
            <div className="w-12 h-0.5 bg-[#E0A92C] mx-auto my-3 rounded-full" />
            <p className="text-xs text-[color:var(--portal-info-text,#dce9ff)] max-w-xs mx-auto leading-relaxed">
              {errorMessage || 'This reset link has expired or has already been used.'}
            </p>
          </div>
          <div className="p-6 md:p-8 space-y-4 bg-[color:var(--portal-surface,white)]">
            {/* Anti-Spam Bot Pre-fetch Tip */}
            <div className="p-3.5 bg-[color:var(--portal-warning-bg,#fffbeb)] border border-[color:var(--portal-warning-border,#fde68a)]/80 rounded-lg text-left text-xs text-amber-950 leading-relaxed flex items-start gap-2.5">
              <Info size={18} className="text-[color:var(--portal-warning-text,#d97706)] shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong>Spam Folder Notice:</strong> If this email arrived in your{' '}
                <strong>Spam</strong> or <strong>Junk</strong> folder, your email provider
                may have automatically scanned the link and consumed the single-use token.
                Please request a new link and <strong>move the email to your Inbox</strong>{' '}
                before opening it.
              </span>
            </div>

            <Link
              href="/reset-password"
              className="w-full h-11 bg-[color:var(--portal-primary,#082042)] hover:bg-[color:var(--portal-primary,#0B192C)] text-white text-xs font-semibold uppercase tracking-wider rounded-lg transition-colors flex items-center justify-center gap-2 shadow-sm"
            >
              <span>Request a new link</span>
              <ArrowRight size={16} className="shrink-0" aria-hidden="true" />
            </Link>
            <div className="pt-1 text-center">
              <Link
                href="/login"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[color:var(--portal-muted,#44474e)] hover:text-[color:var(--portal-brand-text,#082042)] transition-colors"
              >
                <ArrowLeft size={16} className="shrink-0" aria-hidden="true" />
                <span>Back to Sign In</span>
              </Link>
            </div>
          </div>
        </div>
      </div>
    )
  }

  // ── Step E: Password Reset Form ───────────────────────────────────────────
  return (
    <div className="w-full max-w-[460px] flex flex-col items-center">
      <div className="w-full bg-[color:var(--portal-surface,white)] rounded-xl shadow-md overflow-hidden relative border border-[color:var(--portal-strong-border,#E2E8F0)]">
        {/* Header */}
        <div className="bg-[color:var(--portal-primary,#082042)] py-7 px-8 text-center">
          <div className="w-10 h-10 rounded-full bg-white/10 mx-auto mb-3.5 flex items-center justify-center">
            <KeyRound size={20} className="text-[color:var(--portal-warning-text,#f7bd40)] shrink-0" aria-hidden="true" />
          </div>
          <h1 className="font-serif text-2xl text-white font-medium tracking-tight">
            Set New Password
          </h1>
          <div className="w-12 h-0.5 bg-[#E0A92C] mx-auto my-3 rounded-full" />
          <p className="text-xs text-[color:var(--portal-info-text,#dce9ff)] max-w-xs mx-auto leading-relaxed">
            Choose a strong password for your FYIMP portal account.
          </p>
        </div>

        {/* Body */}
        <div className="p-6 md:p-8 space-y-5 bg-[color:var(--portal-surface,white)]">
          {/* Submit Error Banner */}
          {submitError && (
            <div className="rounded-lg p-3.5 flex flex-col gap-2.5 text-xs bg-[color:var(--portal-danger-bg,#ffdad6)] border border-[color:var(--portal-danger-border,#ba1a1a)]/30 text-[color:var(--portal-danger-text,#93000a)]">
              <div className="flex items-start gap-3">
                <AlertCircle size={18} className="text-[color:var(--portal-danger-text,#ba1a1a)] mt-0.5 shrink-0" aria-hidden="true" />
                <span className="flex-1 leading-relaxed">{submitError}</span>
                <button
                  type="button"
                  onClick={() => setSubmitError('')}
                  aria-label="Dismiss error"
                  className="text-[color:var(--portal-danger-text,#93000a)] hover:opacity-70"
                >
                  <X size={16} className="shrink-0" aria-hidden="true" />
                </button>
              </div>
              {canRetrySync && (
                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    onClick={handleRetrySync}
                    disabled={submitting}
                    className="px-3 py-1.5 bg-[#ba1a1a] text-white font-medium text-xs rounded hover:bg-[#93000a] disabled:opacity-50 transition-colors shadow-sm"
                  >
                    {submitting ? 'Retrying Synchronization...' : 'Retry Synchronization'}
                  </button>
                </div>
              )}
            </div>
          )}

          <form className="space-y-5" onSubmit={handleSubmit}>
            {/* New Password Field */}
            <div className="flex flex-col gap-1.5">
              <label
                className="text-[11px] font-bold text-[color:var(--portal-muted,#44474e)] uppercase tracking-wider"
                htmlFor="newPassword"
              >
                New Password
              </label>
              <div className="h-11 px-3.5 bg-[color:var(--portal-info-bg,#EEF3FB)] border border-[color:var(--portal-strong-border,#CBD5E1)] rounded-lg text-sm focus-within:bg-[color:var(--portal-surface,white)] focus-within:border-[color:var(--portal-info-border,#082042)] focus-within:ring-2 focus-within:ring-[color:var(--portal-info-border,#082042)]/15 flex items-center gap-2.5 transition-all">
                <Lock size={18} className="text-[color:var(--portal-muted,#75777f)] shrink-0" aria-hidden="true" />
                <input
                  id="newPassword"
                  type={showPassword ? 'text' : 'password'}
                  className="text-sm text-[color:var(--portal-brand-text,#0B192C)] placeholder:text-[color:var(--portal-muted,#75777f)] w-full bg-transparent outline-none border-none p-0 focus:ring-0"
                  placeholder="Min. 10 characters"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value)
                    setSubmitError('')
                  }}
                  autoComplete="new-password"
                  disabled={submitting}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="text-[color:var(--portal-muted,#75777f)] hover:text-[color:var(--portal-brand-text,#082042)] transition-colors shrink-0"
                  tabIndex={-1}
                >
                  {showPassword ? <EyeOff size={18} className="shrink-0" aria-hidden="true" /> : <Eye size={18} className="shrink-0" aria-hidden="true" />}
                </button>
              </div>

              {/* Strength Level Label */}
              {password && passwordLevel && (
                <div className="flex items-center gap-2 mt-0.5">
                  <span
                    className="text-[11px] font-bold uppercase tracking-wider px-2 py-0.5 rounded border"
                    style={{
                      color: passwordLevel.color,
                      backgroundColor: passwordLevel.bg,
                      borderColor: passwordLevel.border,
                    }}
                  >
                    {passwordLevel.label}
                  </span>
                </div>
              )}

              {/* Requirement Checklist */}
              {password && (
                <ul className="mt-1 space-y-1">
                  {checks.map((c) => (
                    <li key={c.label} className="flex items-center gap-2 text-[11px]">
                      {c.met ? <CircleCheck size={14} className="shrink-0" aria-hidden="true" style={{ color: c.met ? "var(--portal-success-text,#22c55e)" : "var(--portal-info-text,#94a3b8)" }} /> : <Circle size={14} className="shrink-0" aria-hidden="true" style={{ color: c.met ? "var(--portal-success-text,#22c55e)" : "var(--portal-info-text,#94a3b8)" }} />}
                      <span style={{ color: c.met ? "var(--portal-success-text,#166534)" : "var(--portal-muted,#64748b)" }}>{c.label}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Confirm Password Field */}
            <div className="flex flex-col gap-1.5">
              <label
                className="text-[11px] font-bold text-[color:var(--portal-muted,#44474e)] uppercase tracking-wider"
                htmlFor="confirmPassword"
              >
                Confirm New Password
              </label>
              <div className="h-11 px-3.5 bg-[color:var(--portal-info-bg,#EEF3FB)] border border-[color:var(--portal-strong-border,#CBD5E1)] rounded-lg text-sm focus-within:bg-[color:var(--portal-surface,white)] focus-within:border-[color:var(--portal-info-border,#082042)] focus-within:ring-2 focus-within:ring-[color:var(--portal-info-border,#082042)]/15 flex items-center gap-2.5 transition-all">
                <LockKeyhole size={18} className="text-[color:var(--portal-muted,#75777f)] shrink-0" aria-hidden="true" />
                <input
                  id="confirmPassword"
                  type={showConfirm ? 'text' : 'password'}
                  className="text-sm text-[color:var(--portal-brand-text,#0B192C)] placeholder:text-[color:var(--portal-muted,#75777f)] w-full bg-transparent outline-none border-none p-0 focus:ring-0"
                  placeholder="Repeat your password"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value)
                    setSubmitError('')
                  }}
                  autoComplete="new-password"
                  disabled={submitting}
                />
                <button
                  type="button"
                  onClick={() => setShowConfirm(!showConfirm)}
                  aria-label={showConfirm ? 'Hide confirmation password' : 'Show confirmation password'}
                  className="text-[color:var(--portal-muted,#75777f)] hover:text-[color:var(--portal-brand-text,#082042)] transition-colors shrink-0"
                  tabIndex={-1}
                >
                  {showConfirm ? <EyeOff size={18} className="shrink-0" aria-hidden="true" /> : <Eye size={18} className="shrink-0" aria-hidden="true" />}
                </button>
              </div>

              {/* Match indicator */}
              {confirmPassword && (
                <p
                  className="text-[11px] flex items-center gap-1.5 mt-0.5"
                  style={{ color: password === confirmPassword ? "var(--portal-success-text,#16a34a)" : "var(--portal-danger-text,#dc2626)" }}
                >
                  {password === confirmPassword ? <CircleCheck size={13} className="shrink-0" aria-hidden="true" /> : <CircleX size={13} className="shrink-0" aria-hidden="true" />}
                  {password === confirmPassword ? 'Passwords match' : 'Passwords do not match'}
                </p>
              )}
            </div>

            {/* Submit Button */}
            <button
              className="w-full h-11 bg-[color:var(--portal-primary,#082042)] hover:bg-[color:var(--portal-primary,#0B192C)] text-white text-xs font-semibold uppercase tracking-wider rounded-lg transition-colors flex items-center justify-center gap-2 shadow-sm active:scale-[0.99] cursor-pointer disabled:opacity-75 disabled:cursor-not-allowed"
              type="submit"
              disabled={submitting}
            >
              {submitting ? (
                <>
                  <LoaderCircle size={16} className="animate-spin shrink-0" aria-hidden="true" />
                  <span>Updating Password...</span>
                </>
              ) : (
                <>
                  <span>Set New Password</span>
                  <ArrowRight size={16} className="shrink-0" aria-hidden="true" />
                </>
              )}
            </button>
          </form>

          <div className="pt-1 text-center">
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[color:var(--portal-muted,#44474e)] hover:text-[color:var(--portal-brand-text,#082042)] transition-colors py-1"
            >
              <ArrowLeft size={16} className="shrink-0" aria-hidden="true" />
              <span>Back to Sign In</span>
            </Link>
          </div>
        </div>
      </div>

      <div className="mt-6 text-center text-xs text-[color:var(--portal-muted,#64748b)]">
        Need help?{' '}
        <a
          href="mailto:itcentre@kannuruniversity.ac.in"
          className="font-medium text-[color:var(--portal-info-text,#334155)] underline underline-offset-2 hover:text-[color:var(--portal-brand-text,#082042)] transition-colors"
        >
          Contact support
        </a>
      </div>
    </div>
  )
}

export default function ConfirmResetPage() {
  return (
    <div className="bg-[color:var(--portal-canvas,#f8f9ff)] font-sans text-[color:var(--portal-brand-text,#0b1c30)] min-h-screen flex flex-col justify-between selection:bg-[color:var(--portal-warning-bg,#ffdea4)] selection:text-[color:var(--portal-warning-text,#261900)]">
      <PortalHeader
        rightAction={
          <Link
            href="/login"
            className="text-xs font-medium text-[color:var(--portal-info-text,#475569)] hover:text-[color:var(--portal-brand-text,#0f172a)] transition-colors inline-flex items-center gap-1.5"
          >
            <ArrowLeft size={16} className="shrink-0" aria-hidden="true" />
            <span>Back to Sign In</span>
          </Link>
        }
      />

      <main className="w-full flex-1 bg-[color:var(--portal-canvas,#f8f9ff)] flex items-center justify-center p-4 md:p-6">
        <div className="flex flex-col w-full">
          <div className="w-full flex items-center justify-center py-6 md:py-10">
            <Suspense
              fallback={
                <div className="w-full max-w-[460px]">
                  <div className="w-full bg-[color:var(--portal-surface,white)] rounded-xl shadow-md border border-[color:var(--portal-strong-border,#E2E8F0)] overflow-hidden">
                    <div className="bg-[color:var(--portal-primary,#082042)] py-7 px-8 text-center">
                      <div className="w-10 h-10 rounded-full bg-white/10 mx-auto mb-3.5 flex items-center justify-center">
                        <LoaderCircle size={20} className="text-[color:var(--portal-warning-text,#f7bd40)] animate-spin shrink-0" aria-hidden="true" />
                      </div>
                      <h1 className="font-serif text-2xl text-white font-medium tracking-tight">
                        Verifying Link
                      </h1>
                      <div className="w-12 h-0.5 bg-[#E0A92C] mx-auto my-3 rounded-full" />
                    </div>
                    <div className="p-6 text-center">
                      <p className="text-xs text-[color:var(--portal-muted,#75777f)]">Verifying your reset link...</p>
                    </div>
                  </div>
                </div>
              }
            >
              <ConfirmResetForm />
            </Suspense>
          </div>
        </div>
      </main>

      <PortalFooter />
    </div>
  )
}
