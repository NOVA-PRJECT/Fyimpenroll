import { MIN_COURSE_ENROLLMENT } from '@fyimp/contracts'

export { MIN_COURSE_ENROLLMENT }

export interface MinEnrollmentCourse {
  id: string
  course_code: string
  title: string
  semester: number
  seat_limit: number
  enforce_min_enrollment: boolean
}

export interface MinEnrollmentAllocation {
  student_id: string
  preference_id: string
  slot_key: string
  course_id: string
  metadata: Record<string, any>
  allocated_by?: string
}

export interface MinEnrollmentUnallocated {
  student_id: string
  preference_id: string
  slot_key: string
  metadata: Record<string, any>
}

export interface MinEnrollmentSlotPref {
  slot: number
  is_fixed?: boolean
  choices: Array<{ course_id: string; rank: number }>
}

export interface MinEnrollmentStudentPref {
  student_id: string
  preference_id: string
  submitted_at: string
  student_semester: number
  slots: MinEnrollmentSlotPref[]
}

export interface DroppedCourseRef {
  course_id: string
  course_code: string
  title: string
}

export interface DroppedCourseReplacement {
  course_id: string
  course_code: string
  title: string
  student_count: number
}

export interface DroppedCourseSummary {
  course_id: string
  course_code: string
  title: string
  enrolled_before_drop: number
  reassigned_count: number
  unallocated_count: number
  replacements: DroppedCourseReplacement[]
}

export interface ConsolidateMinEnrollmentInput {
  runId: string
  threshold?: number
  courseMap: Map<string, MinEnrollmentCourse>
  studentPreferences: MinEnrollmentStudentPref[]
  studentSlotState: Map<string, Map<string, { resolved: boolean; course_id: string | null }>>
  allocations: MinEnrollmentAllocation[]
  remainingElectiveSeats: Map<string, number>
  existingCampusEnrollmentCounts: Map<string, number>
  existingStudentCourses: Map<string, Set<string>>
  nowIso?: string
}

export interface ConsolidateMinEnrollmentResult {
  allocations: MinEnrollmentAllocation[]
  droppedUnallocated: Map<string, MinEnrollmentUnallocated>
  droppedCourses: DroppedCourseSummary[]
  droppedCourseIds: Set<string>
  droppedFixedSlotKeys: Set<string>
}

function slotStateKey(studentId: string, slotKey: string): string {
  return `${studentId}:${slotKey}`
}

/**
 * Enforces the minimum per-campus enrollment threshold on courses flagged
 * `enforce_min_enrollment === true`.
 *
 * Iteratively drops the lowest-enrolled eligible course with `1 <= campusTotal < threshold`
 * (skipping courses backed solely by pre-existing immutable registrations) and reassigns
 * displaced slots to their next available ranked choice while keeping surviving courses locked.
 */
