'use client'

import { useDataRevision } from '@/core/hooks/useDataRevision'
import SectionRefreshButton from '@/components/SectionRefreshButton'

import { MIN_COURSE_ENROLLMENT, currentIstYear, parseSemesterParity, semestersForParity, type SemesterParity } from '@fyimp/contracts'
import SemesterFilterButtons from '@/components/SemesterFilterButtons'
import AllocationStatusBadge from './AllocationStatusBadge'
import GraduationPanel from './GraduationPanel'

import LoadingState, { ProfilePlaceholder, LoadingIndicator } from '@/components/LoadingState'

import { Check as UiCheck, Info as UiInfo, TriangleAlert as UiTriangleAlert } from 'lucide-react'

import { useDashboardEntryFetch } from '@/core/security/useDashboardEntryFetch'
import CampusAttendanceSettings from './CampusAttendanceSettings'
import AccessibleModal from '@/components/AccessibleModal'
import DirectorNavigation, { type DirectorSection } from './DirectorNavigation'

import NavigationLink from '@/components/NavigationLink'
import { sessionRedirect } from '@/core/security/session-response'

import { logoutPortal } from '@/core/security/logout'

import { useState, useEffect, useCallback, useRef } from 'react'
import UniversityLogo from '@/components/UniversityLogo'
import { useRouter } from 'next/navigation'
import { LogOut } from 'lucide-react'
import styles from './director-dashboard.module.css'
import { useBfcacheGuard } from '@/core/hooks/useBfcacheGuard'
import { useCurrentTime } from '@/core/hooks/useCurrentTime'
import {
  utcIsoToKolkataInput,
  kolkataInputToUtcIso,
  formatKolkataDisplay,
} from '@/core/utils/dateTime'

function ConfirmAction({ title, children, action, onClose, onConfirm }: {
  title: string
  children: React.ReactNode
  action: string
  onClose: () => void
  onConfirm: () => void
}) {
  return <AccessibleModal label={title} className={styles.overlay} onClose={onClose}>
    <div className={styles.confirmDialog}>
      <h3>{title}</h3>
      {children}
      <div className={styles.actions}>
        <button type="button" className={styles.secondaryBtn} onClick={onClose}>Cancel</button>
        <button type="button" className={styles.dangerBtn} onClick={onConfirm}>{action}</button>
      </div>
    </div>
  </AccessibleModal>
}

