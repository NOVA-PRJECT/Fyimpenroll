'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BookOpenCheck,
  CheckCircle2,
  ClipboardCheck,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react'
import PortalHeader from '@/components/portal/PortalHeader'
import PortalFooter from '@/components/portal/PortalFooter'
import LoadingState from '@/components/LoadingState'
import { useBfcacheGuard } from '@/core/hooks/useBfcacheGuard'
import { logoutPortal } from '@/core/security/logout'
import { sessionRedirect } from '@/core/security/session-response'
import styles from './past-registrations.module.css'

interface PastRegistrationStatus {
  enabled: boolean
  required: boolean
  missing_semesters: number[]
  completed_semesters: number[]
}

interface CourseOption {
  id: string
  course_code: string
  title: string
  credits: number
  category: string
  department_name: string
}

interface ResolvedSlot {
  slot: number
  name: string
  rule: string
  target: string
  required: boolean
  courses: CourseOption[]
}

interface ResolvedPathway {
  id: string
  name: string
  slots: ResolvedSlot[]
}

interface BlueprintResponse {
  semester: number
  department_name: string
  campus_name: string
  current_semester: number
  joining_year: number | null
  register_number: string
  pathways: ResolvedPathway[]
  missing_semesters: number[]
}

function readErrorMessage(data: unknown, fallback: string, res?: Response): string {
  const payload = data && typeof data === 'object' ? (data as Record<string, unknown>) : {}
  const msg = Array.isArray(payload.message)
    ? payload.message.filter((m): m is string => typeof m === 'string').join(', ')
    : typeof payload.message === 'string'
      ? payload.message.trim()
      : ''
  if (msg) return msg
  if (res?.status === 429) {
    const retryAfter = res.headers.get('Retry-After')
    return retryAfter
      ? `Too many requests. Please wait ${retryAfter} seconds and try again.`
      : 'Too many requests. Please wait a moment and try again.'
  }
  return fallback
}

function formatSlotTitle(slot: ResolvedSlot): string {
  return /^paper\s+\d+/i.test(slot.name.trim()) ? slot.name : `Paper ${slot.slot}: ${slot.name}`
}

