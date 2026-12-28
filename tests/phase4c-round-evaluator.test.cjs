const { test } = require('node:test')
const assert = require('node:assert/strict')
const { resolveFixedSlots, executeElectiveRound } = require('../backend/dist/modules/allocation/round-evaluator')

function emptyState(studentIds) {
  return new Map(
    studentIds.map((id) => [id, new Map(Array.from({ length: 8 }, (_, i) => [`slot_${i + 1}`, { resolved: false, course_id: null }]))]),
  )
}

test('resolveFixedSlots deducts seats only once for pre-existing student enrollments', () => {
  const state = emptyState(['s1', 's2'])
  const seats = new Map([['c-fix', 2]])
  const existing = new Map([['s1', new Set(['c-fix'])]])

  const fixed = resolveFixedSlots({
    runId: 'r1',
    studentPreferences: [
      { student_id: 's1', preference_id: 'p1', submitted_at: '2026-12-01T00:00:00Z', student_semester: 3, slots: [{ slot: 1, is_fixed: true, choices: [{ course_id: 'c-fix', rank: 1 }] }] },
      { student_id: 's2', preference_id: 'p2', submitted_at: '2026-12-01T00:01:00Z', student_semester: 3, slots: [{ slot: 1, is_fixed: true, choices: [{ course_id: 'c-fix', rank: 1 }] }] },
    ],
    studentSlotState: state,
    remainingElectiveSeats: seats,
    existingStudentCourses: existing,
  })

  assert.equal(fixed.length, 2)
  assert.equal(seats.get('c-fix'), 1)
  assert.equal(state.get('s1').get('slot_1').course_id, 'c-fix')
  assert.equal(state.get('s2').get('slot_1').course_id, 'c-fix')
})

test('executeElectiveRound orders by score DESC, submitted_at ASC, student_id ASC and prevents duplicates', () => {
  const state = emptyState(['s-a', 's-b', 's-c'])
  const seats = new Map([['c1', 2], ['c2', 5]])
  const courseMap = new Map([
    ['c1', { id: 'c1', semester: 1, seat_limit: 2 }],
    ['c2', { id: 'c2', semester: 1, seat_limit: 5 }],
  ])
  const prefs = [
    { student_id: 's-b', preference_id: 'pb', submitted_at: '2026-12-01T10:00:00Z', student_semester: 1, slots: [{ slot: 2, is_fixed: false, choices: [{ course_id: 'c1', rank: 1 }, { course_id: 'c2', rank: 2 }] }] },
    { student_id: 's-a', preference_id: 'pa', submitted_at: '2026-12-01T10:00:00Z', student_semester: 1, slots: [{ slot: 2, is_fixed: false, choices: [{ course_id: 'c1', rank: 1 }] }] },
    { student_id: 's-c', preference_id: 'pc', submitted_at: '2026-12-02T10:00:00Z', student_semester: 3, slots: [{ slot: 2, is_fixed: false, choices: [{ course_id: 'c1', rank: 1 }] }, { slot: 3, is_fixed: false, choices: [{ course_id: 'c1', rank: 1 }] }] },
  ]

  const r1 = executeElectiveRound({ runId: 'r1', roundNumber: 1, studentPreferences: prefs, courseMap, studentSlotState: state, remainingElectiveSeats: seats, nowIso: '2026-12-28T00:00:00Z' })
  // Preserves exact original loop semantics (winnersCount = Math.min(remSeats, candidates.length)):
  // s-c's duplicate slot_3 consumes the second iteration and is skipped rather than advancing to s-a.
  assert.deepEqual(r1.map((a) => [a.student_id, a.slot_key, a.course_id]), [['s-c', 'slot_2', 'c1']])
  assert.equal(seats.get('c1'), 1)

  const r2 = executeElectiveRound({ runId: 'r1', roundNumber: 2, studentPreferences: prefs, courseMap, studentSlotState: state, remainingElectiveSeats: seats, nowIso: '2026-12-28T00:00:00Z' })
  assert.deepEqual(r2.map((a) => [a.student_id, a.slot_key, a.course_id]), [['s-b', 'slot_2', 'c2']])

  // Clean tie-break without duplicate slot in the same student: s-a beats s-b by student_id ASC.
  const tieState = emptyState(['s-a', 's-b'])
  const tieSeats = new Map([['c1', 1]])
  const tiePrefs = [
    { student_id: 's-b', preference_id: 'pb', submitted_at: '2026-12-01T10:00:00Z', student_semester: 1, slots: [{ slot: 2, is_fixed: false, choices: [{ course_id: 'c1', rank: 1 }] }] },
    { student_id: 's-a', preference_id: 'pa', submitted_at: '2026-12-01T10:00:00Z', student_semester: 1, slots: [{ slot: 2, is_fixed: false, choices: [{ course_id: 'c1', rank: 1 }] }] },
  ]
  const tieR1 = executeElectiveRound({ runId: 'r2', roundNumber: 1, studentPreferences: tiePrefs, courseMap, studentSlotState: tieState, remainingElectiveSeats: tieSeats, nowIso: '2026-12-28T00:00:00Z' })
  assert.deepEqual(tieR1.map((a) => [a.student_id, a.slot_key, a.course_id]), [['s-a', 'slot_2', 'c1']])
})
