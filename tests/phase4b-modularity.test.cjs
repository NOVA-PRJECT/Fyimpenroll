const { test } = require('node:test')
const assert = require('node:assert/strict')
const { ForbiddenException, UnauthorizedException } = require('@nestjs/common')
const { AuthGuard } = require('../backend/dist/core/auth/guards/auth.guard')
const { validateTimetable, violationsToText } = require('../backend/dist/modules/timetable/solver/validator')
const { PeriodAttendanceService } = require('../backend/dist/modules/period-attendance/period-attendance.service')

function makeExecutionContext(req) {
  return {
    switchToHttp: () => ({
      getRequest: () => req,
    }),
  }
}

test('AuthGuard characterization matrix preserves token, role, slow-path, term, origin, and onboarding gates', async () => {
  const prevPast = process.env.PAST_REGISTRATIONS_ENABLED
  process.env.PAST_REGISTRATIONS_ENABLED = 'false'
  try {
    // 1. Missing token
    const guardMissing = new AuthGuard({ admin: { auth: {} } })
    await assert.rejects(
      guardMissing.canActivate(makeExecutionContext({ headers: {}, cookies: {}, method: 'GET', path: '/api/student/courses' })),
      UnauthorizedException,
    )

    // 2. Signed-out cookie fence
    await assert.rejects(
      guardMissing.canActivate(makeExecutionContext({ headers: { authorization: 'Bearer tok' }, cookies: { session_ended: '1' }, method: 'GET', path: '/api/auth/session' })),
      UnauthorizedException,
    )

    // 3. Cached faculty ignores must_change_password for non-teacher roles and attaches verifiedCampusSettings with semester_parity
    const hodSupabase = {
      admin: {
        auth: {
          getUser: async () => ({
            data: {
              user: {
                id: 'hod-1',
                email: 'hod@test.invalid',
                app_metadata: { role: 'hod', must_change_password: true, accepted_policy_version: '2026-12-assessment-v1' },
              },
            },
            error: null,
          }),
          updateUserById: async () => ({ error: null }),
        },
        from: (table) => {
          if (table === 'faculty') {
            return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: 'hod-1', role: 'hod', department_id: 'd1', campus_id: 'c1', full_name: 'Dr. HOD' }, error: null }) }) }) }
          }
          if (table === 'campus_settings') {
            return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { campus_id: 'c1', term_version: 2, semester_parity: 'even' }, error: null }) }) }) }
          }
          if (table === 'consent_records') {
            return { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: 'cr1' }, error: null }) }) }) }) }
          }
          throw new Error(`Unexpected table ${table}`)
        },
      },
    }
    const hodReq = { headers: { authorization: 'Bearer hod-tok' }, cookies: {}, method: 'GET', path: '/api/director/settings' }
    assert.equal(await new AuthGuard(hodSupabase).canActivate(makeExecutionContext(hodReq)), true)
    assert.equal(hodReq.user.role, 'hod')
    assert.equal(hodReq.user.must_change_password, false)
    assert.equal(hodReq.user.term_version, 2)
    assert.equal(hodReq.user.verifiedCampusSettings.semester_parity, 'even')

    // 4. Student must_change_password gate blocks normal routes and allows /api/auth/session
    const studentSupabase = {
      admin: {
        auth: {
          getUser: async () => ({
            data: { user: { id: 's1', email: 's@test.invalid', app_metadata: { role: 'student' } } },
            error: null,
          }),
          updateUserById: async () => ({ error: null }),
        },
        from: (table) => {
          if (table === 'students') {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: 's1',
                      department_id: 'd1',
                      campus_id: 'c1',
                      must_change_password: true,
                      current_semester: 1,
                      full_name: 'Stu',
                      register_number: 'CAP123',
                      academic_year_joined: 2026,
                      profile_photo_path: null,
                      departments: { code: 'CS', name: 'Computer Science' },
                    },
                    error: null,
                  }),
                }),
              }),
            }
          }
          if (table === 'campus_settings') {
            return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { campus_id: 'c1', term_version: 1, semester_parity: 'odd' }, error: null }) }) }) }
          }
          if (table === 'consent_records') {
            return { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) }
          }
          throw new Error(`Unexpected table ${table}`)
        },
      },
    }
    const blockedReq = { headers: { authorization: 'Bearer stu-tok' }, cookies: {}, method: 'GET', path: '/api/registrations/my' }
    await assert.rejects(
      new AuthGuard(studentSupabase).canActivate(makeExecutionContext(blockedReq)),
      (err) => err instanceof ForbiddenException && err.getResponse().must_change_password === true,
    )
    const allowedReq = { headers: { authorization: 'Bearer stu-tok' }, cookies: {}, method: 'GET', path: '/api/auth/session' }
    assert.equal(await new AuthGuard(studentSupabase).canActivate(makeExecutionContext(allowedReq)), true)

    // 5. Slow-path conflicting account roles reject with 401
    const conflictSupabase = {
      admin: {
        auth: {
          getUser: async () => ({ data: { user: { id: 'x1', email: 'x@test.invalid', app_metadata: {} } }, error: null }),
        },
        from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: 'x1' }, error: null }) }) }) }),
      },
    }
    await assert.rejects(
      new AuthGuard(conflictSupabase).canActivate(makeExecutionContext({ headers: { authorization: 'Bearer t' }, cookies: {}, method: 'GET', path: '/api/auth/session' })),
      UnauthorizedException,
    )
  } finally {
    if (prevPast === undefined) delete process.env.PAST_REGISTRATIONS_ENABLED
    else process.env.PAST_REGISTRATIONS_ENABLED = prevPast
  }
})

