const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const {
  consolidateMinEnrollment,
  MIN_COURSE_ENROLLMENT,
} = require('../backend/dist/modules/allocation/min-enrollment')
const { allocationRunResponse } = require('../backend/dist/core/logging/allocation-run')
const { openFinalDatabase, fixture, uid } = require('./helpers/final-database.cjs')

const root = path.resolve(__dirname, '..')
const migrationSql = fs.readFileSync(
  path.join(root, 'supabase/migrations/20261227020000_course_min_enrollment.sql'),
  'utf8',
)

const readinessMigrationSql = fs.readFileSync(
  path.join(root, 'supabase/migrations/20261228000000_release_readiness_2026_12.sql'),
  'utf8',
)

function makeCourse(id, code, title, { seatLimit = 60, enforce = true, semester = 4 } = {}) {
  return {
    id,
    course_code: code,
    title,
    semester,
    seat_limit: seatLimit,
    enforce_min_enrollment: enforce,
  }
}

function makeStudentSetup(studentIds, makeSlots) {
  const studentPreferences = []
  const studentSlotState = new Map()
  for (let i = 0; i < studentIds.length; i++) {
    const sid = studentIds[i]
    const slots = makeSlots(sid, i)
    studentPreferences.push({
      student_id: sid,
      preference_id: `pref-${sid}`,
      submitted_at: new Date(Date.UTC(2026, 11, 1, 10, i, 0)).toISOString(),
      student_semester: 4,
      slots,
    })
    const map = new Map()
    for (let s = 1; s <= 8; s++) map.set(`slot_${s}`, { resolved: false, course_id: null })
    studentSlotState.set(sid, map)
  }
  return { studentPreferences, studentSlotState }
}

function assign(allocations, studentSlotState, remainingElectiveSeats, studentId, slotNum, courseId, allocatedBy = 'rank_1') {
  const slotKey = `slot_${slotNum}`
  studentSlotState.get(studentId).set(slotKey, { resolved: true, course_id: courseId })
  remainingElectiveSeats.set(courseId, (remainingElectiveSeats.get(courseId) ?? 0) - 1)
  allocations.push({
    student_id: studentId,
    preference_id: `pref-${studentId}`,
    slot_key: slotKey,
    course_id: courseId,
    allocated_by: allocatedBy,
    metadata: { allocated_by: allocatedBy, run_id: 'run-1', score: 0 },
  })
}

test('drops flagged course with 9 students and keeps flagged course with 10 students', () => {
  assert.equal(MIN_COURSE_ENROLLMENT, 10)
  const c9 = makeCourse('c9', 'SEC09', 'Nine Course', { enforce: true })
  const c10 = makeCourse('c10', 'SEC10', 'Ten Course', { enforce: true })
  const courseMap = new Map([[c9.id, c9], [c10.id, c10]])
  const ids = Array.from({ length: 19 }, (_, i) => `s${String(i).padStart(2, '0')}`)
  const { studentPreferences, studentSlotState } = makeStudentSetup(ids, (_sid, i) => [
    { slot: 5, is_fixed: false, choices: [{ course_id: i < 9 ? 'c9' : 'c10', rank: 1 }] },
  ])
  const remainingElectiveSeats = new Map([['c9', 60], ['c10', 60]])
  const allocations = []
  for (let i = 0; i < 19; i++) {
    assign(allocations, studentSlotState, remainingElectiveSeats, ids[i], 5, i < 9 ? 'c9' : 'c10')
  }

  const res = consolidateMinEnrollment({
    runId: 'run-1',
    courseMap,
    studentPreferences,
    studentSlotState,
    allocations,
    remainingElectiveSeats,
    existingCampusEnrollmentCounts: new Map(),
    existingStudentCourses: new Map(),
    nowIso: '2026-12-27T12:00:00Z',
  })

  assert.equal(res.droppedCourses.length, 1)
  assert.equal(res.droppedCourses[0].course_code, 'SEC09')
  assert.equal(res.droppedCourses[0].enrolled_before_drop, 9)
  assert.equal(res.droppedCourses[0].reassigned_count, 0)
  assert.equal(res.droppedCourses[0].unallocated_count, 9)
  assert.equal(res.allocations.length, 10)
  assert.ok(res.allocations.every((a) => a.course_id === 'c10'))
  assert.equal(res.droppedUnallocated.size, 9)
  const sampleUnalloc = res.droppedUnallocated.get('s00:slot_5')
  assert.equal(sampleUnalloc.metadata.reason, 'below_min_enrollment')
  assert.equal(sampleUnalloc.metadata.dropped_course_code, 'SEC09')
})

