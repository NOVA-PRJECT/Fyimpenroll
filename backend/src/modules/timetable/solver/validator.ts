import type {
  AIGeneratorResponse,
  CourseNode,
  ValidationViolation,
  SlotMap,
  ParallelGroup,
  TeacherReservation,
  EffectiveRuleDocument,
  RuleDefinition,
} from './types'
import {
  checkCompleteCoverage,
  checkCourseAssignments,
  checkParallelGroupSync,
  checkParallelHalfBlockOverlaps,
  checkSlotCategoryPurity,
  checkTeacherReservations,
  type ValidatorContext,
} from './validator-rules'

export function validateTimetable(
  response: AIGeneratorResponse,
  courses: CourseNode[],
  _slotMap: SlotMap,
  parallelGroups: ParallelGroup[] = [],
  teacherReservations: TeacherReservation[] = [],
  options?: {
    semester?: number
    effectiveRules?: EffectiveRuleDocument | RuleDefinition[]
    allowPartial?: boolean // Review previews only; publication always requires complete coverage.
  },
): ValidationViolation[] {
  const semester = options?.semester
  let rulesList: RuleDefinition[] = []
  if (options?.effectiveRules) {
    if (Array.isArray(options.effectiveRules)) {
      rulesList = options.effectiveRules
    } else if (options.effectiveRules.rules) {
      rulesList = options.effectiveRules.rules
    }
  }
  rulesList = rulesList.filter((rule) => !rule.targetSemester || rule.targetSemester === semester)

  const ctx: ValidatorContext = {
    response,
    courses,
    courseMap: new Map(courses.map((c) => [c.courseId, c])),
    assignmentByCourse: new Map(response.assignments.map((a) => [a.courseId, a])),
    parallelGroups,
    teacherReservations,
    rulesList,
    timeLimitRules: rulesList.filter((r) => r.kind === 'CAMPUS_TIME_LIMIT' || r.kind === 'DAY_WINDOW'),
    semester,
    allowPartial: Boolean(options?.allowPartial),
    studentSchedule: new Map(),
    teacherSchedule: new Map(),
  }

  const violations: ValidationViolation[] = []
  checkCompleteCoverage(ctx, violations)
  checkCourseAssignments(ctx, violations)
  checkTeacherReservations(ctx, violations)
  checkParallelHalfBlockOverlaps(ctx, violations)
  checkParallelGroupSync(ctx, violations)
  checkSlotCategoryPurity(ctx, violations)
  return violations
}

export function violationsToText(violations: ValidationViolation[]): string[] {
  return violations.map((v) => v.detail)
}
