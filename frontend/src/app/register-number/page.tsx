'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { AlertCircle, ArrowLeft, CheckCircle2, Hash, Loader2, LogOut, RefreshCw } from 'lucide-react'
import {
  isValidRegisterNumber,
  normalizeRegisterNumber,
  registerNumberErrorMessage,
} from '@fyimp/contracts'
import PortalHeader from '@/components/portal/PortalHeader'
import PortalFooter from '@/components/portal/PortalFooter'
import LoadingState from '@/components/LoadingState'
import { useBfcacheGuard } from '@/core/hooks/useBfcacheGuard'
import { logoutPortal } from '@/core/security/logout'
import { sessionRedirect } from '@/core/security/session-response'

interface RegisterNumberStatus {
  value: string | null
  valid: boolean
  required: boolean
  department_code: string | null
  academic_year_joined: string | null
  expected_prefix: string | null
  format_hint: string
}

export default function RegisterNumberPage() {
  useBfcacheGuard()
  const router = useRouter()
  const [status, setStatus] = useState<RegisterNumberStatus | null>(null)
  const [value, setValue] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [loggingOut, setLoggingOut] = useState(false)
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    async function load() {
      setLoading(true)
      setLoadError('')
      try {
        const res = await fetch('/api/student/register-number', {
          cache: 'no-store',
          signal: controller.signal,
        })
        const data = await res.json().catch(() => ({}))
        const redirect = sessionRedirect(res.status, data)
        if (redirect) {
          router.replace(redirect)
          return
        }
        if (!res.ok) throw new Error(data?.message || 'Unable to load your register number.')
        if (!active) return
        setStatus(data)
        setValue(data?.value ? String(data.value).toUpperCase() : '')
      } catch (err) {
        if (active && !controller.signal.aborted) {
          setLoadError(err instanceof Error ? err.message : 'Unable to reach the server. Please retry.')
        }
      } finally {
        if (active && !controller.signal.aborted) setLoading(false)
      }
    }
    void load()
    return () => { active = false; controller.abort() }
  }, [router, retry])

  const normalized = normalizeRegisterNumber(value)
  const formatValid = status
    ? isValidRegisterNumber(normalized, status.department_code ?? undefined, status.academic_year_joined ?? undefined)
    : false
  const hint = status?.format_hint || registerNumberErrorMessage(status?.department_code, status?.academic_year_joined)

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (saving || !status) return
    if (!formatValid) {
      setError(hint)
      return
    }
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const res = await fetch('/api/student/register-number', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ register_number: normalized }),
      })
      const data = await res.json().catch(() => ({}))
      const redirect = sessionRedirect(res.status, data)
      if (redirect && redirect !== '/register-number') {
        router.replace(redirect)
        return
      }
      if (!res.ok) {
        setError(Array.isArray(data?.message) ? data.message.join(', ') : (data?.message || 'Could not save register number.'))
        return
      }
      setStatus(data.register_number)
      setValue(data.register_number?.value ?? normalized)
      setNotice('Register number saved.')
      router.replace('/dashboard/student')
    } catch {
      setError('Connection interrupted. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  async function handleLogout() {
    setLoggingOut(true)
    try { await logoutPortal() } finally { setLoggingOut(false) }
  }

  return (
    <div className="min-h-screen flex flex-col bg-[color:var(--portal-surface-alt,#f8fafc)]">
      <PortalHeader variant="none" />
      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <section className="w-full max-w-lg rounded-2xl border border-[color:var(--portal-strong-border,#e2e8f0)] bg-[color:var(--portal-surface,#ffffff)] p-6 sm:p-8 shadow-sm">
          {loading ? (
            <LoadingState message="Checking register number…" />
          ) : loadError ? (
            <div className="space-y-4" role="alert">
              <div className="flex items-start gap-2 text-sm text-[color:var(--portal-danger-text,#b91c1c)]">
                <AlertCircle size={18} className="shrink-0 mt-0.5" />
                <span>{loadError}</span>
              </div>
              <button
                type="button"
                onClick={() => setRetry(n => n + 1)}
                className="inline-flex items-center gap-2 rounded-lg bg-[color:var(--portal-primary,#002147)] px-4 py-2 text-sm font-medium text-white"
              >
                <RefreshCw size={15} /> Retry
              </button>
            </div>
          ) : status && (
            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="flex items-start gap-3">
                <div className="rounded-xl bg-[color:var(--portal-info-bg,#eff6ff)] p-2.5 text-[color:var(--portal-primary,#002147)]">
                  <Hash size={22} />
                </div>
                <div>
                  <h1 className="text-xl font-semibold text-[color:var(--portal-brand-text,#0f172a)]">
                    {status.required ? 'Update your register number' : 'Edit register number'}
                  </h1>
                  <p className="mt-1 text-sm text-[color:var(--portal-muted,#475569)]">
                    {status.required
                      ? 'Semester 2 and higher students must enter their official university register number before continuing.'
                      : 'You can update your register number anytime. Changes must match your department and joining-year format.'}
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-[color:var(--portal-strong-border,#e2e8f0)] bg-[color:var(--portal-info-bg,#f8fafc)] p-3 text-xs text-[color:var(--portal-info-text,#334155)] space-y-1">
                <div><strong>Current value:</strong> <span className="font-mono">{status.value || '—'}</span></div>
                {status.department_code && <div><strong>Department code:</strong> <span className="font-mono">{status.department_code}</span></div>}
                {status.academic_year_joined && <div><strong>Academic year joined:</strong> <span className="font-mono">{status.academic_year_joined}</span></div>}
                <div><strong>Format rule:</strong> {hint}</div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="register-number-input" className="block text-sm font-medium text-[color:var(--portal-brand-text,#0f172a)]">
                  University Register Number
                </label>
                <input
                  id="register-number-input"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={11}
                  value={value}
                  onChange={e => { setValue(e.target.value.toUpperCase()); setError(''); setNotice('') }}
                  placeholder={status.expected_prefix ? `${status.expected_prefix}ICSR024` : 'IT25ICSR024'}
                  aria-invalid={value.length > 0 && !formatValid}
                  className="w-full rounded-lg border border-[color:var(--portal-strong-border,#cbd5e1)] bg-transparent px-3.5 py-2.5 font-mono text-base tracking-wider text-[color:var(--portal-brand-text,#0f172a)] focus:outline-none focus:ring-2 focus:ring-[color:var(--portal-primary,#002147)]"
                />
                {value.length > 0 && !formatValid && (
                  <p className="text-xs text-[color:var(--portal-danger-text,#b91c1c)]">{hint}</p>
                )}
              </div>

              {error && (
                <div role="alert" className="flex items-start gap-2 rounded-lg bg-[color:var(--portal-danger-bg,#fef2f2)] p-3 text-sm text-[color:var(--portal-danger-text,#b91c1c)]">
                  <AlertCircle size={17} className="shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {notice && (
                <div role="status" className="flex items-center gap-2 rounded-lg bg-[color:var(--portal-success-bg,#f0fdf4)] p-3 text-sm text-[color:var(--portal-success-text,#15803d)]">
                  <CheckCircle2 size={17} />
                  <span>{notice}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                {status.required ? (
                  <button
                    type="button"
                    onClick={handleLogout}
                    disabled={loggingOut || saving}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[color:var(--portal-strong-border,#cbd5e1)] px-3.5 py-2 text-sm text-[color:var(--portal-info-text,#334155)]"
                  >
                    <LogOut size={15} /> {loggingOut ? 'Signing out…' : 'Sign out'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => router.push('/dashboard/student')}
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[color:var(--portal-strong-border,#cbd5e1)] px-3.5 py-2 text-sm text-[color:var(--portal-info-text,#334155)]"
                  >
                    <ArrowLeft size={15} /> Back to dashboard
                  </button>
                )}
                <button
                  type="submit"
                  disabled={saving || !formatValid}
                  className="inline-flex items-center gap-2 rounded-lg bg-[color:var(--portal-primary,#002147)] px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
                >
                  {saving && <Loader2 size={15} className="animate-spin" />}
                  {status.required ? 'Save & continue' : 'Save register number'}
                </button>
              </div>
            </form>
          )}
        </section>
      </main>
      <PortalFooter />
    </div>
  )
}