test('exempts course with enforce_min_enrollment = false even with 3 students', () => {
  const dsc = makeCourse('dsc', 'DSC01', 'Small DSC', { enforce: false })
  const courseMap = new Map([[dsc.id, dsc]])
  const ids = ['s1', 's2', 's3']
  const { studentPreferences, studentSlotState } = makeStudentSetup(ids, () => [
    { slot: 1, is_fixed: false, choices: [{ course_id: 'dsc', rank: 1 }] },
  ])
  const remainingElectiveSeats = new Map([['dsc', 60]])
  const allocations = []
  ids.forEach((id) => assign(allocations, studentSlotState, remainingElectiveSeats, id, 1, 'dsc'))

  const res = consolidateMinEnrollment({
    runId: 'run-1',
    courseMap,
    studentPreferences,
    studentSlotState,
    allocations,
    remainingElectiveSeats,
    existingCampusEnrollmentCounts: new Map(),
    existingStudentCourses: new Map(),
  })

  assert.equal(res.droppedCourses.length, 0)
  assert.equal(res.allocations.length, 3)
  assert.equal(res.droppedUnallocated.size, 0)
})

test('reassigns displaced students to rank 2/3 and saves borderline course (8 -> 10)', () => {
  const cA = makeCourse('a', 'VAC01', 'Tiny VAC', { enforce: true })
  const cB = makeCourse('b', 'VAC02', 'Borderline VAC', { enforce: true })
  const courseMap = new Map([[cA.id, cA], [cB.id, cB]])
  const ids = Array.from({ length: 10 }, (_, i) => `s${i}`)
  const { studentPreferences, studentSlotState } = makeStudentSetup(ids, (_sid, i) => [
    {
      slot: 6,
      is_fixed: false,
      choices: i < 2
        ? [{ course_id: 'a', rank: 1 }, { course_id: 'b', rank: 2 }]
        : [{ course_id: 'b', rank: 1 }],
    },
  ])
  const remainingElectiveSeats = new Map([['a', 60], ['b', 60]])
  const allocations = []
  for (let i = 0; i < 10; i++) {
    assign(allocations, studentSlotState, remainingElectiveSeats, ids[i], 6, i < 2 ? 'a' : 'b')
  }

  const res = consolidateMinEnrollment({
    runId: 'run-1',
    courseMap,
    studentPreferences,
    studentSlotState,
    allocations,
    remainingElectiveSeats,
    existingCampusEnrollmentCounts: new Map(),
    existingStudentCourses: new Map(),
  })

  assert.equal(res.droppedCourses.length, 1)
  assert.equal(res.droppedCourses[0].course_code, 'VAC01')
  assert.equal(res.droppedCourses[0].reassigned_count, 2)
  assert.equal(res.droppedCourses[0].unallocated_count, 0)
  assert.deepEqual(res.droppedCourses[0].replacements, [
    { course_id: 'b', course_code: 'VAC02', title: 'Borderline VAC', student_count: 2 },
  ])
  assert.equal(res.allocations.length, 10)
  const moved = res.allocations.find((a) => a.student_id === 's0')
  assert.equal(moved.course_id, 'b')
  assert.equal(moved.metadata.replaced_reason, 'below_min_enrollment')
  assert.equal(moved.metadata.replaced_course_code, 'VAC01')
  assert.equal(moved.metadata.replaced_courses.length, 1)
})