export default function DirectorDashboard() {
  const entryFetch = useDashboardEntryFetch()
  useBfcacheGuard()
  const router = useRouter()

  const dataRevision = useDataRevision(["settings","people","jobs"])
  const [activeTab, setActiveTab] = useState<DirectorSection>('registration')

  const [directorName, setDirectorName] = useState('')
  const [campusName, setCampusName] = useState('')
  const [campusId, setCampusId] = useState('')
  const [loadingDirector, setLoadingDirector] = useState(true)
  const [settingsReady, setSettingsReady] = useState(false)
  const [settingsError, setSettingsError] = useState('')

  // Window settings state
  const [currentDeadline, setCurrentDeadline] = useState<string | null>(null)
  const [deadline, setDeadline] = useState<string | null>(null)
  const [currentAcademicYear, setCurrentAcademicYear] = useState<number | null>(null)
  const [academicYearDraft, setAcademicYearDraft] = useState<number | null>(null)
  const [currentSemesterParity, setCurrentSemesterParity] = useState<SemesterParity>('odd')
  const [showYearChangeConfirm, setShowYearChangeConfirm] = useState(false)
  const [savingWindow, setSavingWindow] = useState(false)
  const [windowSuccess, setWindowSuccess] = useState('')
  const [windowError, setWindowError] = useState('')
  const termDefaultsApplied = useRef(false)

  // Promotion state
  const currentTime = useCurrentTime(60000, currentDeadline)
  const [promoting, setPromoting] = useState(false)
  const [promoteSuccess, setPromoteSuccess] = useState('')
  const [promoteError, setPromoteError] = useState('')
  const [promoteStep, setPromoteStep] = useState<0 | 1 | 2>(0)
  const [loggingOut, setLoggingOut] = useState(false)
  const [lastPromotedAt, setLastPromotedAt] = useState<string | null>(null)
  const [termVersion, setTermVersion] = useState<number | null>(null)

  // Auto-clear promotion success message after 5 s
  useEffect(() => {
    if (!promoteSuccess) return
    const t = setTimeout(() => setPromoteSuccess(''), 5000)
    return () => clearTimeout(t)
  }, [promoteSuccess])

  // Allocation state
  const [allocationSemester, setAllocationSemester] = useState<number>(1)
  const [allocationAcademicYear, setAllocationAcademicYear] = useState<number>(currentIstYear)
  const [allocationRun, setAllocationRun] = useState<{
    id?: string
    triggered_at: string
    completed_at?: string
    fully_allocated?: number
    partially_allocated?: number
    unallocated?: number
    error_message?: string
    status?: string
    total_students?: number
    allocated_count?: number
    unresolved_count?: number
    error?: string
    result?: Record<string, unknown>
    summary?: {
      min_enrollment_threshold?: number
      dropped_courses_count?: number
      dropped_courses?: Array<{
        course_id: string
        course_code: string
        title: string
        enrolled_before_drop: number
        reassigned_count: number
        unallocated_count: number
        replacements: Array<{
          course_id: string
          course_code: string
          title: string
          student_count: number
        }>
      }>
    }
  } | null>(null)
  const [triggeringRun, setTriggeringRun] = useState(false)
  const [showRerunConfirm, setShowRerunConfirm] = useState(false)
  const [showWindowOpenWarning, setShowWindowOpenWarning] = useState(false)
  const [showCloseConfirm, setShowCloseConfirm] = useState(false)
  const [allocationError, setAllocationError] = useState('')
  const [allocationSuccess, setAllocationSuccess] = useState('')
  const [loadingAllocation, setLoadingAllocation] = useState(true)
  const allocationRequest = useRef(0)

  // Derived window status
  const windowIsOpen = currentDeadline !== null && currentTime < Date.parse(currentDeadline)
  // Keep a saved future deadline; a new window starts from the live IST clock.
  // A typed or preset value stays untouched by background settings refreshes.
  const deadlineInput = deadline ?? utcIsoToKolkataInput(windowIsOpen ? currentDeadline : new Date(currentTime))
  const academicYearInput = academicYearDraft ?? currentAcademicYear ?? currentIstYear()
  const hasTermEdit = deadline !== null || academicYearDraft !== null
  const termYearOptions = (() => {
    const baseYear = currentIstYear()
    const minYear = Math.max(2024, Math.min(baseYear - 1, currentAcademicYear ?? baseYear))
    const maxYear = baseYear + 1
    return Array.from({ length: maxYear - minYear + 1 }, (_, i) => minYear + i)
  })()

  const loadSettingsData = useCallback(async (isBackground = false) => {
    if (!isBackground) setLoadingDirector(true)
    setSettingsError('')
    try {
      const response = await entryFetch('/api/director/settings')
      const data = await response.json().catch(() => ({}))
      const destination = sessionRedirect(response.status, data)
      if (destination) { router.replace(destination); return }
      if (!response.ok || !data.settings) throw new Error('Campus settings couldn’t be loaded. Please try again.')
      setSettingsError('')
      setSettingsReady(true)


      setDirectorName(data.directorName || '')
      setCampusId(data.campusId || '')
      setCampusName(data.campusName || '')

      if (data.settings) {
        const savedYear = typeof data.settings.academic_year === 'number' ? data.settings.academic_year : null
        const savedParity = parseSemesterParity(data.settings.semester_parity)
        if (!savedParity) throw new Error('Campus semester parity couldn’t be verified. Please try again.')
        setCurrentDeadline(data.settings.deadline)
        setCurrentAcademicYear(savedYear)
        setCurrentSemesterParity(savedParity)
        setLastPromotedAt(data.settings.last_promoted_at ?? null)
        setTermVersion(data.settings.term_version ?? null)
        if (!termDefaultsApplied.current) {
          termDefaultsApplied.current = true
          if (savedYear) setAllocationAcademicYear(savedYear)
          setAllocationSemester(savedParity === 'even' ? 2 : 1)
        }
      }
    } catch (error) {
      setSettingsReady(false)
      setSettingsError(error instanceof Error ? error.message : 'Campus settings couldn’t be loaded. Please try again.')
    } finally {
      if (!isBackground) setLoadingDirector(false)
    }
  }, [router, entryFetch])

  useEffect(() => { void loadSettingsData() }, [loadSettingsData, dataRevision])

  // Academic year helper
  function getAcademicYear(): number {
    return currentAcademicYear ?? currentIstYear()
  }


  const loadAllocationStatus = useCallback(async (signal?: AbortSignal) => {
    const request = ++allocationRequest.current
    setLoadingAllocation(true)
    setAllocationError('')
    try {
      const response = await fetch(`/api/allocation/status?academicYear=${encodeURIComponent(allocationAcademicYear || getAcademicYear())}&semester=${allocationSemester}`, { signal, headers: { 'X-Refresh-Data': '1' } })
      if (!response.ok) throw new Error('Unable to load allocation status. Please refresh to retry.')
      const data = await response.json()
      if (!signal?.aborted && request === allocationRequest.current) setAllocationRun(data.run)
    } catch (error) {
      if (!signal?.aborted && request === allocationRequest.current) setAllocationError(error instanceof Error ? error.message : 'Unable to load allocation status.')
    } finally {
      if (!signal?.aborted && request === allocationRequest.current) setLoadingAllocation(false)
    }
  }, [allocationAcademicYear, allocationSemester])

  useEffect(() => {
    if (activeTab !== 'allocation') return
    const controller = new AbortController()
    void loadAllocationStatus(controller.signal)
    return () => controller.abort()
  }, [activeTab, loadAllocationStatus, dataRevision])

  useEffect(() => {
    if (activeTab !== 'allocation' || !['queued', 'running'].includes(allocationRun?.status || '')) return
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') void loadAllocationStatus() }, 5000)
    return () => clearInterval(timer)
  }, [activeTab, allocationRun?.status, loadAllocationStatus])

  function handleSetPreset(days: number) {
    setDeadline(utcIsoToKolkataInput(new Date(Date.now() + days * 24 * 60 * 60 * 1000)))
    setWindowError('')
  }

  async function handleRunAllocation() {
    if (allocationRun?.status === 'completed') {
      setAllocationError(
        'Allocation for this semester has already been completed and locked. It can only be executed once per semester per academic year.',
      )
      return
    }

    if (windowIsOpen) {
      setShowWindowOpenWarning(true)
      return
    }

    await executeRunAllocation()
  }

  async function handleCloseAndRunAllocation() {
    setShowWindowOpenWarning(false)
    setTriggeringRun(true)
    const nowIso = new Date().toISOString()
    try {
      const response = await entryFetch('/api/director/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deadline: nowIso }),
      })
      if (!response.ok) throw new Error('Registration could not be closed. Refresh settings and try again.')
      setCurrentDeadline(nowIso)
      setDeadline(null)
    } catch (error) {
      setTriggeringRun(false)
      setAllocationError(error instanceof Error ? error.message : 'Could not close registration.')
      return
    }
    await executeRunAllocation()
  }

  async function executeRunAllocation() {
    setTriggeringRun(true)
    setShowRerunConfirm(false)
    setShowWindowOpenWarning(false)
    setAllocationError('')
    setAllocationSuccess('')

    try {
      const year = allocationAcademicYear || getAcademicYear()
      const res = await fetch('/api/allocation/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          academicYear: year,
          semester: allocationSemester,
        }),
      })

      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.error || 'Failed to start course allocation')
      }

      setAllocationSuccess('Course allocation queued. Progress will update here.')
      setAllocationRun({ ...data, id: data.runId, status: 'queued', triggered_at: new Date().toISOString() })
    } catch (err: unknown) {
      setAllocationError((err instanceof Error ? err.message : '') || 'Error triggering allocation')
    } finally {
      setTriggeringRun(false)
    }
  }

  // Save window settings (F58, F59, F60)
  async function handleSaveWindow() {
    if (!deadlineInput) {
      setWindowError('Please set a deadline')
      return
    }

    const utcIso = kolkataInputToUtcIso(deadlineInput)
    if (!utcIso) {
      setWindowError('Invalid deadline date format')
      return
    }
    if (Date.parse(utcIso) <= Date.now()) {
      setWindowError('Choose a future date and time to open registration. The form starts from the current IST time.')
      return
    }

    if (currentAcademicYear !== null && academicYearInput !== currentAcademicYear) {
      setShowYearChangeConfirm(true)
      return
    }

    await executeSaveWindow(utcIso)
  }

  async function executeSaveWindow(utcIso: string) {
    setShowYearChangeConfirm(false)
    setSavingWindow(true)
    setWindowError('')
    setWindowSuccess('')

    try {
      const response = await entryFetch('/api/director/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deadline: utcIso,
          academic_year: academicYearInput,
        }),
      })

      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        const msg = (typeof data.message === 'string' ? data.message : data.message?.error) || data.error || 'Failed to update settings.'
        setWindowError(msg)
        return
      }

      setCurrentDeadline(utcIso)
      setCurrentAcademicYear(academicYearInput)
      setAllocationAcademicYear(academicYearInput)
      setDeadline(null)
      setAcademicYearDraft(null)
      setWindowSuccess(data.message || 'Registration window updated successfully.')
    } catch (err: unknown) {
      setWindowError((err instanceof Error ? err.message : '') || 'Network error: could not connect to server. Your input has been preserved; please retry.')
    } finally {
      setSavingWindow(false)
    }
  }

  function handleCloseImmediately() {
    setShowCloseConfirm(true)
  }

  async function executeCloseImmediately() {
    setShowCloseConfirm(false)
    const nowIso = new Date().toISOString()
    setSavingWindow(true)
    setWindowError('')
    setWindowSuccess('')

    try {
      const response = await entryFetch('/api/director/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deadline: nowIso }),
      })

      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        const msg = (typeof data.message === 'string' ? data.message : data.message?.error) || data.error || 'Failed to close registration window.'
        setWindowError(msg)
        return
      }

      setCurrentDeadline(nowIso)
      setDeadline(null)
      setWindowSuccess('Registration window closed successfully. Timetable generation is now unlocked.')
    } catch (err: unknown) {
      setWindowError((err instanceof Error ? err.message : '') || 'Network error: could not close registration window. Please retry.')
    } finally {
      setSavingWindow(false)
    }
  }

  // Promote students (F60)
  async function handlePromoteStudents() {
    setPromoting(true)
    setPromoteError('')
    setPromoteSuccess('')

    try {
      const response = await fetch('/api/admin/campus/promote-students', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expected_term: termVersion }),
      })

      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        const msg = (typeof data.message === 'string' ? data.message : data.message?.error) || data.error || 'Failed to promote students.'
        setPromoteError(msg)
        return
      }

      setPromoteSuccess(data.message || 'Students promoted. Academic history preserved.')
      setLastPromotedAt(data.last_promoted_at)
      setTermVersion(data.term_version)
      if (data.semester_parity === 'odd' || data.semester_parity === 'even') {
        setCurrentSemesterParity(data.semester_parity)
        const validSems = semestersForParity(data.semester_parity)
        if (!validSems.includes(allocationSemester)) {
          setAllocationSemester(validSems[0])
        }
      }
    } catch (err: unknown) {
      setPromoteError((err instanceof Error ? err.message : '') || 'Network error during promotion. Please check connection and retry.')
    } finally {
      await loadSettingsData(true)
      setPromoting(false)
      setPromoteStep(0)
    }
  }


  async function handleLogout() {
    setLoggingOut(true)
    if (!await logoutPortal()) setLoggingOut(false)
  }

  return (
    <div className={styles.pageWrapper}>

      {/* Unified Executive Header Bar */}
      <header className={styles.topBar}>
        <div className={styles.topBarLeft}>
          {/* 1. Portal Branding Block */}
          <div className={styles.topBarBranding}>
            <div className={styles.logoSmall}>
              <UniversityLogo
                alt="KU"
                width={27}
                height={30}
                style={{ width: 'auto', height: '30px' }}
                priority
              />
            </div>
            <div className={styles.topBarTitles}>
              <p className={styles.topBarTitle}>FYIMP Portal</p>
              <p className={styles.topBarSubtitle}>Campus Director</p>
            </div>
          </div>

          {/* Vertical Divider */}
          <div className={styles.topBarDivider} />

          {/* 2. Director Details Block */}
          {loadingDirector ? (
            <ProfilePlaceholder />
          ) : (
            <div className={styles.directorIdentity}>
              <p className={styles.directorName}>{directorName || 'Campus Director'}</p>
              <div className={styles.directorDetails}>
                <span className={styles.roleBadge}>Campus Director</span>
                {campusName && (
                  <span className={styles.campusBadge} title={campusName}>
                    {campusName}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* 3. Action Controls */}
        <div className={styles.topBarRight}>
          <button
            type="button"
            className={styles.logoutBtn}
            onClick={handleLogout}
            disabled={loggingOut}
            aria-label="Log out of portal" title="Log out of portal"
          >
            <LogOut size={14} />
            <span className={styles.logoutText}>{loggingOut ? 'Logging out…' : 'Logout'}</span>
          </button>
        </div>
      </header>

      <DirectorNavigation activeTab={activeTab} onSelect={setActiveTab} />

      {/* Main Content */}
      <main className={styles.mainContent}>
        {activeTab === 'campus-signin' && <CampusAttendanceSettings />}

        {settingsError && <div role="alert" className={styles.errorBanner}>{settingsError} <button type="button" onClick={() => loadSettingsData()}>Try again</button></div>}
        {loadingDirector && activeTab !== 'campus-signin' && <LoadingState layout="form" message="Loading campus settings…" />}
        <fieldset hidden={loadingDirector || !settingsReady} disabled={!settingsReady} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>

        {/* ── TAB 1: REGISTRATION WINDOW ── */}
        {activeTab === 'registration' && (
          <div>
            <div className={styles.sectionHeader}>
              <h1 className={styles.sectionTitle}>Registration window</h1>
              <SectionRefreshButton className={styles.secondaryBtn} label="Refresh registration settings"
                endpoints={['/api/director/settings']} onRefresh={() => loadSettingsData()} disabled={loadingDirector || savingWindow || hasTermEdit} />
            </div>

            {windowError && <div role="alert" className={styles.errorBanner}>{windowError}</div>}
            {windowSuccess && <div role="status" className={styles.successBanner}><UiCheck size="1em" aria-hidden="true" className="inline-block shrink-0 align-[-0.125em]" /> {windowSuccess}</div>}

            <div className={styles.windowCard}>

              {/* Live Status Banner */}
              <div className={windowIsOpen ? styles.Banner : styles.windowClosedBanner}>
                {windowIsOpen ? (
                  <>
                    <span className={styles.statusDot} />
                    Registration is open until {formatKolkataDisplay(currentDeadline)}
                  </>
                ) : (
                  <>
                    Registration is closed
                    {currentDeadline
                      ? ` — deadline was ${formatKolkataDisplay(currentDeadline)}`
                      : ' — no deadline set'}
                  </>
                )}
              </div>

              <div className={styles.fieldGroup}>

                <div className={styles.field}>
                  <div className={styles.deadlineHeader}>
                    <label className={styles.label} htmlFor="registration-deadline">Registration deadline (IST)</label>
                    <div className={styles.presets}>
                      {[7, 14, 30].map(days => <button key={days} type="button" disabled={savingWindow}
                        onClick={() => handleSetPreset(days)}>+{days} days</button>)}
                    </div>
                  </div>
                  <input
                    id="registration-deadline"
                    type="datetime-local"
                    className={styles.input}
                    value={deadlineInput}
                    min={utcIsoToKolkataInput(new Date(currentTime))}
                    aria-describedby="registration-deadline-help"
                    onChange={e => { setDeadline(e.target.value); setWindowError('') }}
                  />
                  <p className={styles.fieldHint} id="registration-deadline-help">
                    Students can submit their ranked elective choices until this deadline.
                  </p>
                  <div className={styles.clock}>
                    Current time: {formatKolkataDisplay(new Date(currentTime))}
                    <button type="button" className={styles.useCurrentTimeBtn} onClick={() => setDeadline(utcIsoToKolkataInput(new Date()))}>Use current time</button>
                    {hasTermEdit && <button type="button" className={styles.secondaryBtn} disabled={savingWindow}
                      onClick={() => { setDeadline(null); setAcademicYearDraft(null); setWindowError('') }}>Discard edits</button>}
                  </div>
                </div>

                <div className={styles.field}>
                  <label className={styles.label} htmlFor="registration-academic-year">Academic year</label>
                  <select
                    id="registration-academic-year"
                    className={styles.input}
                    value={academicYearInput}
                    disabled={savingWindow}
                    aria-describedby="registration-academic-year-help"
                    onChange={e => { setAcademicYearDraft(Number(e.target.value)); setWindowError('') }}
                  >
                    {termYearOptions.map(yr => (
                      <option key={yr} value={yr}>
                        {yr}{yr === currentAcademicYear ? ' (current saved)' : yr === currentIstYear() + 1 ? ' (upcoming)' : ''}
                      </option>
                    ))}
                  </select>
                  <p className={styles.fieldHint} id="registration-academic-year-help">
                    Choose the term&apos;s academic year (for example, select {currentIstYear() + 1} in December to open the January {currentIstYear() + 1} registration window).
                    {currentAcademicYear !== null && academicYearInput !== currentAcademicYear && (
                      <> <strong>Changing from {currentAcademicYear} to {academicYearInput} updates the active term guard for registrations, allocations, and timetables.</strong></>
                    )}
                  </p>
                </div>

              </div>

              <div className={styles.actions}>
                <button
                  className={styles.primaryBtn}
                  onClick={handleSaveWindow}
                  disabled={savingWindow}
                >
                  {savingWindow
                    ? <LoadingIndicator message="Saving…" />
                    : windowIsOpen
                    ? 'Update Registration Deadline →'
                    : 'Open Registration Window →'
                  }
                </button>
                {windowIsOpen && (
                  <button
                    type="button"
                    className={styles.dangerBtn}
                    onClick={handleCloseImmediately}
                    disabled={savingWindow}
                  >
                    Close Registration Immediately
                  </button>
                )}
              </div>

            </div>
          </div>
        )}

        {/* ── CLOSE REGISTRATION CONFIRMATION MODAL ── */}
        {showCloseConfirm && (
          <ConfirmAction title="Close registration now?" action="Close registration"
            onClose={() => setShowCloseConfirm(false)} onConfirm={executeCloseImmediately}>
            <p>Students will immediately lose the ability to submit or change their elective preferences for this campus.</p>
          </ConfirmAction>
        )}

        {/* ── ACADEMIC YEAR CHANGE CONFIRMATION MODAL ── */}
        {showYearChangeConfirm && (
          <ConfirmAction title={`Change academic year to ${academicYearInput}?`} action={`Save ${academicYearInput} term`}
            onClose={() => setShowYearChangeConfirm(false)}
            onConfirm={() => {
              const utcIso = kolkataInputToUtcIso(deadlineInput)
              if (utcIso) void executeSaveWindow(utcIso)
              else setShowYearChangeConfirm(false)
            }}>
            <p>
              The campus academic year is currently <strong>{currentAcademicYear}</strong>. Changing it to <strong>{academicYearInput}</strong> means new registrations, allocations, and timetables will require <strong>{academicYearInput}</strong> (existing active-term writes using {currentAcademicYear} will prompt users to reload).
            </p>
          </ConfirmAction>
        )}

        {/* ── TAB 2: TIMETABLE GENERATOR ── */}
        {activeTab === 'timetable' && (
          <div>
            <h1 className={styles.sectionTitle}>Timetable generator</h1>
            <div className={styles.windowCard}>
              <p style={{ fontSize: '0.85rem', color: "var(--portal-muted,#44474e)", margin: '0 0 1rem 0' }}>
                Generate, publish, and re-validate automated timetables for all departments in {campusName || 'this campus'}.
              </p>
              <NavigationLink
                className={styles.primaryBtn}
                href="/dashboard/director/timetable"
              >
                Open timetable generator
              </NavigationLink>
            </div>
          </div>
        )}

        {/* ── TAB 3: SEMESTER PROMOTION ── */}
        {activeTab === 'graduation' && <GraduationPanel />}
        {activeTab === 'promotion' && (
          <div>
            <h1 className={styles.sectionTitle}>Semester Promotion</h1>

            {promoteError && <div role="alert" className={styles.errorBanner}>{promoteError}</div>}
            {promoteSuccess && <div role="status" className={styles.successBanner}><UiCheck size="1em" aria-hidden="true" className="inline-block shrink-0 align-[-0.125em]" /> {promoteSuccess}</div>}
            <div className={styles.windowCard}>
              <p style={{ fontSize: '0.82rem', color: "var(--portal-muted,#44474e)", margin: '0 0 1rem 0' }}>
                Promote all students in this campus to the next semester and flip active semester parity (odd ↔ even).
                Semester 10 moves to semester 11. Student accounts, registrations, timetables and teacher assignments are preserved. Temporary preferences, attendance and campus sign-ins are cleared.
                This action cannot be undone.
              </p>

              {/* Step 0: Just show the button */}
              {promoteStep === 0 && (
                <button
                  className={styles.primaryBtn}
                  onClick={() => {
                    setPromoteStep(1)
                    setPromoteError('')
                    setPromoteSuccess('')
                  }}
                >
                  Promote All Students →
                </button>
              )}

              {/* Step 1: Show last promotion time and ask to continue */}
              {promoteStep === 1 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                  <div style={{ background: "var(--portal-warning-bg,#fff8e6)", border: "1px solid var(--portal-warning-border,#f5d78c)", borderRadius: '0.6rem', padding: '0.9rem 1rem' }}>
                    <p style={{ fontSize: '0.78rem', fontWeight: 700, color: "var(--portal-warning-text,#8b6914)", margin: '0 0 0.3rem' }}>
                      Last Promotion
                    </p>
                    <p style={{ fontSize: '0.85rem', color: "var(--portal-muted,#44474e)", margin: 0 }}>
                      {lastPromotedAt
                        ? new Date(lastPromotedAt).toLocaleString('en-IN', {
                            day: 'numeric', month: 'long', year: 'numeric',
                            hour: '2-digit', minute: '2-digit',
                          })
                        : 'Never promoted on this system'}
                    </p>
                  </div>
                  <p style={{ fontSize: '0.82rem', color: "var(--portal-muted,#44474e)", margin: 0 }}>
                    Please verify the date above before continuing. Only proceed if you intend to start a new semester now.
                  </p>
                  <div className={styles.actions}>
                    <button
                      className={styles.primaryBtn}
                      onClick={() => setPromoteStep(2)}
                    >
                      Continue →
                    </button>
                    <button
                      className={styles.secondaryBtn}
                      onClick={() => setPromoteStep(0)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* Step 2: Explicit confirmation (or locked if within 90 days) */}
              {promoteStep === 2 && (() => {
                const isWithin90Days = lastPromotedAt
                  ? new Date(lastPromotedAt) > new Date(currentTime - 90 * 24 * 60 * 60 * 1000)
                  : false

                if (isWithin90Days) {
                  return (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', alignItems: 'center' }}>
                      <div style={{
                        background: "var(--portal-danger-bg,#fdf2f2)",
                        border: "2px solid var(--portal-danger-border,#f5c6c6)",
                        borderRadius: '0.75rem',
                        padding: '1.25rem 1.5rem',
                        width: '100%',
                        maxWidth: '30rem',
                        boxSizing: 'border-box',
                        textAlign: 'center',
                      }}>
                        <p style={{ fontSize: '1.5rem', margin: '0 0 0.5rem' }}><UiInfo size="1em" aria-hidden="true" className="inline-block shrink-0 align-[-0.125em]" /></p>
                        <p style={{ fontSize: '0.92rem', fontWeight: 700, color: "var(--portal-danger-text,#c0392b)", margin: '0 0 0.5rem' }}>
                          Promotion Locked
                        </p>
                        <p style={{ fontSize: '0.8rem', color: "var(--portal-muted,#44474e)", margin: 0, lineHeight: 1.5 }}>
                          Students were last promoted on{' '}
                          <strong>{new Date(lastPromotedAt!).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}</strong>.
                          <br />
                          A minimum of <strong>90 days</strong> must pass before the next promotion.
                        </p>
                      </div>
                      <button
                        className={styles.secondaryBtn}
                        onClick={() => setPromoteStep(0)}
                      >
                        Back
                      </button>
                    </div>
                  )
                }

                return (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', alignItems: 'center' }}>
                    <div style={{ background: "var(--portal-danger-bg,#fdf2f2)", border: "1px solid var(--portal-danger-border,#f5c6c6)", borderRadius: '0.6rem', padding: '0.9rem 1rem', width: '100%', maxWidth: '28rem', boxSizing: 'border-box' }}>
                      <p style={{ fontSize: '0.85rem', fontWeight: 700, color: "var(--portal-danger-text,#c0392b)", margin: 0 }}>
                        Has the next semester officially started?
                      </p>
                      <p style={{ fontSize: '0.78rem', color: "var(--portal-muted,#44474e)", margin: '0.35rem 0 0' }}>
                        Students in semesters 1–10 advance by one semester. Semester-11 students remain at 11. Temporary term data is cleared. Registration, timetable and teaching history remain available. Account deletion is a separate action.
                      </p>
                    </div>

                    <div className={styles.actions}>
                      <button
                        className={styles.primaryBtn}
                        onClick={handlePromoteStudents}
                        disabled={promoting || termVersion === null}
                        style={{
                          background: '#c0392b',
                          cursor: promoting ? 'wait' : 'pointer',
                        }}
                      >
                        {promoting
                          ? <LoadingIndicator message="Promoting…" />
                          : 'Yes, Start New Semester →'
                        }
                      </button>
                      <button
                        className={styles.secondaryBtn}
                        onClick={() => setPromoteStep(0)}
                        disabled={promoting || termVersion === null}
                      >
                        No, Cancel
                      </button>
                    </div>
                  </div>
                )
              })()}
            </div>
          </div>
        )}

        {/* ── TAB 4: COURSE ALLOCATION ── */}
        {activeTab === 'allocation' && (
          <div>
            <div className={styles.sectionHeader}>
              <h1 className={styles.sectionTitle}>Course allocation</h1>
              <SectionRefreshButton className={styles.secondaryBtn} label="Refresh allocation status"
                endpoints={[`/api/allocation/status?academicYear=${encodeURIComponent(allocationAcademicYear || getAcademicYear())}&semester=${allocationSemester}`]}
                onRefresh={() => loadAllocationStatus()} disabled={loadingAllocation || triggeringRun} />
            </div>

            {allocationError && <div role="alert" className={styles.errorBanner}>{allocationError}</div>}
            {allocationSuccess && <div role="status" className={styles.successBanner}><UiCheck size="1em" aria-hidden="true" className="inline-block shrink-0 align-[-0.125em]" /> {allocationSuccess}</div>}

            <div className={styles.windowCard}>
              <p className={styles.windowDescription}>
                Choose a semester to check allocation status. The three allocation rounds use elective preferences, semester proximity, submission time and available seats.
              </p>

              <div className={styles.filterGrid}>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor="allocationAcademicYear">Academic Year</label>
                  <select id="allocationAcademicYear" className={styles.input}
                    value={allocationAcademicYear}
                    onChange={(e) => {
                      setAllocationAcademicYear(Number(e.target.value))
                      setAllocationRun(null)
                      setAllocationError('')
                    }}
                  >
                    {(() => {
                      const maxYear = new Date().getFullYear() + 1
                      return Array.from({ length: maxYear - 2024 + 1 }, (_, i) => maxYear - i).map((y) => (
                        <option key={y} value={y}>{y}</option>
                      ))
                    })()}
                  </select>
                </div>

                <div className={styles.field}>
                  <span className={styles.label}>Semester ({currentSemesterParity === 'even' ? 'Even' : 'Odd'})</span>
                  <SemesterFilterButtons
                    parity={currentSemesterParity}
                    value={allocationSemester}
                    label="Allocation semester"
                    onChange={(sem) => {
                      setAllocationSemester(sem)
                      setAllocationRun(null)
                      setAllocationError('')
                    }}
                  />
                </div>
              </div>

              {/* Status Display Card */}
              {loadingAllocation && !triggeringRun ? <LoadingState layout="cards" rows={1} message="Loading allocation status…" /> : <div className={styles.statusCard}>
                <div className={styles.allocationStatus} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <span style={{ fontSize: '0.85rem', fontWeight: 600, color: "var(--portal-brand-text,#002147)" }}>
                    Latest run · {allocationAcademicYear || 'Current year'} · Semester {allocationSemester}
                  </span>

                  <AllocationStatusBadge status={allocationRun?.status} />
                </div>

                {allocationRun && (
                  <div style={{ fontSize: '0.8rem', color: "var(--portal-muted,#475569)", display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                    <div>
                      Triggered at: <strong>{new Date(allocationRun.triggered_at).toLocaleString()}</strong>
                    </div>
                    {allocationRun.completed_at && (
                      <div>
                        Completed at: <strong>{new Date(allocationRun.completed_at).toLocaleString()}</strong>
                      </div>
                    )}
                    {allocationRun.status === 'completed' && (
                      <>
                        <div
                          style={{
                            marginTop: '0.5rem',
                            padding: '0.65rem 0.85rem',
                            borderRadius: '6px',
                            background: 'rgba(34, 197, 94, 0.08)',
                            border: '1px solid rgba(34, 197, 94, 0.25)',
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fit, minmax(min(130px, 100%), 1fr))',
                            gap: '0.5rem',
                            color: "var(--portal-text,#182e47)",
                          }}
                        >
                          <div>Total Students: <strong>{allocationRun.total_students ?? 0}</strong></div>
                          <div>Fully Allocated: <strong style={{ color: "var(--portal-success-text,#166534)" }}>{allocationRun.fully_allocated ?? 0}</strong></div>
                          <div>Partially Allocated: <strong style={{ color: "var(--portal-warning-text,#92400e)" }}>{allocationRun.partially_allocated ?? 0}</strong></div>
                          <div>Unallocated: <strong style={{ color: "var(--portal-danger-text,#991b1b)" }}>{allocationRun.unallocated ?? 0}</strong></div>
                        </div>
                        {(allocationRun.summary?.dropped_courses?.length ?? 0) > 0 && (
                          <div
                            style={{
                              marginTop: '0.5rem',
                              padding: '0.65rem 0.85rem',
                              borderRadius: '6px',
                              background: 'rgba(245, 158, 11, 0.08)',
                              border: '1px solid rgba(245, 158, 11, 0.3)',
                              color: "var(--portal-text,#182e47)",
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '0.4rem',
                            }}
                          >
                            <div style={{ fontWeight: 600, color: "var(--portal-warning-text,#92400e)" }}>
                              Courses cancelled (&lt; {allocationRun.summary?.min_enrollment_threshold ?? MIN_COURSE_ENROLLMENT} students): {allocationRun.summary?.dropped_courses?.length}
                            </div>
                            <ul style={{ margin: 0, paddingLeft: '1.1rem', display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                              {allocationRun.summary?.dropped_courses?.map((course) => (
                                <li key={course.course_id}>
                                  <strong style={{ fontFamily: 'monospace' }}>{course.course_code}</strong> — {course.title} ({course.enrolled_before_drop} before cancellation)
                                  {course.replacements.length > 0 && (
                                    <span> → Replaced with {course.replacements.map((r) => `${r.course_code} (${r.student_count})`).join(', ')}</span>
                                  )}
                                  {course.unallocated_count > 0 && (
                                    <span style={{ color: "var(--portal-danger-text,#991b1b)" }}> · {course.unallocated_count} unplaced</span>
                                  )}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </>
                    )}
                    {allocationRun.error_message && (
                      <div
                        style={{
                          color: "var(--portal-danger-text,#991b1b)",
                          background: 'rgba(239,68,68,0.1)',
                          border: '1px solid rgba(239,68,68,0.25)',
                          padding: '0.65rem 0.85rem',
                          borderRadius: '6px',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: '0.75rem',
                        }}
                      >
                        <div>
                          <div><strong>Last Run Error:</strong> {allocationRun.error_message}</div>
                          <p style={{ margin: '0.35rem 0 0 0', fontSize: '0.75rem', color: "var(--portal-muted,#475569)" }}>
                            Click &quot;Retry Course Allocation&quot; below to trigger a clean run with the current schema.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            const runId = allocationRun?.id
                            if (runId) {
                              try {
                                await fetch(`/api/allocation/runs/${runId}`, { method: 'DELETE' })
                              } catch {
                                // best-effort — clear UI even if API fails
                              }
                            }
                            setAllocationRun(null)
                          }}
                          style={{
                            background: 'rgba(239,68,68,0.15)',
                            border: '1px solid rgba(239,68,68,0.4)',
                            color: "var(--portal-danger-text,#991b1b)",
                            borderRadius: '4px',
                            padding: '0.3rem 0.6rem',
                            fontSize: '0.75rem',
                            cursor: 'pointer',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          Dismiss
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>}

              <div className={windowIsOpen ? styles.openNotice : styles.closedNotice}>
                {windowIsOpen ? <UiTriangleAlert size={19} aria-hidden="true" /> : <UiCheck size={19} aria-hidden="true" />}
                <div>
                  <strong>{windowIsOpen ? 'Registration is open' : 'Registration is closed'}</strong>
                  <p>{windowIsOpen
                    ? 'Students can submit preferences until ' + formatKolkataDisplay(currentDeadline) + '. Close registration before running allocation.'
                    : 'Student preferences are locked. You can run allocation.'}</p>
                </div>
              </div>

              {/* Action Button */}
              <div style={{ marginTop: '1.5rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                <div className={styles.actions}>
                  <button
                    className={styles.primaryBtn}
                    onClick={() => handleRunAllocation()}
                    disabled={loadingAllocation || triggeringRun || allocationRun?.status === 'running' || allocationRun?.status === 'queued' || allocationRun?.status === 'completed'}
                    style={{
                      background: allocationRun?.status === 'completed'
                        ? '#334155'
                        : allocationRun?.status === 'failed'
                        ? '#a44c08'
                        : '#047857',
                      cursor: allocationRun?.status === 'completed' ? 'not-allowed' : 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.5rem',
                      opacity: allocationRun?.status === 'completed' ? 0.85 : 1,
                    }}
                  >
                    {triggeringRun || allocationRun?.status === 'running' ? (
                      <LoadingIndicator message="Allocating courses…" />
                    ) : allocationRun?.status === 'queued' ? (
                      'Allocation queued'
                    ) : allocationRun?.status === 'completed' ? (
                      'Allocation Completed (Locked for this semester)'
                    ) : allocationRun?.status === 'failed' ? (
                      'Retry Course Allocation →'
                    ) : (
                      'Run Course Allocation →'
                    )}
                  </button>
                </div>
                {['queued', 'running'].includes(allocationRun?.status || '') && <button type="button" onClick={async () => {
                  try {
                    const response = await fetch(`/api/allocation/runs/${allocationRun!.id}/cancel`, { method: 'DELETE' })
                    if (!response.ok && response.status !== 409) throw new Error('Could not cancel allocation')
                    await loadAllocationStatus()
                  } catch (error) { setAllocationError((error as Error).message) }
                }}>Cancel allocation</button>}

                {allocationRun?.status === 'completed' && (
                  <p style={{ margin: 0, fontSize: '0.8rem', color: "var(--portal-muted,#475569)", display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <span style={{ color: "var(--portal-success-text,#166534)", fontSize: '1rem' }}><UiInfo size="1em" aria-hidden="true" className="inline-block shrink-0 align-[-0.125em]" /></span>
                    In production, allocation can only be executed once per semester per academic year. Students can now make direct slot changes for available seats.
                  </p>
                )}
              </div>
            </div>

            {/* Re-Run Warning Confirmation Modal */}
            {showRerunConfirm && (
              <ConfirmAction title="Run allocation again?" action="Run allocation again"
                onClose={() => setShowRerunConfirm(false)} onConfirm={handleRunAllocation}>
                <p>This resets elective allocations for semester {allocationSemester}, including manual HOD placements. Fixed slot assignments are preserved.</p>
              </ConfirmAction>
            )}

            {/* Registration Window Open Warning Modal */}
            {showWindowOpenWarning && (
              <ConfirmAction title="Close registration and run allocation?" action="Close and run allocation"
                onClose={() => setShowWindowOpenWarning(false)} onConfirm={handleCloseAndRunAllocation}>
                <p>Students can still submit preferences. Continuing closes registration immediately for this campus and starts allocation for semester {allocationSemester}.</p>
              </ConfirmAction>
            )}
          </div>
        )}

        </fieldset>
      </main>
    </div>
  )
}
