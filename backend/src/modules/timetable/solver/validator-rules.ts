import type {
  AIGeneratorResponse,
  CourseNode,
  ParallelGroup,
  RuleDefinition,
  TeacherReservation,
  ValidationViolation,
} from './types'
import { buildCampusPaperGroups, CAMPUS_WIDE_CATEGORIES } from './campus-paper-groups'

export interface ValidatorContext {
  response: AIGeneratorResponse
  courses: CourseNode[]
  courseMap: Map<string, CourseNode>
  assignmentByCourse: Map<string, AIGeneratorResponse['assignments'][number]>
  parallelGroups: ParallelGroup[]
  teacherReservations: TeacherReservation[]
  rulesList: RuleDefinition[]
  timeLimitRules: RuleDefinition[]
  semester?: number
  allowPartial: boolean
  studentSchedule: Map<string, Set<string>>
  teacherSchedule: Map<string, Set<string>>
}

function ruleMatchesCourse(rule: RuleDefinition, course: CourseNode, category: string, semester?: number): boolean {
  return (
    (!rule.targetSemester || rule.targetSemester === semester) &&
    (!rule.targetCourseId || rule.targetCourseId === course.courseId) &&
    (!rule.targetDepartmentId || rule.targetDepartmentId === course.departmentId) &&
    (!rule.targetCategory || rule.targetCategory.toUpperCase().trim() === category) &&
    (!rule.parameters?.courseCodes || rule.parameters.courseCodes.includes(course.courseCode))
  )
}

export function checkCompleteCoverage(ctx: ValidatorContext, violations: ValidationViolation[]): void {
  if (ctx.allowPartial) return
  for (const course of ctx.courses) {
    if (course.theoryHours > 0 || course.practicalHours > 0) {
      const assignment = ctx.assignmentByCourse.get(course.courseId)
      if (!assignment || assignment.slots.length === 0) {
        violations.push({
          type: 'unplaced_course',
          courseId: course.courseId,
          detail: `Course ${course.courseCode} has ${course.theoryHours} theory and ${course.practicalHours} practical hours but was not scheduled.`,
        })
      }
    }
  }
}

export function checkCourseAssignments(ctx: ValidatorContext, violations: ValidationViolation[]): void {
  for (const assignment of ctx.response.assignments) {
    const course = ctx.courseMap.get(assignment.courseId)
    if (!course) continue

    const category = (course.category || '').toUpperCase().trim()
    const categoryWindows = ctx.rulesList.filter(
      (r) => r.kind === 'CATEGORY_WINDOW' && r.isHard && ruleMatchesCourse(r, course, category, ctx.semester),
    )

    let theoryCount = 0
    let practicalCount = 0
    const seenSlotsInCourse = new Set<string>()

    for (const slot of assignment.slots) {
      if (slot.day < 1 || slot.day > 5 || slot.period < 1 || slot.period > 6) {
        violations.push({
          type: 'hours_mismatch',
          courseId: assignment.courseId,
          day: slot.day,
          period: slot.period,
          detail: `Invalid slot Day ${slot.day} Period ${slot.period} outside operational timetable domain (Mon-Fri, P1-P6).`,
        })
        continue
      }

      checkTimeLimitsAndWindows(ctx, course, category, categoryWindows, slot, violations)

      const key = `${slot.day}-${slot.period}`
      if (seenSlotsInCourse.has(key)) {
        violations.push({
          type: 'hours_mismatch',
          courseId: assignment.courseId,
          day: slot.day,
          period: slot.period,
          detail: `Course ${course.courseCode} has duplicate assignment at Day ${slot.day} Period ${slot.period}.`,
        })
      } else {
        seenSlotsInCourse.add(key)
      }

      if (slot.sessionType === 'theory') theoryCount++
      if (slot.sessionType === 'practical') practicalCount++

      if (
        slot.period === 4 &&
        assignment.slots.some((s) => s.day === slot.day && s.period === 3 && s.isLabBlock)
      ) {
        violations.push({
          type: 'lunch_overlap',
          courseId: assignment.courseId,
          day: slot.day,
          period: slot.period,
          detail: `Course ${course.courseCode} has a lab block spanning P3→P4 (crosses lunch break)`,
        })
      }

      for (const studentId of course.studentIds) {
        let occupied = ctx.studentSchedule.get(studentId)
        if (!occupied) {
          occupied = new Set()
          ctx.studentSchedule.set(studentId, occupied)
        }
        if (occupied.has(key)) {
          violations.push({
            type: 'student_conflict',
            courseId: assignment.courseId,
            studentId,
            day: slot.day,
            period: slot.period,
            detail: `Student ${studentId} has two courses at Day ${slot.day} Period ${slot.period} including ${course.courseCode}`,
          })
        } else {
          occupied.add(key)
        }
      }

      if (course.teacherId) {
        let occupied = ctx.teacherSchedule.get(course.teacherId)
        if (!occupied) {
          occupied = new Set()
          ctx.teacherSchedule.set(course.teacherId, occupied)
        }
        if (occupied.has(key)) {
          violations.push({
            type: 'teacher_conflict',
            courseId: assignment.courseId,
            teacherId: course.teacherId,
            day: slot.day,
            period: slot.period,
            detail: `Teacher ${course.teacherId} is scheduled for multiple courses at Day ${slot.day} Period ${slot.period} including ${course.courseCode}`,
          })
        } else {
          occupied.add(key)
        }
      }
    }

    checkHoursAndMdcSplit(ctx, course, category, assignment, theoryCount, practicalCount, violations)
    checkLabBlocks(course, assignment, violations)
  }
}