test('validateTimetable decomposed rule checkers detect every violation class deterministically', () => {
  const courses = [
    { courseId: 'c-aec', courseCode: 'KU01AECENG101', title: 'Eng', category: 'AEC', departmentId: 'd1', departmentName: 'CS', theoryHours: 2, practicalHours: 0, studentIds: ['s1'], teacherId: 't1' },
    { courseId: 'c-lab', courseCode: 'CSLAB', title: 'Lab', category: 'DSC', departmentId: 'd1', departmentName: 'CS', theoryHours: 0, practicalHours: 2, studentIds: ['s1'], teacherId: 't2' },
    { courseId: 'c-par', courseCode: 'CSPAR', title: 'Par', category: 'DSC', departmentId: 'd1', departmentName: 'CS', theoryHours: 1, practicalHours: 0, studentIds: ['s2'], teacherId: 't3' },
    { courseId: 'c-mix', courseCode: 'CSMIX', title: 'Mix', category: 'MDC', departmentId: 'd1', departmentName: 'CS', theoryHours: 1, practicalHours: 0, studentIds: ['s3'], teacherId: 't4' },
    { courseId: 'c-miss', courseCode: 'CSMISS', title: 'Miss', category: 'DSC', departmentId: 'd1', departmentName: 'CS', theoryHours: 1, practicalHours: 0, studentIds: ['s4'], teacherId: 't5' },
  ]

  const response = {
    assignments: [
      { courseId: 'c-aec', slots: [{ day: 1, period: 1, sessionType: 'theory', isLabBlock: false }, { day: 2, period: 4, sessionType: 'theory', isLabBlock: false }] },
      { courseId: 'c-lab', slots: [{ day: 1, period: 3, sessionType: 'practical', isLabBlock: true }, { day: 1, period: 4, sessionType: 'practical', isLabBlock: true }] },
      { courseId: 'c-par', slots: [{ day: 1, period: 3, sessionType: 'theory', isLabBlock: false }] },
      { courseId: 'c-mix', slots: [{ day: 1, period: 3, sessionType: 'theory', isLabBlock: false }] },
    ],
  }

  const violations = validateTimetable(
    response,
    courses,
    {},
    [],
    [{ teacherId: 't1', day: 2, period: 4, sourceSemester: 3, sourceCourseId: 'other' }],
    { semester: 1 },
  )
  const types = new Set(violations.map((v) => v.type))
  assert.ok(types.has('unplaced_course'))
  assert.ok(types.has('invalid_window'))
  assert.ok(types.has('lunch_overlap'))
  assert.ok(types.has('teacher_conflict'))
  assert.ok(types.has('half_block_overlap'))
  assert.ok(types.has('mixed_category_conflict'))
  assert.deepEqual(violationsToText(violations), violations.map((v) => v.detail))

  // Valid S1 schedule produces zero violations
  const validCourses = [
    { courseId: 'ok1', courseCode: 'KU01AECENG101', title: 'Eng', category: 'AEC', departmentId: 'd1', departmentName: 'CS', theoryHours: 2, practicalHours: 0, studentIds: ['s1'], teacherId: 't1' },
    { courseId: 'ok2', courseCode: 'CSLAB', title: 'Lab', category: 'DSC', departmentId: 'd1', departmentName: 'CS', theoryHours: 0, practicalHours: 2, studentIds: ['s1'], teacherId: 't2' },
  ]
  const validResp = {
    assignments: [
      { courseId: 'ok1', slots: [{ day: 2, period: 4, sessionType: 'theory', isLabBlock: false }, { day: 2, period: 5, sessionType: 'theory', isLabBlock: false }] },
      { courseId: 'ok2', slots: [{ day: 1, period: 1, sessionType: 'practical', isLabBlock: true }, { day: 1, period: 2, sessionType: 'practical', isLabBlock: true }] },
    ],
  }
  assert.deepEqual(validateTimetable(validResp, validCourses, {}, [], [], { semester: 1 }), [])
})