test('handles cascade drop (A -> B -> C) and preserves full replacement history', () => {
  const cA = makeCourse('a', 'MDC01', 'Alpha', { enforce: true })
  const cB = makeCourse('b', 'MDC02', 'Beta', { enforce: true })
  const cC = makeCourse('c', 'MDC03', 'Gamma', { enforce: true })
  const courseMap = new Map([[cA.id, cA], [cB.id, cB], [cC.id, cC]])
  const ids = Array.from({ length: 18 }, (_, i) => `s${String(i).padStart(2, '0')}`)
  const { studentPreferences, studentSlotState } = makeStudentSetup(ids, (_sid, i) => {
    if (i < 3) {
      return [{ slot: 5, is_fixed: false, choices: [{ course_id: 'a', rank: 1 }, { course_id: 'b', rank: 2 }, { course_id: 'c', rank: 3 }] }]
    }
    if (i < 8) {
      return [{ slot: 5, is_fixed: false, choices: [{ course_id: 'b', rank: 1 }, { course_id: 'c', rank: 2 }] }]
    }
    return [{ slot: 5, is_fixed: false, choices: [{ course_id: 'c', rank: 1 }] }]
  })
  const remainingElectiveSeats = new Map([['a', 60], ['b', 60], ['c', 60]])
  const allocations = []
  ids.forEach((id, i) => assign(allocations, studentSlotState, remainingElectiveSeats, id, 5, i < 3 ? 'a' : i < 8 ? 'b' : 'c'))

  const res = consolidateMinEnrollment({
    runId: 'run-1',
    courseMap,
    studentPreferences,
    studentSlotState,
    allocations,
    remainingElectiveSeats,
    existingCampusEnrollmentCounts: new Map(),
    existingStudentCourses: new Map(),
  })

  assert.deepEqual(res.droppedCourses.map((d) => d.course_code), ['MDC01', 'MDC02'])
  assert.equal(res.droppedCourses[0].enrolled_before_drop, 3)
  assert.equal(res.droppedCourses[1].enrolled_before_drop, 8)
  assert.equal(res.allocations.length, 18)
  assert.ok(res.allocations.every((a) => a.course_id === 'c'))
  const s0 = res.allocations.find((a) => a.student_id === 's00')
  assert.deepEqual(s0.metadata.replaced_courses.map((r) => r.course_code), ['MDC01', 'MDC02'])
})

test('respects seat_limit and duplicate-course guards, and skips immutable pre-existing courses', () => {
  const cA = makeCourse('a', 'SEC01', 'Small', { enforce: true })
  const cB = makeCourse('b', 'SEC02', 'Almost Full', { enforce: true, seatLimit: 11 })
  const cImmutable = makeCourse('imm', 'SEC99', 'Preexisting Only', { enforce: true })
  const courseMap = new Map([[cA.id, cA], [cB.id, cB], [cImmutable.id, cImmutable]])

  const ids = ['s0', 's1', 's2', ...Array.from({ length: 10 }, (_, i) => `b${i}`)]
  const { studentPreferences, studentSlotState } = makeStudentSetup(ids, (_sid, i) => {
    if (i < 3) {
      return [
        { slot: 5, is_fixed: false, choices: [{ course_id: 'a', rank: 1 }, { course_id: 'b', rank: 2 }] },
        ...(i === 0 ? [{ slot: 6, is_fixed: true, choices: [{ course_id: 'b', rank: 1 }] }] : []),
      ]
    }
    return [{ slot: 5, is_fixed: false, choices: [{ course_id: 'b', rank: 1 }] }]
  })

  const remainingElectiveSeats = new Map([['a', 60], ['b', 11], ['imm', 56]])
  const allocations = []
  assign(allocations, studentSlotState, remainingElectiveSeats, 's0', 6, 'b', 'fixed')
  assign(allocations, studentSlotState, remainingElectiveSeats, 's0', 5, 'a')
  assign(allocations, studentSlotState, remainingElectiveSeats, 's1', 5, 'a')
  assign(allocations, studentSlotState, remainingElectiveSeats, 's2', 5, 'a')
  for (let i = 0; i < 10; i++) assign(allocations, studentSlotState, remainingElectiveSeats, `b${i}`, 5, 'b')

  // Remaining seats on b = 0 (11 taken: s0 slot_6 + b0..b9). Give s1/s2 room by raising to 12 so only 1 fits!
  remainingElectiveSeats.set('b', 1)

  const res = consolidateMinEnrollment({
    runId: 'run-1',
    courseMap,
    studentPreferences,
    studentSlotState,
    allocations,
    remainingElectiveSeats,
    existingCampusEnrollmentCounts: new Map([['imm', 4]]),
    existingStudentCourses: new Map(),
  })

  // s0 must NOT get b in slot_5 (duplicate with slot_6); s1 gets the 1 open seat; s2 is unallocated; imm is skipped.
  assert.deepEqual(res.droppedCourses.map((d) => d.course_code), ['SEC01'])
  assert.equal(res.droppedCourses[0].reassigned_count, 1)
  assert.equal(res.droppedCourses[0].unallocated_count, 2)
  assert.equal(res.allocations.find((a) => a.student_id === 's1' && a.slot_key === 'slot_5').course_id, 'b')
  assert.ok(res.droppedUnallocated.has('s0:slot_5'))
  assert.ok(res.droppedUnallocated.has('s2:slot_5'))
})