function checkTimeLimitsAndWindows(
  ctx: ValidatorContext,
  course: CourseNode,
  category: string,
  categoryWindows: RuleDefinition[],
  slot: AIGeneratorResponse['assignments'][number]['slots'][number],
  violations: ValidationViolation[],
): void {
  for (const tRule of ctx.timeLimitRules) {
    if (tRule.isHard && ruleMatchesCourse(tRule, course, category, ctx.semester)) {
      const params = tRule.parameters || {}
      const allowedDays: number[] | undefined = params.days || params.allowed_days
      const allowedPeriods: number[] | undefined = params.periods || params.allowed_periods

      if (allowedDays && !allowedDays.includes(slot.day)) {
        violations.push({
          type: 'invalid_window',
          courseId: course.courseId,
          day: slot.day,
          period: slot.period,
          detail: `Slot Day ${slot.day} Period ${slot.period} for ${course.courseCode} violates hard time limit rule "${tRule.id}" (allowed days: ${allowedDays.join(', ')}).`,
        })
      }
      if (allowedPeriods && !allowedPeriods.includes(slot.period)) {
        violations.push({
          type: 'invalid_window',
          courseId: course.courseId,
          day: slot.day,
          period: slot.period,
          detail: `Slot Day ${slot.day} Period ${slot.period} for ${course.courseCode} violates hard time limit rule "${tRule.id}" (allowed periods: ${allowedPeriods.join(', ')}).`,
        })
      }
    }
  }

  for (const rule of categoryWindows) {
    const params = rule.parameters || {}
    const days: number[] | undefined = params.days || params.allowed_days
    const periods: number[] | undefined = params.periods || params.allowed_periods
    if ((days && !days.includes(slot.day)) || (periods && !periods.includes(slot.period))) {
      violations.push({
        type: 'invalid_window',
        courseId: course.courseId,
        day: slot.day,
        period: slot.period,
        detail: `Course ${course.courseCode} violates hard category window "${rule.id}" at Day ${slot.day} Period ${slot.period}.`,
      })
    }
  }

  // R17: Semester 1 AEC restriction — Tuesday/Wednesday P4-P6
  if (ctx.semester === 1 && category === 'AEC') {
    const paperDay = course.courseCode === 'KU01AECENG101' ? 2 : course.courseCode === 'KU01AECENG102' ? 3 : undefined
    const isAllowedDay = paperDay ? slot.day === paperDay : slot.day === 2 || slot.day === 3
    const isAllowedPeriod = slot.period >= 4 && slot.period <= 6
    if (!isAllowedDay || !isAllowedPeriod) {
      violations.push({
        type: 'invalid_window',
        courseId: course.courseId,
        day: slot.day,
        period: slot.period,
        detail: `Course ${course.courseCode} (AEC) slot Day ${slot.day} Period ${slot.period} violates Semester 1 mandatory window (${paperDay ? (paperDay === 2 ? 'Tuesday' : 'Wednesday') : 'Tuesday/Wednesday'} P4-P6).`,
      })
    }
  }

  // R18: Semester 3 VAC restriction — Monday P5+P6
  if (ctx.semester === 3 && category === 'VAC') {
    const isAllowed = slot.day === 1 && (slot.period === 5 || slot.period === 6)
    if (!isAllowed) {
      violations.push({
        type: 'invalid_window',
        courseId: course.courseId,
        day: slot.day,
        period: slot.period,
        detail: `Course ${course.courseCode} (VAC) slot Day ${slot.day} Period ${slot.period} violates Semester 3 mandatory window (strictly Monday P5+P6).`,
      })
    }
  }
}

