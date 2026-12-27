'use client'

import { useDataRevision } from '@/core/hooks/useDataRevision'
import { refreshDatasets } from '@/core/data-cache'

import LoadingState, { LoadingIndicator } from '@/components/LoadingState'

import { useState, useEffect } from 'react'
import { CheckCircle, AlertTriangle, UserCheck, BookOpen, RefreshCw } from 'lucide-react'
import { semestersForParity, type SemesterParity } from '@fyimp/contracts'
import SemesterFilterButtons from '@/components/SemesterFilterButtons'
import styles from './manual-allocation.module.css'

interface PreferenceChoice {
  rank: number
  course_id: string
  course_code: string
  course_title: string
}

interface UnresolvedSlot {
  slot_key: string
  slot_number: number
  submitted_preferences: PreferenceChoice[]
}

interface UnresolvedStudent {
  registration_id: string
  student_id: string
  full_name: string
  register_number: string
  current_semester: number
  unresolved_slots: UnresolvedSlot[]
}

interface RemainingCourse {
  id: string
  course_code: string
  title: string
  category: string
  credits: number
  seat_limit: number
  total_allocated: number
  remaining_seats: number
}

interface PlacementCourse extends RemainingCourse {
  prerequisites?: string[]
  can_allocate: boolean
  unavailable_reason: string | null
}

