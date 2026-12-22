'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Hash,
  Loader2,
  LogOut,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react'
import {
  expectedRegisterYear,
  isValidRegisterNumber,
  matchesDepartmentLetters,
  normalizeRegisterNumber,
  registerNumberErrorMessage,
} from '@fyimp/contracts'
import PortalHeader from '@/components/portal/PortalHeader'
import PortalFooter from '@/components/portal/PortalFooter'
import LoadingState from '@/components/LoadingState'
import { useBfcacheGuard } from '@/core/hooks/useBfcacheGuard'
import { logoutPortal } from '@/core/security/logout'
import { sessionRedirect } from '@/core/security/session-response'
import styles from './register-number.module.css'

interface RegisterNumberStatus {
  value: string | null
  valid: boolean
  required: boolean
  department_code: string | null
  academic_year_joined: number | null
  expected_prefix: string | null
  format_hint: string
}

type SegmentState = 'idle' | 'ok' | 'bad'

function segmentClass(state: SegmentState) {
  if (state === 'ok') return `${styles.segment} ${styles.segmentOk}`
  if (state === 'bad') return `${styles.segment} ${styles.segmentBad}`
  return styles.segment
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
        if (redirect && redirect !== '/dashboard/student/register-number') {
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
    return () => {
      active = false
      controller.abort()
    }
  }, [router, retry])

  const normalized = normalizeRegisterNumber(value)
  const deptPart = normalized.slice(0, 2)
  const yearPart = normalized.slice(2, 4)
  const progPart = normalized.slice(4, 8)
  const serialPart = normalized.slice(8, 11)

  const expectedYear = expectedRegisterYear(status?.academic_year_joined)
  const deptState: SegmentState = deptPart.length < 2
    ? 'idle'
    : /^[A-Z]{2}$/.test(deptPart) && matchesDepartmentLetters(deptPart, status?.department_code)
      ? 'ok'
      : 'bad'
  const yearState: SegmentState = yearPart.length < 2
    ? 'idle'
    : /^\d{2}$/.test(yearPart) && (!expectedYear || yearPart === expectedYear)
      ? 'ok'
      : 'bad'
  const progState: SegmentState = progPart.length < 4
    ? 'idle'
    : /^[A-Z]{4}$/.test(progPart)
      ? 'ok'
      : 'bad'
  const serialState: SegmentState = serialPart.length < 3
    ? 'idle'
    : /^\d{3}$/.test(serialPart)
      ? 'ok'
      : 'bad'

  const formatValid = status
    ? isValidRegisterNumber(normalized, status.department_code ?? undefined, status.academic_year_joined ?? undefined)
    : false
  const hint = status?.format_hint || registerNumberErrorMessage(status?.department_code, status?.academic_year_joined)
  const showFieldError = normalized.length > 0 && !formatValid && (
    normalized.length === 11 || deptState === 'bad' || yearState === 'bad' || progState === 'bad' || serialState === 'bad'
  )
  const currentUpper = (status?.value ?? '').trim().toUpperCase()
  const isChanged = normalized !== currentUpper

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
      if (redirect && redirect !== '/dashboard/student/register-number') {
        router.replace(redirect)
        return
      }
      if (!res.ok) {
        setError(Array.isArray(data?.message) ? data.message.join(', ') : (data?.message || 'Could not save register number.'))
        return
      }
      setStatus(data.register_number)
      setValue(data.register_number?.value ?? normalized)
      setNotice('Register number saved. Returning to your dashboard…')
      router.replace('/dashboard/student')
    } catch {
      setError('Connection interrupted. Check your connection and try again.')
    } finally {
      setSaving(false)
    }
  }

  async function handleLogout() {
    setLoggingOut(true)
    try {
      await logoutPortal()
    } finally {
      setLoggingOut(false)
    }
  }

  return (
    <div className={styles.pageWrapper}>
      <PortalHeader variant="none" />
      <main className={styles.mainContent}>
        <section className={styles.card} aria-labelledby="register-number-heading">
          {loading ? (
            <div className={styles.loadingBody}>
              <LoadingState message="Checking register number…" />
            </div>
          ) : loadError ? (
            <div className={styles.cardBody}>
              <div className={styles.errorBox} role="alert">
                <AlertCircle size={18} className={styles.alertIcon} />
                <span>{loadError}</span>
              </div>
              <div className={styles.actions}>
                <button type="button" onClick={() => setRetry(n => n + 1)} className={styles.primaryBtn}>
                  <RefreshCw size={16} /> Retry
                </button>
              </div>
            </div>
          ) : status && (
            <>
              <header className={styles.cardHeader}>
                <div className={styles.headerTop}>
                  <span className={styles.iconTile} aria-hidden="true">
                    <Hash size={20} />
                  </span>
                  <span className={status.required ? styles.badgeRequired : styles.badgeOptional}>
                    {status.required ? <><ShieldAlert size={13} /> Required · Sem 2+</> : 'Edit anytime'}
                  </span>
                </div>
                <h1 id="register-number-heading" className={styles.title}>
                  {status.required ? 'Update your register number' : 'Edit register number'}
                </h1>
                <p className={styles.subtitle}>
                  {status.required
                    ? 'Semester 2 and higher students must enter their official university register number before opening the dashboard.'
                    : 'Keep your university register number up to date. Changes must match the 11-character format and your joining year.'}
                </p>
              </header>

              <form onSubmit={handleSubmit} className={styles.cardBody} noValidate>
                <div className={styles.metaGrid} aria-label="Current student details">
                  <div className={`${styles.metaItem} ${styles.metaItemWide}`}>
                    <span className={styles.metaLabel}>Current saved value</span>
                    <span className={styles.metaValue}>{status.value || 'Not set'}</span>
                  </div>
                  <div className={styles.metaItem}>
                    <span className={styles.metaLabel}>Department</span>
                    <span className={styles.metaValue}>{status.department_code || '—'}</span>
                  </div>
                  <div className={styles.metaItem}>
                    <span className={styles.metaLabel}>Joined</span>
                    <span className={styles.metaValue}>{status.academic_year_joined || '—'}</span>
                  </div>
                </div>

                {status.required && (
                  <div className={styles.warningBox} role="status">
                    <ShieldAlert size={18} className={styles.alertIcon} />
                    <span>Your current value does not match the official format yet. Save a valid register number to unlock your dashboard.</span>
                  </div>
                )}

                <div className={styles.fieldGroup}>
                  <div className={styles.labelRow}>
                    <label htmlFor="register-number-input" className={styles.label}>
                      University Register Number
                    </label>
                    <span className={`${styles.counter} ${normalized.length === 11 && formatValid ? styles.counterDone : ''}`}>
                      {normalized.length} / 11
                    </span>
                  </div>

                  <div className={styles.inputWrap}>
                    <input
                      id="register-number-input"
                      type="text"
                      inputMode="text"
                      enterKeyHint="done"
                      autoCapitalize="characters"
                      autoComplete="off"
                      spellCheck={false}
                      maxLength={11}
                      value={value}
                      onChange={e => {
                        setValue(e.target.value.replace(/\s+/g, '').toUpperCase())
                        setError('')
                        setNotice('')
                      }}
                      placeholder={status.expected_prefix ? `${status.expected_prefix}ICSR024` : 'IT25ICSR024'}
                      aria-describedby="register-number-hint register-number-segments"
                      aria-invalid={showFieldError}
                      className={`${styles.input} ${formatValid ? styles.inputValid : showFieldError ? styles.inputInvalid : ''}`}
                    />
                    {(formatValid || showFieldError) && (
                      <span
                        className={`${styles.inputIcon} ${formatValid ? styles.iconValid : styles.iconInvalid}`}
                        aria-hidden="true"
                      >
                        {formatValid ? <CheckCircle2 size={19} /> : <AlertCircle size={19} />}
                      </span>
                    )}
                  </div>

                  <div className={styles.inputActions}>
                    <p id="register-number-hint" className={styles.hintText}>{hint}</p>
                    {(value.length > 0 && (isChanged || !currentUpper)) && (
                      <button
                        type="button"
                        className={styles.textBtn}
                        disabled={saving}
                        onClick={() => {
                          setValue(currentUpper)
                          setError('')
                          setNotice('')
                        }}
                      >
                        <RotateCcw size={13} style={{ display: 'inline', marginRight: 4, verticalAlign: '-2px' }} />
                        {currentUpper ? 'Reset' : 'Clear'}
                      </button>
                    )}
                  </div>
                </div>

                <div id="register-number-segments" className={styles.segments} aria-label="Register number parts">
                  <div className={segmentClass(deptState)}>
                    <span className={styles.segmentValue}>{deptPart.padEnd(2, '·')}</span>
                    <span className={styles.segmentLabel}>Dept (2)</span>
                  </div>
                  <div className={segmentClass(yearState)}>
                    <span className={styles.segmentValue}>{yearPart.padEnd(2, '·')}</span>
                    <span className={styles.segmentLabel}>Year ({expectedYear || '2'})</span>
                  </div>
                  <div className={segmentClass(progState)}>
                    <span className={styles.segmentValue}>{progPart.padEnd(4, '·')}</span>
                    <span className={styles.segmentLabel}>Code (4)</span>
                  </div>
                  <div className={segmentClass(serialState)}>
                    <span className={styles.segmentValue}>{serialPart.padEnd(3, '·')}</span>
                    <span className={styles.segmentLabel}>Roll (3)</span>
                  </div>
                </div>

                {(error || showFieldError) && (
                  <div role="alert" className={styles.errorBox}>
                    <AlertCircle size={18} className={styles.alertIcon} />
                    <span>{error || hint}</span>
                  </div>
                )}

                {notice && (
                  <div role="status" className={styles.successBox}>
                    <CheckCircle2 size={18} className={styles.alertIcon} />
                    <span>{notice}</span>
                  </div>
                )}

                <div className={styles.actions}>
                  {status.required ? (
                    <button
                      type="button"
                      onClick={handleLogout}
                      disabled={loggingOut || saving}
                      className={styles.secondaryBtn}
                    >
                      <LogOut size={16} /> {loggingOut ? 'Signing out…' : 'Sign out'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => router.push('/dashboard/student')}
                      disabled={saving}
                      className={styles.secondaryBtn}
                    >
                      <ArrowLeft size={16} /> Back to dashboard
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={saving || !formatValid}
                    className={styles.primaryBtn}
                  >
                    {saving && <Loader2 size={16} className={styles.spinner} />}
                    {status.required ? 'Save & continue' : 'Save register number'}
                  </button>
                </div>
              </form>
            </>
          )}
        </section>
      </main>
      <PortalFooter />
    </div>
  )
}