function checkHoursAndMdcSplit(
  ctx: ValidatorContext,
  course: CourseNode,
  category: string,
  assignment: AIGeneratorResponse['assignments'][number],
  theoryCount: number,
  practicalCount: number,
  violations: ValidationViolation[],
): void {
  if (ctx.allowPartial ? theoryCount > course.theoryHours : theoryCount !== course.theoryHours) {
    violations.push({
      type: 'hours_mismatch',
      courseId: assignment.courseId,
      detail: `Course ${course.courseCode} needs ${course.theoryHours} theory hours but got ${theoryCount}`,
    })
  }
  if (ctx.allowPartial ? practicalCount > course.practicalHours : practicalCount !== course.practicalHours) {
    violations.push({
      type: 'hours_mismatch',
      courseId: assignment.courseId,
      detail: `Course ${course.courseCode} needs ${course.practicalHours} practical hours but got ${practicalCount}`,
    })
  }

  if (ctx.semester === 1 && category === 'MDC' && course.theoryHours === 3 && course.practicalHours === 0) {
    if (!ctx.allowPartial || theoryCount === 3) {
      const slotsByDay = new Map<number, number[]>()
      for (const s of assignment.slots) {
        if (!slotsByDay.has(s.day)) slotsByDay.set(s.day, [])
        slotsByDay.get(s.day)!.push(s.period)
      }
      if (slotsByDay.size !== 2) {
        violations.push({
          type: 'invalid_window',
          courseId: assignment.courseId,
          detail: `Semester 1 MDC course ${course.courseCode} must be split across exactly 2 different days (got ${slotsByDay.size} day(s)).`,
        })
      } else {
        const dayCounts = Array.from(slotsByDay.values()).map((pList) => pList.length).sort((a, b) => a - b)
        if (dayCounts[0] !== 1 || dayCounts[1] !== 2) {
          violations.push({
            type: 'invalid_window',
            courseId: assignment.courseId,
            detail: `Semester 1 MDC course ${course.courseCode} must have 1 single session on one day and a 2-hour continuous block on another day.`,
          })
        }
      }
    }

    if (theoryCount === 3) {
      for (const day of new Set(assignment.slots.map((slot) => slot.day))) {
        const periods = assignment.slots.filter((slot) => slot.day === day).map((slot) => slot.period).sort((a, b) => a - b)
        if (periods.length === 2 && (periods[1] !== periods[0] + 1 || periods[0] === 3)) {
          violations.push({
            type: 'invalid_window',
            courseId: course.courseId,
            day,
            detail: `Semester 1 MDC course ${course.courseCode} must use two consecutive periods without crossing lunch for its 2-hour theory block.`,
          })
        }
      }
    }
  }
}

