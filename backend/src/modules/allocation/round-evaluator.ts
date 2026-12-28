export interface EvaluatorCourse {
  id: string
  semester: number
  seat_limit: number
}

export interface EvaluatorSlotPref {
  slot: number
  is_fixed?: boolean
  choices: Array<{ course_id: string; rank: number }>
}

export interface EvaluatorStudentPref {
  student_id: string
  preference_id: string
  submitted_at: string
  student_semester: number
  slots: EvaluatorSlotPref[]
}

export interface EvaluatorAllocation {
  student_id: string
  preference_id: string
  slot_key: string
  course_id: string
  metadata: Record<string, any>
  allocated_by?: string
}

export type SlotStateMap = Map<string, Map<string, { resolved: boolean; course_id: string | null }>>

/**
 * Resolves fixed blueprint slots in memory and deducts remaining capacity only
 * when the student was not already enrolled in that course (R10, R13).
 */
export function resolveFixedSlots(params: {
  runId: string
  studentPreferences: EvaluatorStudentPref[]
  studentSlotState: SlotStateMap
  remainingElectiveSeats: Map<string, number>
  existingStudentCourses: Map<string, Set<string>>
}): EvaluatorAllocation[] {
  const { runId, studentPreferences, studentSlotState, remainingElectiveSeats, existingStudentCourses } = params
  const fixedAllocations: EvaluatorAllocation[] = []

  for (const pref of studentPreferences) {
    const slotMap = studentSlotState.get(pref.student_id)
    if (!slotMap) continue
    const alreadyEnrolled = existingStudentCourses.get(pref.student_id)

    for (const slotItem of pref.slots) {
      if (!slotItem.is_fixed || slotItem.choices.length === 0) continue
      const slotKey = `slot_${slotItem.slot}`
      const fixedCourseId = slotItem.choices[0].course_id
      slotMap.set(slotKey, { resolved: true, course_id: fixedCourseId })

      if (!alreadyEnrolled?.has(fixedCourseId)) {
        const curRem = remainingElectiveSeats.get(fixedCourseId) ?? 0
        remainingElectiveSeats.set(fixedCourseId, Math.max(0, curRem - 1))
      }

      fixedAllocations.push({
        student_id: pref.student_id,
        preference_id: pref.preference_id,
        slot_key: slotKey,
        course_id: fixedCourseId,
        allocated_by: 'fixed',
        metadata: { allocated_by: 'fixed', run_id: runId },
      })
    }
  }

  return fixedAllocations
}

/**
 * Runs one deterministic rank-first elective round (F18, F20):
 * Score DESC -> submitted_at ASC -> student_id ASC.
 */
export function executeElectiveRound(params: {
  runId: string
  roundNumber: 1 | 2 | 3
  studentPreferences: EvaluatorStudentPref[]
  courseMap: Map<string, EvaluatorCourse>
  studentSlotState: SlotStateMap
  remainingElectiveSeats: Map<string, number>
  nowIso?: string
}): EvaluatorAllocation[] {
  const { runId, roundNumber, studentPreferences, courseMap, studentSlotState, remainingElectiveSeats } = params
  const allocatedAt = params.nowIso ?? new Date().toISOString()

  const courseCandidates = new Map<
    string,
    Array<{ prefId: string; studentId: string; submittedAt: string; slotKey: string; score: number }>
  >()

  for (const pref of studentPreferences) {
    const slotMap = studentSlotState.get(pref.student_id)
    if (!slotMap) continue

    for (const slotItem of pref.slots) {
      const slotKey = `slot_${slotItem.slot}`
      const currentSlot = slotMap.get(slotKey)
      if (!currentSlot || currentSlot.resolved || slotItem.is_fixed) continue

      const targetPref = slotItem.choices.find((c) => c.rank === roundNumber)
      if (!targetPref) continue

      const course = courseMap.get(targetPref.course_id)
      if (!course) continue

      let alreadyAssignedThisCourse = false
      for (let s = 1; s <= 8; s++) {
        if (slotMap.get(`slot_${s}`)?.course_id === course.id) {
          alreadyAssignedThisCourse = true
          break
        }
      }
      if (alreadyAssignedThisCourse) continue

      const score = Math.max(0, pref.student_semester - course.semester)
      let bucket = courseCandidates.get(course.id)
      if (!bucket) {
        bucket = []
        courseCandidates.set(course.id, bucket)
      }
      bucket.push({
        prefId: pref.preference_id,
        studentId: pref.student_id,
        submittedAt: pref.submitted_at,
        slotKey,
        score,
      })
    }
  }

  const allocations: EvaluatorAllocation[] = []

  for (const [courseId, candidates] of courseCandidates.entries()) {
    const remSeats = remainingElectiveSeats.get(courseId) ?? 0
    if (remSeats <= 0 || candidates.length === 0) continue

    candidates.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score
      const timeA = new Date(a.submittedAt).getTime()
      const timeB = new Date(b.submittedAt).getTime()
      if (timeA !== timeB) return timeA - timeB
      return a.studentId.localeCompare(b.studentId)
    })

    const winnersCount = Math.min(remSeats, candidates.length)
    for (let i = 0; i < winnersCount; i++) {
      const winner = candidates[i]
      const slotMap = studentSlotState.get(winner.studentId)
      if (!slotMap || slotMap.get(winner.slotKey)?.resolved) continue

      let alreadyAssignedThisCourse = false
      for (let s = 1; s <= 8; s++) {
        if (slotMap.get(`slot_${s}`)?.course_id === courseId) {
          alreadyAssignedThisCourse = true
          break
        }
      }
      if (alreadyAssignedThisCourse) continue

      slotMap.set(winner.slotKey, { resolved: true, course_id: courseId })
      remainingElectiveSeats.set(courseId, (remainingElectiveSeats.get(courseId) ?? 1) - 1)

      allocations.push({
        student_id: winner.studentId,
        preference_id: winner.prefId,
        slot_key: winner.slotKey,
        course_id: courseId,
        allocated_by: `rank_${roundNumber}`,
        metadata: {
          allocated_by: `rank_${roundNumber}`,
          run_id: runId,
          round: roundNumber,
          score: winner.score,
          allocated_at: allocatedAt,
        },
      })
    }
  }

  return allocations
}