export default function PastRegistrationsPage() {
  useBfcacheGuard()
  const router = useRouter()

  const [status, setStatus] = useState<PastRegistrationStatus | null>(null)
  const [activeSemester, setActiveSemester] = useState<number | null>(null)
  const [blueprint, setBlueprint] = useState<BlueprintResponse | null>(null)
  const [pathwayId, setPathwayId] = useState('')
  const [selectedSlots, setSelectedSlots] = useState<Record<string, string>>({})
  const [visibleOptionalSlots, setVisibleOptionalSlots] = useState<number[]>([])
  const [note, setNote] = useState('')
  const [step, setStep] = useState<'edit' | 'review'>('edit')
  const [confirmed, setConfirmed] = useState(false)

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [loggingOut, setLoggingOut] = useState(false)
  const [reloadNonce, setReloadNonce] = useState(0)

  const handleRedirect = useCallback(
    (resStatus: number, data: Record<string, unknown>) => {
      const target = sessionRedirect(resStatus, data)
      if (target && target !== '/dashboard/student/past-registrations') {
        router.replace(target)
        return true
      }
      return false
    },
    [router],
  )

  const resetForm = useCallback(() => {
    setPathwayId('')
    setSelectedSlots({})
    setVisibleOptionalSlots([])
    setNote('')
    setStep('edit')
    setConfirmed(false)
    setError('')
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    let active = true

    async function load() {
      setLoading(true)
      setLoadError('')
      setError('')

      try {
        const statusRes = await fetch('/api/past-registrations/status', {
          cache: 'no-store',
          signal: controller.signal,
        })
        const statusData = await statusRes.json().catch(() => ({}))
        if (handleRedirect(statusRes.status, statusData)) return
        if (!statusRes.ok) {
          throw new Error(readErrorMessage(statusData, 'Unable to load your past semester status.', statusRes))
        }
        if (!active) return

        const typedStatus = statusData as PastRegistrationStatus
        setStatus(typedStatus)

        if (!typedStatus.enabled || !typedStatus.required || typedStatus.missing_semesters.length === 0) {
          setActiveSemester(null)
          setBlueprint(null)
          router.replace('/dashboard/student')
          return
        }

        const nextSemester = typedStatus.missing_semesters[0]
        setActiveSemester(nextSemester)

        const bpRes = await fetch(`/api/past-registrations/blueprint?semester=${nextSemester}`, {
          cache: 'no-store',
          signal: controller.signal,
        })
        const bpData = await bpRes.json().catch(() => ({}))
        if (handleRedirect(bpRes.status, bpData)) return
        if (bpRes.status === 409) {
          if (active) setReloadNonce(n => n + 1)
          return
        }
        if (!bpRes.ok) {
          throw new Error(readErrorMessage(bpData, `Unable to load Semester ${nextSemester} course options.`, bpRes))
        }
        if (!active) return

        const typedBp = bpData as BlueprintResponse
        setBlueprint(typedBp)
        resetForm()
        if (typedBp.pathways.length === 1) {
          setPathwayId(typedBp.pathways[0].id)
        }
      } catch (err) {
        if (active && !controller.signal.aborted) {
          setLoadError(err instanceof Error ? err.message : 'Unable to reach the server. Please retry.')
        }
      } finally {
        if (active && !controller.signal.aborted) {
          setLoading(false)
        }
      }
    }

    void load()
    return () => {
      active = false
      controller.abort()
    }
  }, [handleRedirect, reloadNonce, resetForm, router])

  const selectedPathway = useMemo(
    () => blueprint?.pathways.find(p => p.id === pathwayId) ?? null,
    [blueprint, pathwayId],
  )

  const legacyMinorSlots = useMemo(
    () => (selectedPathway?.slots ?? []).filter(s => s.slot >= 7 && s.rule === 'LEGACY_MINOR'),
    [selectedPathway],
  )

  const visibleSlots = useMemo(
    () => (selectedPathway?.slots ?? []).filter(
      s => !(s.slot >= 7 && s.rule === 'LEGACY_MINOR') || visibleOptionalSlots.includes(s.slot),
    ),
    [selectedPathway, visibleOptionalSlots],
  )

  const nextOptionalSlot = useMemo(
    () => legacyMinorSlots.find(s => !visibleOptionalSlots.includes(s.slot)) ?? null,
    [legacyMinorSlots, visibleOptionalSlots],
  )

  const courseLookup = useMemo(() => {
    const map = new Map<string, CourseOption>()
    for (const slot of selectedPathway?.slots ?? []) {
      for (const course of slot.courses) {
        map.set(course.id, course)
      }
    }
    return map
  }, [selectedPathway])

  const chosenSlotByCourseId = useMemo(() => {
    const map = new Map<string, number>()
    for (const [key, courseId] of Object.entries(selectedSlots)) {
      if (courseId) map.set(courseId, Number(key.slice(5)))
    }
    return map
  }, [selectedSlots])

  const totalCredits = useMemo(() => {
    let sum = 0
    for (const courseId of Object.values(selectedSlots)) {
      const course = courseLookup.get(courseId)
      if (course) sum += Number(course.credits) || 0
    }
    return sum
  }, [courseLookup, selectedSlots])

  const selectedCount = useMemo(
    () => Object.values(selectedSlots).filter(Boolean).length,
    [selectedSlots],
  )

  function handleSelectPathway(nextId: string) {
    if (nextId === pathwayId) return
    setPathwayId(nextId)
    setSelectedSlots({})
    setVisibleOptionalSlots([])
    setStep('edit')
    setConfirmed(false)
    setError('')
    setNotice('')
  }

  function handleAddOptionalSlot(slotNum: number) {
    setVisibleOptionalSlots(prev => (prev.includes(slotNum) ? prev : [...prev, slotNum].sort((a, b) => a - b)))
    setError('')
    setNotice('')
  }

  function handleRemoveOptionalSlot(slotNum: number) {
    setVisibleOptionalSlots(prev => prev.filter(n => n !== slotNum))
    setSelectedSlots(prev => {
      const next = { ...prev }
      delete next[`slot_${slotNum}`]
      return next
    })
    setError('')
    setNotice('')
  }

  function handleSlotChange(slotNum: number, courseId: string) {
    const key = `slot_${slotNum}`
    setSelectedSlots(prev => {
      const next = { ...prev }
      if (!courseId) delete next[key]
      else next[key] = courseId
      return next
    })
    setError('')
    setNotice('')
  }

  function validateBeforeReview(): string | null {
    if (!selectedPathway) {
      return 'Please select your pathway for this semester.'
    }
    const trimmedNote = note.trim()
    for (const slot of selectedPathway.slots) {
      const key = `slot_${slot.slot}`
      if (slot.required && !selectedSlots[key] && !trimmedNote) {
        return `Please select a paper for ${slot.name}, or explain why in the note box if the old paper is not listed.`
      }
    }
    if (selectedCount === 0 && !trimmedNote) {
      return 'Please select at least one paper or explain why in the note box.'
    }
    return null
  }

  function handleProceedToReview(event: React.FormEvent) {
    event.preventDefault()
    const validationError = validateBeforeReview()
    if (validationError) {
      setError(validationError)
      return
    }
    setError('')
    setNotice('')
    setConfirmed(false)
    setStep('review')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function handleConfirmSubmit() {
    if (submitting || !blueprint || !selectedPathway || !confirmed) return
    setSubmitting(true)
    setError('')
    setNotice('')

    const slotsPayload: Record<string, string> = {}
    for (const slot of selectedPathway.slots) {
      const key = `slot_${slot.slot}`
      const value = selectedSlots[key]
      if (value) slotsPayload[key] = value
    }

    try {
      const res = await fetch('/api/past-registrations/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          semester: blueprint.semester,
          pathway_id: selectedPathway.id,
          slots: slotsPayload,
          note: note.trim(),
          confirmed: true,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (handleRedirect(res.status, data)) return

      if (res.status === 409) {
        setNotice(`Semester ${blueprint.semester} is already recorded. Refreshing your remaining semesters…`)
        setReloadNonce(n => n + 1)
        return
      }

      if (!res.ok) {
        setError(
          readErrorMessage(
            data,
            res.status === 503
              ? 'The recording service is temporarily unavailable. Your selections are kept here — please try submitting again.'
              : 'Could not submit your past semester record. Please try again.',
            res,
          ),
        )
        return
      }

      const remaining = Array.isArray(data?.remaining_semesters)
        ? (data.remaining_semesters as number[])
        : []
      if (remaining.length > 0) {
        setNotice(`Semester ${blueprint.semester} recorded. Loading Semester ${remaining[0]}…`)
        setReloadNonce(n => n + 1)
      } else {
        setNotice(`Semester ${blueprint.semester} recorded. Returning to your dashboard…`)
        router.replace('/dashboard/student')
      }
    } catch {
      setError('Connection interrupted. Your selections are still here — check your connection and try submitting again.')
    } finally {
      setSubmitting(false)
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

  const allSemesters = useMemo(() => {
    const combined = new Set<number>([
      ...(status?.completed_semesters ?? []),
      ...(status?.missing_semesters ?? []),
    ])
    return [...combined].sort((a, b) => a - b)
  }, [status])

  const remainingCount = status?.missing_semesters.length ?? 0

  return (
    <div className={styles.pageWrapper}>
      <PortalHeader variant="none" />
      <main className={styles.mainContent}>
        <section className={styles.card} aria-labelledby="past-reg-heading">
          {loading ? (
            <div className={styles.loadingBody}>
              <LoadingState message="Loading past semester record form…" />
            </div>
          ) : loadError ? (
            <div className={styles.cardBody}>
              <div className={styles.errorBox} role="alert">
                <AlertCircle size={18} className={styles.alertIcon} />
                <span>{loadError}</span>
              </div>
              <div className={styles.actions}>
                <button
                  type="button"
                  onClick={handleLogout}
                  disabled={loggingOut}
                  className={styles.secondaryBtn}
                >
                  <LogOut size={16} /> {loggingOut ? 'Signing out…' : 'Sign out'}
                </button>
                <button
                  type="button"
                  onClick={() => setReloadNonce(n => n + 1)}
                  className={styles.primaryBtn}
                >
                  <RefreshCw size={16} /> Retry
                </button>
              </div>
            </div>
          ) : blueprint && activeSemester !== null ? (
            <>
              <header className={styles.cardHeader}>
                <div className={styles.headerTop}>
                  <span className={styles.iconTile} aria-hidden="true">
                    {step === 'review' ? <ClipboardCheck size={20} /> : <BookOpenCheck size={20} />}
                  </span>
                  <div className={styles.badgeRow}>
                    <span className={styles.badgeStep}>
                      {remainingCount} {remainingCount === 1 ? 'semester' : 'semesters'} remaining
                    </span>
                    <span className={styles.badgeRequired}>
                      <ShieldAlert size={13} /> One-time record
                    </span>
                  </div>
                </div>
                <h1 id="past-reg-heading" className={styles.title}>
                  {step === 'review'
                    ? `Review Semester ${blueprint.semester} before submitting`
                    : `Past Semester ${blueprint.semester} courses`}
                </h1>
                <p className={styles.subtitle}>
                  {step === 'review'
                    ? 'Verify every selected paper carefully. Once submitted, this one-time record cannot be edited from the portal.'
                    : 'Select the papers you took in this earlier semester so the department can complete historical records before opening your dashboard.'}
                </p>
                {allSemesters.length > 1 && (
                  <div className={styles.stepper} aria-label="Semester progress">
                    {allSemesters.map(sem => {
                      const done = (status?.completed_semesters ?? []).includes(sem)
                      const current = sem === activeSemester
                      const pillClass = current
                        ? `${styles.stepPill} ${styles.stepPillActive}`
                        : done
                          ? `${styles.stepPill} ${styles.stepPillDone}`
                          : styles.stepPill
                      return (
                        <span key={sem} className={pillClass} aria-current={current ? 'step' : undefined}>
                          {done && <CheckCircle2 size={13} aria-hidden="true" />}
                          Sem {sem}
                        </span>
                      )
                    })}
                  </div>
                )}
              </header>

              <div className={styles.cardBody}>
                <div className={styles.metaGrid} aria-label="Student details">
                  <div className={styles.metaItem}>
                    <span className={styles.metaLabel}>Register No.</span>
                    <span className={styles.metaValue}>{blueprint.register_number || '—'}</span>
                  </div>
                  <div className={styles.metaItem}>
                    <span className={styles.metaLabel}>Department</span>
                    <span className={styles.metaValue}>{blueprint.department_name || '—'}</span>
                  </div>
                  <div className={styles.metaItem}>
                    <span className={styles.metaLabel}>Current Sem</span>
                    <span className={styles.metaValue}>Sem {blueprint.current_semester}</span>
                  </div>
                  <div className={styles.metaItem}>
                    <span className={styles.metaLabel}>Joining Year</span>
                    <span className={styles.metaValue}>{blueprint.joining_year ?? '—'}</span>
                  </div>
                </div>

                {notice && (
                  <div className={styles.successBox} role="status">
                    <CheckCircle2 size={18} className={styles.alertIcon} />
                    <span>{notice}</span>
                  </div>
                )}

                {error && (
                  <div className={styles.errorBox} role="alert">
                    <AlertCircle size={18} className={styles.alertIcon} />
                    <span>{error}</span>
                  </div>
                )}

                {step === 'edit' ? (
                  <form onSubmit={handleProceedToReview} noValidate className={styles.slotList}>
                    <div>
                      <h2 className={styles.sectionHeading} style={{ marginBottom: '0.55rem' }}>
                        1. Choose your pathway for Semester {blueprint.semester}
                      </h2>
                      <div className={styles.pathwayGrid} role="radiogroup" aria-label="Pathway">
                        {blueprint.pathways.map(pathway => {
                          const selected = pathway.id === pathwayId
                          return (
                            <button
                              key={pathway.id}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              onClick={() => handleSelectPathway(pathway.id)}
                              className={`${styles.pathwayBtn} ${selected ? styles.pathwayBtnSelected : ''}`}
                            >
                              <span>{pathway.name}</span>
                              {selected && <CheckCircle2 size={17} aria-hidden="true" />}
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    {selectedPathway && (
                      <>
                        <div className={styles.slotList}>
                          <h2 className={styles.sectionHeading}>
                            2. Select all papers taken in Semester {blueprint.semester}
                          </h2>
                          {visibleSlots.map(slot => {
                            const key = `slot_${slot.slot}`
                            const chosenId = selectedSlots[key] ?? ''
                            const chosenCourse = chosenId ? courseLookup.get(chosenId) : undefined
                            const isLegacyOptional = slot.slot >= 7 && slot.rule === 'LEGACY_MINOR'
                            return (
                              <div key={slot.slot} className={styles.slotCard}>
                                <div className={styles.slotHeader}>
                                  <label htmlFor={`past-slot-${slot.slot}`} className={styles.slotLabel}>
                                    {formatSlotTitle(slot)}
                                  </label>
                                  <span className={styles.slotHeaderActions}>
                                    <span className={slot.required ? styles.slotTagRequired : styles.slotTagOptional}>
                                      {slot.required ? 'Required' : 'Optional'}
                                    </span>
                                    {isLegacyOptional && (
                                      <button
                                        type="button"
                                        onClick={() => handleRemoveOptionalSlot(slot.slot)}
                                        className={styles.removeSlotBtn}
                                      >
                                        Remove
                                      </button>
                                    )}
                                  </span>
                                </div>
                                {slot.courses.length === 0 ? (
                                  <p className={styles.hintText}>
                                    No eligible courses are listed for this slot. If you took a paper here, describe it in the note box below.
                                  </p>
                                ) : (
                                  <select
                                    id={`past-slot-${slot.slot}`}
                                    value={chosenId}
                                    onChange={e => handleSlotChange(slot.slot, e.target.value)}
                                    className={styles.select}
                                  >
                                    <option value="">— Select a paper —</option>
                                    {slot.courses.map(course => {
                                      const takenInSlot = chosenSlotByCourseId.get(course.id)
                                      const disabled = takenInSlot !== undefined && takenInSlot !== slot.slot
                                      return (
                                        <option key={course.id} value={course.id} disabled={disabled}>
                                          {course.course_code} — {course.title} ({course.credits} cr)
                                          {disabled ? ` [selected in Paper ${takenInSlot}]` : ''}
                                        </option>
                                      )
                                    })}
                                  </select>
                                )}
                                {chosenCourse && (
                                  <p className={styles.slotMeta}>
                                    {chosenCourse.category}
                                    {chosenCourse.department_name ? ` · ${chosenCourse.department_name}` : ''}
                                    {` · ${chosenCourse.credits} credits`}
                                  </p>
                                )}
                              </div>
                            )
                          })}
                          {nextOptionalSlot && (
                            <div className={styles.addPaperWrap}>
                              <button
                                type="button"
                                onClick={() => handleAddOptionalSlot(nextOptionalSlot.slot)}
                                className={styles.addPaperBtn}
                              >
                                + Add {nextOptionalSlot.name}
                              </button>
                              <p className={styles.hintText}>
                                Optional minor elective from outside your department ({visibleOptionalSlots.length}/{legacyMinorSlots.length} added)
                              </p>
                            </div>
                          )}
                        </div>

                        <div className={styles.textareaGroup}>
                          <div className={styles.textareaLabelRow}>
                            <label htmlFor="past-reg-note" className={styles.slotLabel}>
                              Paper not listed / Note (optional)
                            </label>
                            <span className={styles.counter}>{note.length} / 500</span>
                          </div>
                          <textarea
                            id="past-reg-note"
                            value={note}
                            onChange={e => {
                              setNote(e.target.value)
                              setError('')
                            }}
                            maxLength={500}
                            placeholder="If a subject from that semester is missing from the dropdowns, write its course code and title here."
                            className={styles.textarea}
                          />
                          <p className={styles.hintText}>
                            Adding a note lets you submit even if an older paper is no longer listed in a required slot.
                          </p>
                        </div>

                        <div className={styles.creditSummary} aria-live="polite">
                          <span>Selected papers: {selectedCount}</span>
                          <span className={styles.creditValue}>{totalCredits} credits</span>
                        </div>
                      </>
                    )}

                    <div className={styles.actions}>
                      <button
                        type="button"
                        onClick={handleLogout}
                        disabled={loggingOut}
                        className={styles.secondaryBtn}
                      >
                        <LogOut size={16} /> {loggingOut ? 'Signing out…' : 'Sign out & finish later'}
                      </button>
                      <button
                        type="submit"
                        disabled={!selectedPathway}
                        className={styles.primaryBtn}
                      >
                        Review & confirm <ArrowRight size={16} />
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className={styles.slotList}>
                    <div className={styles.reviewList} aria-label="Selected papers summary">
                      <div className={styles.reviewRow}>
                        <span className={styles.reviewKey}>Semester</span>
                        <span className={styles.reviewValue}>Semester {blueprint.semester}</span>
                      </div>
                      <div className={styles.reviewRow}>
                        <span className={styles.reviewKey}>Pathway</span>
                        <span className={styles.reviewValue}>{selectedPathway?.name || '—'}</span>
                      </div>
                      {visibleSlots.map(slot => {
                        const courseId = selectedSlots[`slot_${slot.slot}`]
                        const course = courseId ? courseLookup.get(courseId) : undefined
                        return (
                          <div key={slot.slot} className={styles.reviewRow}>
                            <span className={styles.reviewKey}>{formatSlotTitle(slot)}</span>
                            <span className={course ? styles.reviewValue : `${styles.reviewValue} ${styles.reviewMuted}`}>
                              {course ? `${course.course_code} — ${course.title} (${course.credits} cr)` : 'Not selected'}
                            </span>
                          </div>
                        )
                      })}
                      <div className={styles.reviewRow}>
                        <span className={styles.reviewKey}>Total Credits</span>
                        <span className={styles.reviewValue}>{totalCredits} credits</span>
                      </div>
                      {note.trim() && (
                        <div className={styles.reviewRow}>
                          <span className={styles.reviewKey}>Note</span>
                          <span className={styles.reviewValue}>{note.trim()}</span>
                        </div>
                      )}
                    </div>

                    <div className={styles.warningBox} role="alert">
                      <ShieldAlert size={18} className={styles.alertIcon} />
                      <span>
                        <strong>This is a one-time submission.</strong> Please verify every paper carefully — you cannot edit it after submitting.
                      </span>
                    </div>

                    <label className={styles.confirmBox}>
                      <input
                        type="checkbox"
                        checked={confirmed}
                        onChange={e => setConfirmed(e.target.checked)}
                        disabled={submitting}
                        className={styles.confirmCheckbox}
                      />
                      <span>
                        I confirm that the papers listed above are accurate for Semester {blueprint.semester}.
                      </span>
                    </label>

                    <div className={styles.actions}>
                      <button
                        type="button"
                        onClick={() => {
                          setStep('edit')
                          setConfirmed(false)
                          setError('')
                        }}
                        disabled={submitting}
                        className={styles.secondaryBtn}
                      >
                        <ArrowLeft size={16} /> Back to edit
                      </button>
                      <button
                        type="button"
                        onClick={handleConfirmSubmit}
                        disabled={submitting || !confirmed}
                        className={styles.primaryBtn}
                      >
                        {submitting && <Loader2 size={16} className={styles.spinner} />}
                        {submitting ? 'Submitting…' : 'Confirm & submit'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className={styles.loadingBody}>
              <LoadingState message="Redirecting to your dashboard…" />
            </div>
          )}
        </section>
      </main>
      <PortalFooter />
    </div>
  )
}