function checkLabBlocks(
  course: CourseNode,
  assignment: AIGeneratorResponse['assignments'][number],
  violations: ValidationViolation[],
): void {
  const labSlots = assignment.slots.filter((s) => s.isLabBlock || s.sessionType === 'practical')
  if (labSlots.length % 2 !== 0) {
    violations.push({
      type: 'invalid_lab_block',
      courseId: assignment.courseId,
      detail: `Course ${course.courseCode} has an odd number of lab slots (${labSlots.length}) — all practical contact hours must be in exact 2-period pairs (R21).`,
    })
  }

  const labByDay = new Map<number, number[]>()
  for (const s of labSlots) {
    if (!labByDay.has(s.day)) labByDay.set(s.day, [])
    labByDay.get(s.day)!.push(s.period)
  }

  for (const [day, periods] of labByDay) {
    periods.sort((a, b) => a - b)
    for (let i = 0; i < periods.length; i += 2) {
      const pA = periods[i]
      const pB = periods[i + 1]
      if (pB === undefined) {
        violations.push({
          type: 'invalid_lab_block',
          courseId: assignment.courseId,
          day,
          detail: `Course ${course.courseCode} lab block on day ${day} has un-paired period: ${pA} (R21: no single-hour practicals permitted).`,
        })
        continue
      }
      if (pB !== pA + 1) {
        violations.push({
          type: 'invalid_lab_block',
          courseId: assignment.courseId,
          day,
          detail: `Course ${course.courseCode} lab block on day ${day} has non-consecutive periods: ${pA} and ${pB}`,
        })
      }
      if (pA === 3 && pB === 4) {
        violations.push({
          type: 'lunch_overlap',
          courseId: assignment.courseId,
          day,
          detail: `Course ${course.courseCode} lab block on day ${day} crosses lunch (P3+P4)`,
        })
      }
    }
  }
}

export function checkTeacherReservations(ctx: ValidatorContext, violations: ValidationViolation[]): void {
  for (const res of ctx.teacherReservations) {
    const resKey = `${res.day}-${res.period}`
    if (ctx.teacherSchedule.get(res.teacherId)?.has(resKey)) {
      violations.push({
        type: 'teacher_conflict',
        teacherId: res.teacherId,
        day: res.day,
        period: res.period,
        detail: `Teacher ${res.teacherId} conflicts with published timetable reservation at Day ${res.day} Period ${res.period} (from semester ${res.sourceSemester || 'other'}, course ${res.sourceCourseId || 'other'}).`,
      })
    }
  }
}

export function checkParallelHalfBlockOverlaps(ctx: ValidatorContext, violations: ValidationViolation[]): void {
  for (const assignmentA of ctx.response.assignments) {
    const courseA = ctx.courseMap.get(assignmentA.courseId)
    if (!courseA) continue

    const labByDayA = new Map<number, number[]>()
    for (const s of assignmentA.slots) {
      if (s.isLabBlock || s.sessionType === 'practical') {
        if (!labByDayA.has(s.day)) labByDayA.set(s.day, [])
        labByDayA.get(s.day)!.push(s.period)
      }
    }

    for (const [day, periodsA] of labByDayA) {
      periodsA.sort((a, b) => a - b)
      for (let i = 0; i < periodsA.length; i += 2) {
        const p1 = periodsA[i]
        const p2 = periodsA[i + 1]
        if (p2 === undefined) continue

        for (const assignmentB of ctx.response.assignments) {
          if (assignmentB.courseId === assignmentA.courseId) continue
          const courseB = ctx.courseMap.get(assignmentB.courseId)
          if (!courseB || courseB.departmentId !== courseA.departmentId) continue

          const slotsBOnDay = assignmentB.slots.filter((s) => s.day === day)
          const hasP1 = slotsBOnDay.some((s) => s.period === p1)
          const hasP2 = slotsBOnDay.some((s) => s.period === p2)

          if ((hasP1 && !hasP2) || (!hasP1 && hasP2)) {
            const presentP = hasP1 ? p1 : p2
            const missingP = hasP1 ? p2 : p1
            violations.push({
              type: 'half_block_overlap',
              courseId: assignmentB.courseId,
              day,
              period: presentP,
              detail: `Course ${courseB.courseCode} occupies only Period ${presentP} of the 2-hour block on Day ${day} (P${p1}+P${p2}) running for ${courseA.departmentName} (${courseA.courseCode}), leaving students idle in Period ${missingP}. Parallel courses must span both periods or be moved to another slot.`,
            })
          }
        }
      }
    }
  }
}