test('counts minimum enrollment per campus and marks flagged FIXED slot < 10 as unallocated', () => {
  const cCampus = makeCourse('cam', 'AEC01', 'Campus Split', { enforce: true })
  const cFixed = makeCourse('fix', 'AEC02', 'Small Fixed', { enforce: true })
  const courseMap = new Map([[cCampus.id, cCampus], [cFixed.id, cFixed]])

  const ids = Array.from({ length: 7 }, (_, i) => `s${i}`)
  const { studentPreferences, studentSlotState } = makeStudentSetup(ids, (_sid, i) => [
    { slot: 1, is_fixed: true, choices: [{ course_id: 'fix', rank: 1 }] },
    { slot: 5, is_fixed: false, choices: [{ course_id: 'cam', rank: 1 }] },
  ])
  const remainingElectiveSeats = new Map([['cam', 50], ['fix', 60]])
  const allocations = []
  ids.forEach((id) => {
    assign(allocations, studentSlotState, remainingElectiveSeats, id, 1, 'fix', 'fixed')
    assign(allocations, studentSlotState, remainingElectiveSeats, id, 5, 'cam')
  })

  // 4 pre-existing in THIS campus + 7 new = 11 (>= 10), even if cFixed has only 7 (< 10)
  const res = consolidateMinEnrollment({
    runId: 'run-1',
    courseMap,
    studentPreferences,
    studentSlotState,
    allocations,
    remainingElectiveSeats,
    existingCampusEnrollmentCounts: new Map([['cam', 4]]),
    existingStudentCourses: new Map(),
  })

  assert.deepEqual(res.droppedCourses.map((d) => d.course_code), ['AEC02'])
  assert.equal(res.droppedFixedSlotKeys.size, 7)
  assert.equal(res.allocations.length, 7)
  assert.ok(res.allocations.every((a) => a.course_id === 'cam'))
})