test('PeriodAttendanceService Map-indexed lookups preserve substitution priority and adjacent practical pairs', async () => {
  const user = { userId: 't-1', role: 'teacher', campus_id: 'c-1', term_version: 1 }
  const today = new Date(Date.now() + 330 * 60000)
  const dateStr = today.toISOString().slice(0, 10)
  const dow = today.getUTCDay() === 0 ? 7 : today.getUTCDay()

  const rawEntries = [
    // Direct substitution to another teacher must be excluded even though t-1 is assigned to c-lab
    {
      id: 'sub-other',
      course_id: 'c-lab',
      campus_id: 'c-1',
      teacher_id: 't-other',
      academic_year: 2026,
      semester: 1,
      session_type: 'theory',
      is_lab_block: false,
      courses: { course_code: 'LAB1', title: 'Lab', category: 'DSC', credits: 2 },
      time_slots: { day_of_week: dow, period_number: 5, start_time: '14:00', end_time: '15:00' },
      departments: { campus_id: 'c-1' },
    },
    // Null teacher_id matches t-1's assignment (P1 + P2 practical pair)
    {
      id: 'p1',
      course_id: 'c-lab',
      campus_id: 'c-1',
      teacher_id: null,
      academic_year: 2026,
      semester: 1,
      session_type: 'practical',
      is_lab_block: true,
      courses: { course_code: 'LAB1', title: 'Lab', category: 'DSC', credits: 2 },
      time_slots: { day_of_week: dow, period_number: 1, start_time: '09:30', end_time: '10:30' },
      departments: { campus_id: 'c-1' },
    },
    {
      id: 'p2',
      course_id: 'c-lab',
      campus_id: 'c-1',
      teacher_id: null,
      academic_year: 2026,
      semester: 1,
      session_type: 'practical',
      is_lab_block: true,
      courses: { course_code: 'LAB1', title: 'Lab', category: 'DSC', credits: 2 },
      time_slots: { day_of_week: dow, period_number: 2, start_time: '10:30', end_time: '11:30' },
      departments: { campus_id: 'c-1' },
    },
    // Wrong semester must be excluded
    {
      id: 'wrong-sem',
      course_id: 'c-lab',
      campus_id: 'c-1',
      teacher_id: null,
      academic_year: 2026,
      semester: 3,
      session_type: 'theory',
      is_lab_block: false,
      courses: { course_code: 'LAB1', title: 'Lab', category: 'DSC', credits: 2 },
      time_slots: { day_of_week: dow, period_number: 6, start_time: '15:00', end_time: '16:00' },
      departments: { campus_id: 'c-1' },
    },
  ]

  const supabase = {
    admin: {
      from: (table) => {
        if (table === 'faculty') {
          return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { full_name: 'T1', departments: { name: 'CS' }, campuses: { name: 'Main' } }, error: null }) }) }) }
        }
        if (table === 'current_teacher_course_assignments') {
          const q = {
            select: () => q,
            eq: () => q,
            order: () => q,
            range: async (from) => ({
              data: from === 0 ? [{ id: 'a1', course_id: 'c-lab', campus_id: 'c-1', academic_year: 2026, semester: 1, courses: { id: 'c-lab' } }] : [],
              error: null,
            }),
          }
          return q
        }
        if (table === 'current_timetable_entries') {
          const q = {
            select: () => q,
            eq: () => q,
            or: () => q,
            order: () => q,
            range: async (from) => ({ data: from === 0 ? rawEntries : [], error: null }),
          }
          return q
        }
        throw new Error(`Unexpected table ${table}`)
      },
      rpc: async (name, args) => {
        assert.equal(name, 'display_period_status')
        return {
          data: Object.fromEntries(args.p_slots.map((s) => [s.id, { total_enrolled: 5, present: 0, absent: 0, is_marked: false, revision: 0, revision_token: '0' }])),
          error: null,
        }
      },
    },
  }

  const svc = new PeriodAttendanceService(supabase, { log: async () => {} })
  const res = await svc.getTeacherSchedule(user, dateStr)
  assert.deepEqual(res.periods.map((p) => p.timetable_slot_id), ['p1', 'p2'])
  assert.equal(res.periods[0].adjacent_practical_slot_id, 'p2')
  assert.equal(res.periods[1].adjacent_practical_slot_id, null)
})