export function consolidateMinEnrollment(
  input: ConsolidateMinEnrollmentInput,
): ConsolidateMinEnrollmentResult {
  const threshold = input.threshold ?? MIN_COURSE_ENROLLMENT
  const nowIso = input.nowIso ?? new Date().toISOString()

  const activeAllocations = input.allocations.slice()
  const droppedUnallocated = new Map<string, MinEnrollmentUnallocated>()
  const droppedCourses: DroppedCourseSummary[] = []
  const droppedCourseIds = new Set<string>()
  const droppedFixedSlotKeys = new Set<string>()
  const droppedHistoryBySlot = new Map<string, DroppedCourseRef[]>()

  const prefByStudent = new Map<string, MinEnrollmentStudentPref>()
  for (const pref of input.studentPreferences) {
    prefByStudent.set(pref.student_id, pref)
  }

  while (true) {
    const newCampusCounts = new Map<string, number>()
    const allocCountByCourse = new Map<string, number>()

    for (const alloc of activeAllocations) {
      allocCountByCourse.set(alloc.course_id, (allocCountByCourse.get(alloc.course_id) || 0) + 1)
      const alreadyCounted = input.existingStudentCourses.get(alloc.student_id)?.has(alloc.course_id) ?? false
      if (!alreadyCounted) {
        newCampusCounts.set(alloc.course_id, (newCampusCounts.get(alloc.course_id) || 0) + 1)
      }
    }

    let victimCourse: MinEnrollmentCourse | null = null
    let victimTotal = Infinity

    for (const [courseId, runAllocCount] of allocCountByCourse.entries()) {
      if (runAllocCount <= 0 || droppedCourseIds.has(courseId)) continue
      const course = input.courseMap.get(courseId)
      if (!course || course.enforce_min_enrollment !== true) continue

      const campusTotal =
        (input.existingCampusEnrollmentCounts.get(courseId) || 0) +
        (newCampusCounts.get(courseId) || 0)

      if (campusTotal < 1 || campusTotal >= threshold) continue

      if (
        !victimCourse ||
        campusTotal < victimTotal ||
        (campusTotal === victimTotal &&
          (course.course_code.localeCompare(victimCourse.course_code) < 0 ||
            (course.course_code === victimCourse.course_code && course.id.localeCompare(victimCourse.id) < 0)))
      ) {
        victimCourse = course
        victimTotal = campusTotal
      }
    }

    if (!victimCourse) break

    const victim = victimCourse
    droppedCourseIds.add(victim.id)

    const displaced: MinEnrollmentAllocation[] = []
    let writeIdx = 0
    for (let i = 0; i < activeAllocations.length; i++) {
      const alloc = activeAllocations[i]
      if (alloc.course_id === victim.id) {
        displaced.push(alloc)
      } else {
        activeAllocations[writeIdx++] = alloc
      }
    }
    activeAllocations.length = writeIdx

    // Free seats held by displaced allocations that were deducted from remainingElectiveSeats.
    for (const d of displaced) {
      const slotMap = input.studentSlotState.get(d.student_id)
      if (slotMap) {
        slotMap.set(d.slot_key, { resolved: false, course_id: null })
      }
      const alreadyCounted = input.existingStudentCourses.get(d.student_id)?.has(victim.id) ?? false
      if (!alreadyCounted) {
        input.remainingElectiveSeats.set(
          victim.id,
          (input.remainingElectiveSeats.get(victim.id) ?? 0) + 1,
        )
      }
      const key = slotStateKey(d.student_id, d.slot_key)
      const prevHistory = droppedHistoryBySlot.get(key) ?? []
      droppedHistoryBySlot.set(key, [
        ...prevHistory,
        { course_id: victim.id, course_code: victim.course_code, title: victim.title },
      ])
    }

    // Deterministic reassignment priority: score DESC, submitted_at ASC, student_id ASC, slot_key ASC.
    displaced.sort((a, b) => {
      const prefA = prefByStudent.get(a.student_id)
      const prefB = prefByStudent.get(b.student_id)
      const scoreA = typeof a.metadata?.score === 'number'
        ? a.metadata.score
        : Math.max(0, (prefA?.student_semester ?? victim.semester) - victim.semester)
      const scoreB = typeof b.metadata?.score === 'number'
        ? b.metadata.score
        : Math.max(0, (prefB?.student_semester ?? victim.semester) - victim.semester)
      if (scoreB !== scoreA) return scoreB - scoreA
      const timeA = prefA ? new Date(prefA.submitted_at).getTime() : 0
      const timeB = prefB ? new Date(prefB.submitted_at).getTime() : 0
      if (timeA !== timeB) return timeA - timeB
      const studentCmp = a.student_id.localeCompare(b.student_id)
      if (studentCmp !== 0) return studentCmp
      return a.slot_key.localeCompare(b.slot_key)
    })

    let reassignedCount = 0
    let unallocatedCount = 0
    const replacementCounts = new Map<string, number>()

    for (const d of displaced) {
      const key = slotStateKey(d.student_id, d.slot_key)
      const history = droppedHistoryBySlot.get(key) ?? [
        { course_id: victim.id, course_code: victim.course_code, title: victim.title },
      ]
      const pref = prefByStudent.get(d.student_id)
      const slotNum = parseInt(d.slot_key.replace('slot_', ''), 10)
      const slotPref = pref?.slots.find((s) => s.slot === slotNum)
      const slotMap = input.studentSlotState.get(d.student_id)

      const sortedChoices = slotPref && !slotPref.is_fixed
        ? [...slotPref.choices].sort((a, b) => a.rank - b.rank)
        : []

      let assignedTarget: MinEnrollmentCourse | null = null
      let assignedRank = 0

      for (const choice of sortedChoices) {
        if (droppedCourseIds.has(choice.course_id)) continue
        const target = input.courseMap.get(choice.course_id)
        if (!target) continue

        let alreadyAssignedThisCourse = false
        if (slotMap) {
          for (let s = 1; s <= 8; s++) {
            if (slotMap.get(`slot_${s}`)?.course_id === target.id) {
              alreadyAssignedThisCourse = true
              break
            }
          }
        }
        if (alreadyAssignedThisCourse) continue

        const remSeats = input.remainingElectiveSeats.get(target.id) ?? 0
        if (remSeats <= 0) continue

        assignedTarget = target
        assignedRank = choice.rank
        break
      }

      if (assignedTarget) {
        input.remainingElectiveSeats.set(
          assignedTarget.id,
          (input.remainingElectiveSeats.get(assignedTarget.id) ?? 1) - 1,
        )
        if (slotMap) {
          slotMap.set(d.slot_key, { resolved: true, course_id: assignedTarget.id })
        }
        droppedUnallocated.delete(key)

        activeAllocations.push({
          student_id: d.student_id,
          preference_id: d.preference_id,
          slot_key: d.slot_key,
          course_id: assignedTarget.id,
          allocated_by: `rank_${assignedRank}`,
          metadata: {
            allocated_by: `rank_${assignedRank}`,
            run_id: input.runId,
            round: assignedRank,
            score: Math.max(0, (pref?.student_semester ?? assignedTarget.semester) - assignedTarget.semester),
            allocated_at: nowIso,
            replaced_reason: 'below_min_enrollment',
            replaced_course_id: victim.id,
            replaced_course_code: victim.course_code,
            replaced_courses: history,
          },
        })

        reassignedCount += 1
        replacementCounts.set(assignedTarget.id, (replacementCounts.get(assignedTarget.id) || 0) + 1)
      } else {
        if (slotPref?.is_fixed) {
          droppedFixedSlotKeys.add(key)
        }
        droppedUnallocated.set(key, {
          student_id: d.student_id,
          preference_id: d.preference_id,
          slot_key: d.slot_key,
          metadata: {
            allocated_by: 'unallocated',
            reason: 'below_min_enrollment',
            dropped_course_id: victim.id,
            dropped_course_code: victim.course_code,
            dropped_course_title: victim.title,
            replaced_courses: history,
            run_id: input.runId,
            attempted_at: nowIso,
          },
        })
        unallocatedCount += 1
      }
    }

    const replacements: DroppedCourseReplacement[] = Array.from(replacementCounts.entries())
      .map(([courseId, studentCount]) => {
        const target = input.courseMap.get(courseId)!
        return {
          course_id: courseId,
          course_code: target.course_code,
          title: target.title,
          student_count: studentCount,
        }
      })
      .sort((a, b) => a.course_code.localeCompare(b.course_code) || a.course_id.localeCompare(b.course_id))

    droppedCourses.push({
      course_id: victim.id,
      course_code: victim.course_code,
      title: victim.title,
      enrolled_before_drop: victimTotal,
      reassigned_count: reassignedCount,
      unallocated_count: unallocatedCount,
      replacements,
    })
  }

  return {
    allocations: activeAllocations,
    droppedUnallocated,
    droppedCourses,
    droppedCourseIds,
    droppedFixedSlotKeys,
  }
}