test('migration backfill, idempotency, update_hod_course_guarded, and apply_course_allocation work in PGlite', async () => {
  const db = await openFinalDatabase({
    omitFeatures: [
      '20261227020000_course_min_enrollment.sql',
      '20261228000000_release_readiness_2026_12.sql',
    ],
  })
  try {
    const f = await fixture(db, 1, { count: 2, pending: true })
    const cDsc = uid(5001)
    const cDse = uid(5002)
    const cSec = uid(5003)
    const cMdc = uid(5004)
    const cAec = uid(5005)
    await db.query(
      `INSERT INTO public.courses(id,course_code,title,department_id,semester,credits,category,theory_hours_per_week,practical_hours_per_week) VALUES
       ($1,'KU01DSC5001','Core',$6,1,4,'DSC',4,0),
       ($2,'KU01DSE5002','Elective',$6,1,4,'DSE',4,0),
       ($3,'KU01SEC5003','Skill',$6,1,3,'SEC',3,0),
       ($4,'KU01MDC5004','Multi',$6,1,3,'MDC',3,0),
       ($5,'KU01AEC5005','Ability',$6,1,3,'AEC',3,0)`,
      [cDsc, cDse, cSec, cMdc, cAec, f.dept],
    )

    // Apply migration (first run backfills DSC/DSE -> false, others -> true)
    await db.exec(migrationSql)

    const initialFlags = (await db.query(
      'SELECT id, category, enforce_min_enrollment FROM public.courses WHERE department_id=$1 ORDER BY course_code',
      [f.dept],
    )).rows
    const byId = new Map(initialFlags.map((r) => [r.id, r.enforce_min_enrollment]))
    assert.equal(byId.get(cDsc), false)
    assert.equal(byId.get(cDse), false)
    assert.equal(byId.get(cSec), true)
    assert.equal(byId.get(cMdc), true)
    assert.equal(byId.get(cAec), true)

    // Toggle DSC -> true and SEC -> false via update_hod_course_guarded
    const toggleOn = (await db.query(
      "SELECT public.update_hod_course_guarded($1,$2,'{\"enforce_min_enrollment\":true}'::jsonb) AS res",
      [cDsc, f.dept],
    )).rows[0].res
    assert.equal(toggleOn.enforce_min_enrollment, true)
    const toggleOff = (await db.query(
      "SELECT public.update_hod_course_guarded($1,$2,'{\"enforce_min_enrollment\":false}'::jsonb) AS res",
      [cSec, f.dept],
    )).rows[0].res
    assert.equal(toggleOff.enforce_min_enrollment, false)

    // Re-running migration must be idempotent and preserve manual HOD toggles
    await db.exec(migrationSql)
    const afterRerun = new Map(
      (await db.query('SELECT id, enforce_min_enrollment FROM public.courses WHERE department_id=$1', [f.dept])).rows
        .map((r) => [r.id, r.enforce_min_enrollment]),
    )
    assert.equal(afterRerun.get(cDsc), true)
    assert.equal(afterRerun.get(cSec), false)

    // Verify apply_course_allocation persists Option 1 (system_logs.metadata + student_registrations.allocation_metadata)
    const token = crypto.randomUUID()
    const runId = (await db.query(
      'SELECT public.claim_allocation_run($1,2026,1::smallint,$2,600,$3) AS id',
      [f.campus, f.director, token],
    )).rows[0].id
    await db.query(
      'INSERT INTO public.student_registrations(student_id,campus_id,academic_year,semester,pathway_id,total_credits) VALUES ($1,$2,2026,1,\'path\',0),($3,$2,2026,1,\'path\',0)',
      [f.students[0], f.campus, f.students[1]],
    )
    await db.query(
      'INSERT INTO public.registration_preferences(student_id,campus_id,academic_year,semester,pathway_id,preferences) VALUES ($1,$2,2026,1,\'path\',$4::jsonb),($3,$2,2026,1,\'path\',$5::jsonb)',
      [
        f.students[0],
        f.campus,
        f.students[1],
        JSON.stringify([{ slot: 5, is_fixed: false, choices: [{ course_id: cAec, rank: 1 }, { course_id: cMdc, rank: 2 }] }]),
        JSON.stringify([{ slot: 5, is_fixed: false, choices: [{ course_id: cAec, rank: 1 }] }]),
      ],
    )

    const droppedSummary = [{
      course_id: cAec,
      course_code: 'KU01AEC5005',
      title: 'Ability',
      enrolled_before_drop: 2,
      reassigned_count: 1,
      unallocated_count: 1,
      replacements: [{ course_id: cMdc, course_code: 'KU01MDC5004', title: 'Multi', student_count: 1 }],
    }]

    await db.query(
      'SELECT public.apply_course_allocation($1,$2,2026,1::smallint,$3::jsonb,$4::jsonb,$5::jsonb,$6)',
      [
        runId,
        f.campus,
        JSON.stringify([{
          student_id: f.students[0],
          slot_key: 'slot_5',
          course_id: cMdc,
          allocated_by: 'rank_2',
          metadata: {
            allocated_by: 'rank_2',
            replaced_reason: 'below_min_enrollment',
            replaced_course_id: cAec,
            replaced_course_code: 'KU01AEC5005',
          },
        }]),
        JSON.stringify([{
          student_id: f.students[1],
          slot_key: 'slot_5',
          metadata: {
            allocated_by: 'unallocated',
            reason: 'below_min_enrollment',
            dropped_course_id: cAec,
            dropped_course_code: 'KU01AEC5005',
          },
        }]),
        JSON.stringify({
          total_students: 2,
          fully_allocated: 1,
          partially_allocated: 0,
          unallocated: 1,
          summary: {
            min_enrollment_threshold: 10,
            dropped_courses_count: 1,
            dropped_courses: droppedSummary,
          },
        }),
        token,
      ],
    )

    const reg0 = (await db.query('SELECT slot_5_course_id, allocation_metadata FROM public.student_registrations WHERE student_id=$1', [f.students[0]])).rows[0]
    assert.equal(reg0.slot_5_course_id, cMdc)
    assert.equal(reg0.allocation_metadata.slot_5.replaced_reason, 'below_min_enrollment')
    assert.equal(reg0.allocation_metadata.slot_5.replaced_course_code, 'KU01AEC5005')

    const reg1 = (await db.query('SELECT slot_5_course_id, allocation_metadata FROM public.student_registrations WHERE student_id=$1', [f.students[1]])).rows[0]
    assert.equal(reg1.slot_5_course_id, null)
    assert.equal(reg1.allocation_metadata.registration_state, 'allocation_completed')
    assert.equal(reg1.allocation_metadata.slot_5.reason, 'below_min_enrollment')
    assert.equal(reg1.allocation_metadata.slot_5.dropped_course_code, 'KU01AEC5005')

    const logRow = (await db.query('SELECT * FROM public.current_system_logs WHERE id=$1', [runId])).rows[0]
    const apiRun = allocationRunResponse(logRow)
    assert.equal(apiRun.summary.dropped_courses_count, 1)
    assert.equal(apiRun.summary.dropped_courses[0].course_code, 'KU01AEC5005')

    // Least-privilege grants verified
    const privs = (await db.query(
      `SELECT
        has_function_privilege('anon', 'public.update_hod_course_guarded(uuid,uuid,jsonb)', 'EXECUTE') AS anon_upd,
        has_function_privilege('authenticated', 'public.update_hod_course_guarded(uuid,uuid,jsonb)', 'EXECUTE') AS auth_upd,
        has_function_privilege('service_role', 'public.update_hod_course_guarded(uuid,uuid,jsonb)', 'EXECUTE') AS svc_upd,
        has_function_privilege('anon', 'public.apply_course_allocation(uuid,uuid,integer,smallint,jsonb,jsonb,jsonb,uuid)', 'EXECUTE') AS anon_app,
        has_function_privilege('authenticated', 'public.apply_course_allocation(uuid,uuid,integer,smallint,jsonb,jsonb,jsonb,uuid)', 'EXECUTE') AS auth_app,
        has_function_privilege('service_role', 'public.apply_course_allocation(uuid,uuid,integer,smallint,jsonb,jsonb,jsonb,uuid)', 'EXECUTE') AS svc_app`,
    )).rows[0]
    assert.equal(privs.anon_upd, false)
    assert.equal(privs.auth_upd, false)
    assert.equal(privs.svc_upd, true)
    assert.equal(privs.anon_app, false)
    assert.equal(privs.auth_app, false)
    assert.equal(privs.svc_app, true)

    await db.exec(readinessMigrationSql)
    const ready = (await db.query('SELECT public.production_readiness() AS r')).rows[0].r
    assert.equal(ready.ready, true)
    assert.equal(ready.schema.release, '2026-12-release')
    assert.equal(ready.schema.minEnrollmentVersion, 1)
  } finally {
    await db.close()
  }
})