export default function ManualAllocationTab({ semesterParity = 'odd' }: { semesterParity?: SemesterParity }) {
  const dataRevision = useDataRevision(["enrollment","jobs"])
  const [selectedSemester, setSelectedSemester] = useState<number>(() => (semesterParity === 'even' ? 2 : 1))

  useEffect(() => {
    const valid = semestersForParity(semesterParity)
    if (!valid.includes(selectedSemester)) {
      setSelectedSemester(valid[0])
    }
  }, [semesterParity, selectedSemester])
  const [unresolvedStudents, setUnresolvedStudents] = useState<UnresolvedStudent[]>([])
  const [remainingCourses, setRemainingCourses] = useState<RemainingCourse[]>([])
  const [allocationCompleted, setAllocationCompleted] = useState(true)
  const [loading, setLoading] = useState<boolean>(true)
  const [error, setError] = useState<string>('')
  const [success, setSuccess] = useState<string>('')

  // Allocation modal state
  const [allocatingTarget, setAllocatingTarget] = useState<{
    student: UnresolvedStudent
    slot: UnresolvedSlot
  } | null>(null)
  const [selectedCourseId, setSelectedCourseId] = useState<string>('')
  const [submitting, setSubmitting] = useState<boolean>(false)
  const [placementCourses, setPlacementCourses] = useState<PlacementCourse[]>([])
  const [placementLoading, setPlacementLoading] = useState(false)
  const [placementError, setPlacementError] = useState('')
  const [placementSlotName, setPlacementSlotName] = useState('')

  useEffect(() => {
    if (!allocatingTarget) return
    const controller = new AbortController()
    setPlacementLoading(true)
    setPlacementCourses([])
    setSelectedCourseId('')
    setPlacementError('')
    setPlacementSlotName('')
    setError('')
    const parameters = new URLSearchParams({
      semesterId: String(allocatingTarget.student.current_semester),
      student_id: allocatingTarget.student.student_id,
      slot_key: allocatingTarget.slot.slot_key,
    })
    async function loadPlacementCourses() {
      try {
        const response = await fetch(`/api/allocation/remaining-seats?${parameters}`, {
          cache: 'no-store', signal: controller.signal,
        })
        const data = await response.json()
        if (!response.ok) throw new Error(data.message || data.error || 'Failed to load courses for this paper')
        if (data.student_id !== allocatingTarget!.student.student_id || data.slot_key !== allocatingTarget!.slot.slot_key) {
          throw new Error('The course list could not be loaded. Refresh and try again.')
        }
        if (!controller.signal.aborted) {
          setPlacementCourses(data.courses || [])
          setPlacementSlotName(data.slot_name || '')
        }
      } catch (err: unknown) {
        if (!controller.signal.aborted) setPlacementError(err instanceof Error ? err.message : 'Failed to load courses for this paper')
      } finally {
        if (!controller.signal.aborted) setPlacementLoading(false)
      }
    }
    void loadPlacementCourses()
    return () => controller.abort()
  }, [allocatingTarget])

  useEffect(() => {
    fetchData(selectedSemester)
  }, [selectedSemester, dataRevision])

  const canConfirmAllocation = !submitting && !placementLoading && !placementError
    && placementCourses.some(course => course.id === selectedCourseId && course.can_allocate)

  async function fetchData(semester: number) {
    setLoading(true)
    setError('')
    try {
      const [unresolvedRes, remainingRes] = await Promise.all([
        fetch(`/api/allocation/unresolved?semesterId=${semester}`),
        fetch(`/api/allocation/remaining-seats?semesterId=${semester}`),
      ])

      const unresolvedData = await unresolvedRes.json()
      const remainingData = await remainingRes.json()

      if (!unresolvedRes.ok) {
        throw new Error(unresolvedData.error || 'Failed to fetch unresolved students')
      }
      if (!remainingRes.ok) {
        throw new Error(remainingData.error || 'Failed to fetch course capacities')
      }

      setUnresolvedStudents(unresolvedData.unresolvedStudents || [])
      setAllocationCompleted(unresolvedData.allocationCompleted !== false)
      setRemainingCourses(remainingData.courses || [])
    } catch (err: unknown) {
      setError((err instanceof Error ? err.message : '') || 'Error loading manual allocation data')
    } finally {
      setLoading(false)
    }
  }

  async function handleConfirmAllocation() {
    if (!allocatingTarget || !canConfirmAllocation) return

    setSubmitting(true)
    setError('')
    try {
      const res = await fetch('/api/allocation/manual-allocate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          student_id: allocatingTarget.student.student_id,
          slot_key: allocatingTarget.slot.slot_key,
          course_id: selectedCourseId,
        }),
      })

      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.message || data.error || 'Failed to manually allocate course')
      }

      setSuccess(data.message || 'Course allocated successfully')
      setTimeout(() => setSuccess(''), 4000)
      setAllocatingTarget(null)
      setSelectedCourseId('')
      // Refresh list
      fetchData(selectedSemester)
    } catch (err: unknown) {
      setError((err instanceof Error ? err.message : '') || 'Failed to allocate course')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className={styles.container}>
      {/* Header controls */}
      <div className={styles.headerCard}>
        <div className={styles.headerInfo}>
          <h2 className={styles.title}>
            Reactive Manual Allocation
          </h2>
          <p className={styles.subtitle}>
            Resolve unplaced papers using courses allowed by each student&apos;s curriculum and available seats.
          </p>
        </div>

        <div className={styles.headerControls}>
          <span className={styles.controlLabel}>Semester:</span>
          <SemesterFilterButtons
            parity={semesterParity}
            value={selectedSemester}
            label="Manual allocation semester"
            onChange={setSelectedSemester}
          />

          <button
            type="button"
            className={styles.refreshBtn}
            onClick={() => void refreshDatasets([
              `/api/allocation/unresolved?semesterId=${selectedSemester}`, `/api/allocation/remaining-seats?semesterId=${selectedSemester}`,
            ], () => fetchData(selectedSemester))}
            disabled={loading || !!allocatingTarget}
          >
            <RefreshCw size={14} aria-hidden="true" />
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>

      {error && (
        <div className={styles.errorBanner}>
          {error}
        </div>
      )}

      {success && (
        <div className={styles.successBanner}>
          <CheckCircle size={16} />
          {success}
        </div>
      )}

      {/* Main Grid: Section 1 (Unresolved Students) & Section 2 (Remaining Capacity) */}
      <div className={styles.mainGrid}>
        {/* Section 1: Unresolved Students */}
        <div className={styles.panelCard}>
          <div className={styles.panelHeader}>
            <h3 className={styles.panelTitle}>
              <AlertTriangle size={18} color="#d97706" />
              Unresolved Students ({unresolvedStudents.length})
            </h3>
            <span className={styles.panelHint}>
              Contacted students requiring placement
            </span>
          </div>

          {loading ? (
            <LoadingState layout="table" message="Loading unresolved students…" />
          ) : !allocationCompleted ? (
            <div className={styles.awaitingBox}>
              <h3>Awaiting course allocation</h3>
              <p>All submitted papers, including fixed papers, stay pending until the Campus Director completes allocation. Manual resolution becomes available afterward.</p>
            </div>
          ) : unresolvedStudents.length === 0 ? (
            <div className={styles.emptyBox}>
              <CheckCircle size={32} color="#22c55e" />
              <p className={styles.emptyTitle}>
                All student elective slots are fully resolved!
              </p>
              <span className={styles.emptyText}>
                No students currently have empty or unresolved elective papers in Semester {selectedSemester}.
              </span>
            </div>
          ) : (
            <div className={styles.list}>
              {unresolvedStudents.map((st) => (
                <div key={st.student_id} className={styles.studentCard}>
                  <div className={styles.studentHeader}>
                    <div className={styles.studentMeta}>
                      <p className={styles.studentName}>
                        {st.full_name}
                      </p>
                      <p className={styles.studentReg}>
                        Reg: {st.register_number}
                      </p>
                    </div>
                    <span className={styles.unresolvedBadge}>
                      {st.unresolved_slots.length} Unresolved Slot(s)
                    </span>
                  </div>

                  {/* Slots list */}
                  <div className={styles.slotList}>
                    {st.unresolved_slots.map((slot) => (
                      <div key={slot.slot_key} className={styles.slotRow}>
                        <div className={styles.slotInfo}>
                          <span className={styles.slotTitle}>
                            Paper {slot.slot_number} ({slot.slot_key})
                          </span>
                          <div className={styles.choicesRow}>
                            <span className={styles.choicesLabel}>Submitted choices:</span>
                            {slot.submitted_preferences.length === 0 ? (
                              <span className={styles.choicesNone}>None</span>
                            ) : (
                              slot.submitted_preferences.map((p) => (
                                <span key={p.course_id} className={styles.choiceChip}>
                                  <strong>#{p.rank}</strong> {p.course_code}
                                </span>
                              ))
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          className={styles.allocateBtn}
                          onClick={() => {
                            setAllocatingTarget({ student: st, slot })
                            setSelectedCourseId('')
                          }}
                        >
                          <UserCheck size={14} />
                          Allocate
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Section 2: Remaining Department Capacity */}
        <div className={styles.panelCard}>
          <div className={styles.panelHeader}>
            <h3 className={styles.panelTitle}>
              <BookOpen size={18} color="#1e40af" />
              Department Course Capacity
            </h3>
          </div>

          {loading ? (
            <LoadingState layout="table" message="Loading capacities…" />
          ) : remainingCourses.length === 0 ? (
            <p className={styles.emptyCapacityText}>
              No departmental courses configured for Semester {selectedSemester}.
            </p>
          ) : (
            <div className={styles.capacityList}>
              {remainingCourses.map((c) => {
                const isFull = c.remaining_seats <= 0
                return (
                  <div key={c.id} className={styles.capacityCard}>
                    <div className={styles.capacityHeader}>
                      <div className={styles.capacityInfo}>
                        <span className={styles.courseCode}>
                          {c.course_code}
                        </span>
                        <p className={styles.courseTitle}>
                          {c.title}
                        </p>
                      </div>
                      <span className={`${styles.seatsBadge} ${isFull ? styles.seatsFull : styles.seatsOpen}`}>
                        {c.remaining_seats} seat{c.remaining_seats === 1 ? '' : 's'} left
                      </span>
                    </div>

                    <div className={styles.capacityMeta}>
                      <span>
                        Allocated: {c.total_allocated} / {c.seat_limit}
                      </span>
                      <span>
                        {c.category} • {c.credits} cr
                      </span>
                    </div>

                    {/* Progress bar */}
                    <div className={styles.progressTrack}>
                      <div
                        className={`${styles.progressFill} ${isFull ? styles.progressFillFull : ''}`}
                        style={{
                          width: `${Math.min(100, Math.round((c.total_allocated / (c.seat_limit || 1)) * 100))}%`,
                        }}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {/* Allocation Action Modal */}
      {allocatingTarget && (
        <div className={styles.modalOverlay}>
          <div className={styles.modalCard}>
            <div>
              <h3 className={styles.modalTitle}>
                Manual Course Placement
              </h3>
              <p className={styles.modalSubtitle}>
                Choose a course allowed for this paper in the student&apos;s curriculum.
              </p>
            </div>

            <div className={styles.summaryBox}>
              <div className={styles.summaryRow}>
                <span className={styles.summaryLabel}>Student:</span>
                <strong>{allocatingTarget.student.full_name}</strong>
              </div>
              <div className={styles.summaryRow}>
                <span className={styles.summaryLabel}>CAP Register:</span>
                <span style={{ fontFamily: 'monospace' }}>
                  {allocatingTarget.student.register_number}
                </span>
              </div>
              <div className={styles.summaryRow}>
                <span className={styles.summaryLabel}>Target Paper:</span>
                <strong style={{ color: "var(--portal-info-text,#1e40af)" }}>
                  Paper {allocatingTarget.slot.slot_number} ({placementSlotName || allocatingTarget.slot.slot_key})
                </strong>
              </div>
            </div>

            {/* Course Selector */}
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel}>
                Select Course:
              </label>
              <select
                className={styles.courseSelect}
                value={selectedCourseId}
                onChange={(e) => setSelectedCourseId(e.target.value)}
                disabled={placementLoading || !!placementError || submitting}
                aria-label="Course for this paper"
                aria-describedby="placement-course-status"
              >
                <option value="">{placementLoading ? 'Loading courses…' : '— Select an available course —'}</option>
                {placementCourses
                  .map((c) => (
                    <option key={c.id} value={c.id} disabled={!c.can_allocate}>
                      {c.course_code} — {c.title} ({c.can_allocate ? `${c.remaining_seats} seats remaining` : c.unavailable_reason})
                    </option>
                  ))}
              </select>
              {placementCourses.find(course => course.id === selectedCourseId)?.prerequisites?.length ? (
                <details><summary>Course prerequisites (guidance)</summary>
                  <ol style={{ listStyle: 'decimal', paddingLeft: '1.5rem' }}>{placementCourses.find(course => course.id === selectedCourseId)?.prerequisites?.map((point, index) => <li key={index}>{point}</li>)}</ol>
                </details>
              ) : null}
              <div id="placement-course-status" role={placementError ? 'alert' : 'status'} className={styles.fieldStatus}>
                {placementError || (placementLoading ? 'Checking courses and available seats…'
                  : placementCourses.length === 0 ? 'No courses are configured for this paper in the student’s curriculum.'
                  : !placementCourses.some(c => c.can_allocate) ? 'No course can currently be assigned to this paper. The listed courses show full capacity or another placement restriction.'
                  : 'Courses already assigned to another paper or with no remaining seats are shown but cannot be selected.')}
              </div>
            </div>

            {error && (
              <div className={styles.modalError}>
                {error}
              </div>
            )}

            {/* Modal Actions */}
            <div className={styles.modalActions}>
              <button
                type="button"
                className={styles.cancelBtn}
                onClick={() => setAllocatingTarget(null)}
                disabled={submitting}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.confirmBtn}
                onClick={handleConfirmAllocation}
                disabled={!canConfirmAllocation}
              >
                {submitting ? <LoadingIndicator message="Allocating…" /> : 'Confirm Allocation →'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