export function checkParallelGroupSync(ctx: ValidatorContext, violations: ValidationViolation[]): void {
  let mandatoryGroups: ParallelGroup[] = []
  try {
    mandatoryGroups = buildCampusPaperGroups(ctx.courses)
  } catch (error) {
    violations.push({ type: 'category_slot_mismatch', detail: (error as Error).message })
  }

  const departmentGroups = ctx.parallelGroups.filter(
    (group) => !group.courseIds.some((id) => CAMPUS_WIDE_CATEGORIES.has((ctx.courseMap.get(id)?.category || '').toUpperCase().trim())),
  )

  for (const group of [...mandatoryGroups, ...departmentGroups]) {
    const grpAssignments = group.courseIds.map(
      (courseId) => ctx.assignmentByCourse.get(courseId) || { courseId, slots: [] },
    )
    if (grpAssignments.length < 2) continue

    const refAssignment = grpAssignments[0]
    const refCourse = ctx.courseMap.get(refAssignment.courseId)
    const refSlotsStr = refAssignment.slots.map((s) => `${s.day}-${s.period}`).sort().join(',')

    for (let i = 1; i < grpAssignments.length; i++) {
      const curr = grpAssignments[i]
      const currCourse = ctx.courseMap.get(curr.courseId)
      const currSlotsStr = curr.slots.map((s) => `${s.day}-${s.period}`).sort().join(',')

      if (currSlotsStr !== refSlotsStr) {
        violations.push({
          type: 'category_slot_mismatch',
          courseId: curr.courseId,
          detail: `Parallel basket [${group.category || 'Group'}] synchronization mismatch: Course ${currCourse?.courseCode ?? curr.courseId} slots [${currSlotsStr}] do not match basket reference [${refSlotsStr}] of course ${refCourse?.courseCode ?? refAssignment.courseId}. Courses in the same parallel basket must share identical slots.`,
        })
      }
    }
  }
}

export function checkSlotCategoryPurity(ctx: ValidatorContext, violations: ValidationViolation[]): void {
  const slotCohortCategory = new Map<string, { category: string; courseCode: string }>()
  for (const assignment of ctx.response.assignments) {
    const course = ctx.courseMap.get(assignment.courseId)
    if (!course) continue
    const cat = (course.category || '').toUpperCase().trim()

    for (const slot of assignment.slots) {
      const cohortKey = `${slot.day}-${slot.period}:${course.departmentId}`
      const existing = slotCohortCategory.get(cohortKey)
      if (existing) {
        if (existing.category && cat && existing.category !== cat) {
          violations.push({
            type: 'mixed_category_conflict',
            courseId: course.courseId,
            day: slot.day,
            period: slot.period,
            detail: `Mixed category parallelization violation at Day ${slot.day} Period ${slot.period}: Course ${course.courseCode} [${cat}] is scheduled parallel with ${existing.courseCode} [${existing.category}] for the same department cohort. Parallel slots must only contain courses of the identical category.`,
          })
        }
      } else {
        slotCohortCategory.set(cohortKey, { category: cat, courseCode: course.courseCode })
      }
    }
  }
}
