const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { openFinalDatabase, uid } = require('./helpers/final-database.cjs')
const {
  isPastRegistrationsEnabled,
  resolvePastRegistrationState,
} = require('../backend/dist/modules/past-registrations/past-registration-state')
const { PastRegistrationsService } = require('../backend/dist/modules/past-registrations/past-registrations.service')
const { AuthGuard } = require('../backend/dist/core/auth/guards/auth.guard')

const studentId = '11111111-1111-4111-8111-111111111111'
const deptId = '22222222-2222-4222-8222-222222222222'
const campusId = '33333333-3333-4333-8333-333333333333'
const course1 = '44444444-4444-4444-8444-444444444441'
const course2 = '44444444-4444-4444-8444-444444444442'

function makeMockDb({
  regs = [],
  blueprints = [],
  courses = [],
  student = {
    id: studentId,
    full_name: 'Anita Thomas',
    register_number: 'IT25ICSR024',
    current_semester: 4,
    academic_year_joined: 2025,
    department_id: deptId,
    campus_id: campusId,
    departments: { name: 'Information Technology', code: 'IT' },
    campuses: { name: 'Mangattuparamba' },
  },
  rpcHandler = null,
} = {}) {
  const rpcCalls = []
  const admin = {
    auth: {
      admin: {
        updateUserById: async () => { throw new Error('app_metadata must not be written for past registrations') },
      },
    },
    rpc: async (name, args) => {
      rpcCalls.push({ name, args })
      if (rpcHandler) return rpcHandler(name, args)
      return { data: { id: 'reg-1', semester: args.p_semester, academic_year: 2025, term_version: -1, total_credits: 7 }, error: null }
    },
    from(table) {
      let rows = table === 'students' ? (student ? [student] : [])
        : table === 'student_registrations' ? regs
        : table === 'semester_blueprints' ? blueprints
        : table === 'courses' ? courses
        : table === 'departments' ? [{ id: deptId, name: 'Information Technology', code: 'IT' }]
        : []
      const q = {
        select() { return q },
        eq(k, v) { rows = rows.filter(r => r[k] === v); return q },
        in(k, list) { rows = rows.filter(r => list.includes(r[k])); return q },
        order() { return q },
        async maybeSingle() { return { data: rows[0] ?? null, error: null } },
        then(resolve) { return Promise.resolve({ data: rows, error: null }).then(resolve) },
      }
      return q
    },
  }
  return { admin, rpcCalls }
}

const sampleBlueprint = (semester, pathways = [{
  id: 'single_major',
  name: 'Single Major',
  slots: [
    { rule: 'FIXED', target: 'KU01DSC101', name: 'Major 1' },
    { rule: 'GLOBAL_BASKET', target: 'AEC', name: 'English', required: false },
  ],
}]) => ({ department_id: deptId, semester, pathways })

const sampleCourses = [
  { id: course1, course_code: 'KU01DSC101', title: 'Programming', credits: 4, category: 'DSC', semester: 1, department_id: deptId },
  { id: course2, course_code: 'KU01AEC102', title: 'Communication', credits: 3, category: 'AEC', semester: 1, department_id: deptId },
]

test('isPastRegistrationsEnabled defaults to true and respects explicit false kill-switch', () => {
  assert.equal(isPastRegistrationsEnabled({}), true)
  assert.equal(isPastRegistrationsEnabled({ PAST_REGISTRATIONS_ENABLED: '' }), true)
  assert.equal(isPastRegistrationsEnabled({ PAST_REGISTRATIONS_ENABLED: 'true' }), true)
  assert.equal(isPastRegistrationsEnabled({ PAST_REGISTRATIONS_ENABLED: 'false' }), false)
})

test('resolvePastRegistrationState finds only missing blueprint-backed semesters from student_registrations', async () => {
  const db = makeMockDb({
    regs: [{ student_id: studentId, semester: 2 }],
    blueprints: [sampleBlueprint(1), sampleBlueprint(2)], // Sem 3 has no blueprint -> must NOT lock out
  })

  const off = await resolvePastRegistrationState(db.admin, {
    role: 'student', userId: studentId, departmentId: deptId, currentSemester: 4, enabled: false,
  })
  assert.equal(off.required, false)

  const missing = await resolvePastRegistrationState(db.admin, {
    role: 'student', userId: studentId, departmentId: deptId, currentSemester: 4, enabled: true,
  })
  assert.equal(missing.required, true)
  assert.deepEqual(missing.missing_semesters, [1])
  assert.deepEqual(missing.completed_semesters, [2])

  const sem1 = await resolvePastRegistrationState(db.admin, {
    role: 'student', userId: studentId, departmentId: deptId, currentSemester: 1, enabled: true,
  })
  assert.equal(sem1.required, false)

  const graduated = await resolvePastRegistrationState(db.admin, {
    role: 'student', userId: studentId, departmentId: deptId, currentSemester: 11, enabled: true,
  })
  assert.equal(graduated.required, false)
})

test('PastRegistrationsService validates blueprint courses, submits directly via RPC, and enforces one-time 409 lock', async () => {
  const prev = process.env.PAST_REGISTRATIONS_ENABLED
  delete process.env.PAST_REGISTRATIONS_ENABLED // confirm default = true works
  try {
    const regs = [{ student_id: studentId, semester: 2 }]
    const db = makeMockDb({
      regs,
      blueprints: [sampleBlueprint(1)],
      courses: sampleCourses,
      rpcHandler: async (name, args) => {
        assert.equal(name, 'submit_past_student_registration')
        regs.push({ student_id: args.p_student_id, semester: args.p_semester, term_version: -1 })
        return {
          data: { id: 'reg-1', semester: args.p_semester, academic_year: 2025, term_version: -1, total_credits: 7 },
          error: null,
        }
      },
    })
    const service = new PastRegistrationsService({ admin: db.admin })
    const user = { userId: studentId, role: 'student', department_id: deptId, campus_id: campusId }

    const bp = await service.getBlueprint(1, user)
    assert.equal(bp.pathways[0].slots[0].courses[0].course_code, 'KU01DSC101')

    await assert.rejects(
      service.submit({ semester: 1, pathway_id: 'single_major', slots: { slot_1: course1 }, confirmed: false }, user),
      err => err.getStatus() === 400,
    )
    await assert.rejects(
      service.submit({ semester: 1, pathway_id: 'single_major', slots: { slot_1: course2 }, confirmed: true }, user),
      err => err.getStatus() === 400,
    )

    const res = await service.submit({
      semester: 1,
      pathway_id: 'single_major',
      slots: { slot_1: course1, slot_2: course2 },
      note: 'Old lab title changed',
      confirmed: true,
    }, user)
    assert.equal(res.success, true)
    assert.equal(res.term_version, -1)
    assert.equal(res.academic_year, 2025)
    assert.equal(res.total_credits, 7)
    assert.deepEqual(res.remaining_semesters, [])
    assert.deepEqual(res.completed_semesters, [1, 2])
    assert.equal(db.rpcCalls.length, 1)
    assert.deepEqual(db.rpcCalls[0].args, {
      p_student_id: studentId,
      p_semester: 1,
      p_pathway_id: 'single_major',
      p_slot_courses: { slot_1: course1, slot_2: course2 },
      p_note: 'Old lab title changed',
    })

    await assert.rejects(
      service.submit({ semester: 1, pathway_id: 'single_major', slots: { slot_1: course1 }, confirmed: true }, user),
      err => err.getStatus() === 409,
    )
  } finally {
    if (prev !== undefined) process.env.PAST_REGISTRATIONS_ENABLED = prev
  }
})

test('PastRegistrationsService resolves optional LEGACY_MINOR slots 7 and 8 and validates outside-dept eligibility', async () => {
  const prev = process.env.PAST_REGISTRATIONS_ENABLED
  delete process.env.PAST_REGISTRATIONS_ENABLED
  try {
    const otherDeptId = '55555555-5555-4555-8555-555555555555'
    const minor7 = '44444444-4444-4444-8444-444444444447'
    const minor8 = '44444444-4444-4444-8444-444444444448'
    const courses = [
      ...sampleCourses,
      { id: minor7, course_code: 'KU01DSC901', title: 'External Minor 1', credits: 4, category: 'DSC', semester: 1, department_id: otherDeptId },
      { id: minor8, course_code: 'KU01MDC902', title: 'External Minor 2', credits: 3, category: 'MDC', semester: 1, department_id: otherDeptId },
    ]
    const db = makeMockDb({
      regs: [],
      blueprints: [sampleBlueprint(1)], // blueprint omits slots 7 and 8
      courses,
    })
    const origFrom = db.admin.from.bind(db.admin)
    db.admin.from = table => {
      if (table === 'departments') {
        const rows = [
          { id: deptId, name: 'Information Technology', code: 'IT' },
          { id: otherDeptId, name: 'Mathematics', code: 'MAT' },
        ]
        const q = { select: () => q, eq: () => q, in: () => q, order: () => q, then: resolve => Promise.resolve({ data: rows, error: null }).then(resolve) }
        return q
      }
      return origFrom(table)
    }
    const service = new PastRegistrationsService({ admin: db.admin })
    const user = { userId: studentId, role: 'student', department_id: deptId, campus_id: campusId }

    const bp = await service.getBlueprint(1, user)
    const slot7 = bp.pathways[0].slots.find(s => s.slot === 7)
    const slot8 = bp.pathways[0].slots.find(s => s.slot === 8)
    assert.ok(slot7 && slot7.rule === 'LEGACY_MINOR' && slot7.required === false)
    assert.ok(slot8 && slot8.rule === 'LEGACY_MINOR' && slot8.required === false)
    assert.deepEqual(slot7.courses.map(c => c.id), [minor7, minor8])

    // Same-department course is rejected in legacy minor slot 7
    await assert.rejects(
      service.submit({ semester: 1, pathway_id: 'single_major', slots: { slot_1: course1, slot_7: course2 }, confirmed: true }, user),
      err => err.getStatus() === 400,
    )

    // External minor courses in slot_7 and slot_8 are accepted and forwarded to RPC
    const res = await service.submit({
      semester: 1,
      pathway_id: 'single_major',
      slots: { slot_1: course1, slot_7: minor7, slot_8: minor8 },
      confirmed: true,
    }, user)
    assert.equal(res.success, true)
    assert.deepEqual(db.rpcCalls[0].args.p_slot_courses, {
      slot_1: course1,
      slot_7: minor7,
      slot_8: minor8,
    })
  } finally {
    if (prev !== undefined) process.env.PAST_REGISTRATIONS_ENABLED = prev
  }
})

test('PastRegistrationsService maps RPC duplicate code P4091 to HTTP 409 Conflict', async () => {
  const prev = process.env.PAST_REGISTRATIONS_ENABLED
  delete process.env.PAST_REGISTRATIONS_ENABLED
  try {
    const db = makeMockDb({
      regs: [],
      blueprints: [sampleBlueprint(1)],
      courses: sampleCourses,
      rpcHandler: async () => ({ data: null, error: { code: 'P4091', message: 'Semester 1 has already been recorded for this student' } }),
    })
    const service = new PastRegistrationsService({ admin: db.admin })
    const user = { userId: studentId, role: 'student', department_id: deptId, campus_id: campusId }
    await assert.rejects(
      service.submit({ semester: 1, pathway_id: 'single_major', slots: { slot_1: course1 }, confirmed: true }, user),
      err => err.getStatus() === 409,
    )
  } finally {
    if (prev !== undefined) process.env.PAST_REGISTRATIONS_ENABLED = prev
  }
})

test('AuthGuard enforces Gate #5 by default and respects PAST_REGISTRATIONS_ENABLED=false', async () => {
  const prev = process.env.PAST_REGISTRATIONS_ENABLED
  delete process.env.PAST_REGISTRATIONS_ENABLED
  try {
    const db = makeMockDb({
      student: {
        id: studentId,
        full_name: 'Anita Thomas',
        register_number: 'IT25ICSR024',
        current_semester: 2,
        academic_year_joined: 2025,
        must_change_password: false,
        department_id: deptId,
        campus_id: campusId,
        profile_photo_path: null,
        departments: { code: 'CS', name: 'Computer Science' },
      },
      regs: [],
      blueprints: [sampleBlueprint(1)],
    })
    const { CURRENT_POLICY_VERSION } = require('../backend/dist/modules/consent/consent.constants')
    db.admin.auth.getUser = async () => ({
      data: { user: { id: studentId, email: 's@example.test', app_metadata: { role: 'student', accepted_policy_version: CURRENT_POLICY_VERSION } } },
      error: null,
    })
    const origFrom = db.admin.from.bind(db.admin)
    db.admin.from = table => {
      if (table === 'campus_settings') {
        const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: { campus_id: campusId, term_version: 0, academic_year: 2026 }, error: null }) }
        return q
      }
      if (table === 'consent_records') {
        const q = { select: () => q, eq: () => q, order: () => q, limit: () => q, maybeSingle: async () => ({ data: { policy_version: CURRENT_POLICY_VERSION, accepted_at: '2026-12-01' }, error: null }) }
        return q
      }
      return origFrom(table)
    }
    const guard = new AuthGuard({ admin: db.admin })
    const makeCtx = (url) => ({
      switchToHttp: () => ({
        getRequest: () => ({ method: 'GET', url, originalUrl: url, headers: { authorization: 'Bearer tok' }, cookies: {} }),
      }),
    })

    await assert.rejects(
      guard.canActivate(makeCtx('/api/student/dashboard-summary')),
      err => {
        assert.equal(err.getStatus(), 403)
        const body = err.getResponse()
        assert.equal(body.past_registration_required, true)
        assert.deepEqual(body.missing_semesters, [1])
        return true
      },
    )

    assert.equal(await guard.canActivate(makeCtx('/api/past-registrations/status')), true)
    assert.equal(await guard.canActivate(makeCtx('/api/past-registrations/blueprint?semester=1')), true)
    assert.equal(await guard.canActivate(makeCtx('/api/auth/session')), true)

    process.env.PAST_REGISTRATIONS_ENABLED = 'false'
    assert.equal(await guard.canActivate(makeCtx('/api/student/dashboard-summary')), true)
  } finally {
    if (prev === undefined) delete process.env.PAST_REGISTRATIONS_ENABLED
    else process.env.PAST_REGISTRATIONS_ENABLED = prev
  }
})

test('past_registration_backfill migration isolates term_version=-1, preserves guards, and locks submissions on PostgreSQL', async t => {
  const db = await openFinalDatabase()
  t.after(() => db.close())

  // Migration must be idempotent
  const migSql = fs.readFileSync(path.resolve(__dirname, '../supabase/migrations/20261223000000_past_registration_backfill.sql'), 'utf8')
  await db.exec(migSql)

  const campus = uid(701), dept = uid(702), student = uid(703), c1 = uid(704), c2 = uid(705), c3 = uid(706)
  // Live campus deliberately stays at term_version = 0 to prove -1 never collides with 0
  await db.exec(`BEGIN;
    INSERT INTO public.campuses(id,name,code) VALUES('${campus}','Backfill','BF1');
    UPDATE public.campus_settings SET academic_year=2026,term_version=0,min_credits=0,max_credits=40 WHERE campus_id='${campus}';
    INSERT INTO public.departments(id,name,code,campus_id) VALUES('${dept}','IT','IT','${campus}');
    INSERT INTO auth.users(id) VALUES('${student}');
    INSERT INTO public.students(id,full_name,register_number,current_semester,academic_year_joined,department_id,campus_id)
      VALUES('${student}','Late Student','IT25BF001',4,2025,'${dept}','${campus}');
    INSERT INTO public.courses(id,course_code,title,department_id,semester,credits,category,theory_hours_per_week,practical_hours_per_week)
      VALUES
        ('${c1}','KU01DSC101','Intro IT','${dept}',1,4,'DSC',3,0),
        ('${c2}','KU01AEC102','English 1','${dept}',1,3,'AEC',2,0),
        ('${c3}','KU03DSC201','DS','${dept}',3,4,'DSC',3,0);
    COMMIT;`)

  // 1. Direct INSERT without RPC (even with term_version=-1) is still blocked by guard_term_record()
  await assert.rejects(
    db.query(`INSERT INTO public.student_registrations(id,student_id,campus_id,semester,academic_year,term_version,total_credits,submitted_at)
      VALUES(gen_random_uuid(),'${student}','${campus}',1,2025,-1,0,now())`),
    /Academic year changed/,
  )

  // 2. anon and authenticated cannot execute the backfill RPC
  const perms = (await db.query(`SELECT
    has_function_privilege('anon', 'public.submit_past_student_registration(uuid,integer,text,jsonb,text)', 'EXECUTE') AS anon_ok,
    has_function_privilege('authenticated', 'public.submit_past_student_registration(uuid,integer,text,jsonb,text)', 'EXECUTE') AS auth_ok,
    has_function_privilege('service_role', 'public.submit_past_student_registration(uuid,integer,text,jsonb,text)', 'EXECUTE') AS svc_ok`)).rows[0]
  assert.equal(perms.anon_ok, false)
  assert.equal(perms.auth_ok, false)
  assert.equal(perms.svc_ok, true)

  // 3. Submit Sem 1 via RPC -> academic_year=2025, term_version=-1, total_credits=7, selections snapshot, note preserved
  const sem1 = (await db.query(`SELECT public.submit_past_student_registration($1, 1, 'single_major', $2::jsonb, 'OLD101 note') AS res`, [
    student,
    JSON.stringify({ slot_1: c1, slot_2: c2 }),
  ])).rows[0].res
  assert.equal(sem1.academic_year, 2025)
  assert.equal(sem1.term_version, -1)
  assert.equal(sem1.total_credits, 7)
  assert.equal(sem1.course_count, 2)

  // 4. Submit Sem 3 via RPC -> academic_year=2026 (2025 + floor((3-1)/2))
  const sem3 = (await db.query(`SELECT public.submit_past_student_registration($1, 3, 'single_major', $2::jsonb, '') AS res`, [
    student,
    JSON.stringify({ slot_1: c3 }),
  ])).rows[0].res
  assert.equal(sem3.academic_year, 2026)
  assert.equal(sem3.term_version, -1)

  // 5. Historical rows are INVISIBLE in current_student_registrations (even though live term_version = 0 and Sem 3 year = 2026)
  const liveCount = Number((await db.query(`SELECT count(*) AS c FROM public.current_student_registrations WHERE student_id = $1`, [student])).rows[0].c)
  assert.equal(liveCount, 0)

  // 6. Full student_registrations ledger query sees both rows with snapshots and note metadata
  const rows = (await db.query(`SELECT semester, academic_year, term_version, total_credits, selections, allocation_metadata
    FROM public.student_registrations WHERE student_id = $1 ORDER BY semester`, [student])).rows
  assert.equal(rows.length, 2)
  assert.equal(rows[0].selections.length, 2)
  assert.equal(rows[0].selections[0].course_id, c1)
  assert.equal(rows[0].selections[0].credits, 4)
  assert.equal(rows[0].selections[0].category, 'DSC')
  assert.ok(rows[0].selections[0].snapshotted_at)
  assert.equal(rows[0].allocation_metadata.source, 'student_past_registration_backfill')
  assert.equal(rows[0].allocation_metadata.note, 'OLD101 note')

  // 7. Duplicate submission blocked (one-time lock)
  await assert.rejects(
    db.query(`SELECT public.submit_past_student_registration($1, 1, 'single_major', $2::jsonb, '')`, [
      student,
      JSON.stringify({ slot_1: c1 }),
    ]),
    /already been recorded/,
  )

  // 8. UPDATE on historical row blocked (immutable)
  await assert.rejects(
    db.query(`UPDATE public.student_registrations SET total_credits = 99 WHERE student_id = $1 AND semester = 1`, [student]),
    /Academic year changed|Concluded-term records cannot be changed/,
  )

  // 9. Submitting current semester (4) is rejected
  await assert.rejects(
    db.query(`SELECT public.submit_past_student_registration($1, 4, 'single_major', $2::jsonb, 'nope')`, [student, '{}']),
    /Only previous semesters/,
  )
})

test('AuthGuard caches cleared past registrations per (department_id, current_semester) and invalidates on promotion', async () => {
  const { CURRENT_POLICY_VERSION } = require('../backend/dist/modules/consent/consent.constants')
  const studentId = uid(801), deptId = uid(802), campusId = uid(803), nextDeptId = uid(804)
  let pastRegQueries = 0
  let updatedMeta = null
  let currentStudent = {
    id: studentId,
    full_name: 'Cached Student',
    register_number: 'IT25ICSR024',
    current_semester: 2,
    academic_year_joined: 2025,
    must_change_password: false,
    department_id: deptId,
    campus_id: campusId,
    profile_photo_path: null,
    departments: { code: 'CS', name: 'Computer Science' },
  }
  let currentMeta = {
    role: 'student',
    department_id: deptId,
    accepted_policy_version: CURRENT_POLICY_VERSION,
    past_reg_done_sem: 2,
    past_reg_done_dept: deptId,
  }
  const db = makeMockDb({
    student: currentStudent,
    regs: [],
    blueprints: [
      { ...sampleBlueprint(1), department_id: deptId },
      { ...sampleBlueprint(1), department_id: nextDeptId },
    ],
  })
  db.admin.auth.getUser = async () => ({
    data: { user: { id: studentId, email: 's@example.test', app_metadata: { ...currentMeta } } },
    error: null,
  })
  db.admin.auth.admin = {
    updateUserById: async (_id, payload) => { updatedMeta = payload.app_metadata; return { error: null } },
  }
  const origFrom = db.admin.from.bind(db.admin)
  db.admin.from = table => {
    if (table === 'student_registrations' || table === 'semester_blueprints') pastRegQueries++
    if (table === 'students') {
      const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: currentStudent, error: null }) }
      return q
    }
    if (table === 'campus_settings') {
      const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: { campus_id: campusId, term_version: 0, academic_year: 2026 }, error: null }) }
      return q
    }
    return origFrom(table)
  }
  const guard = new AuthGuard({ admin: db.admin })
  const makeCtx = url => ({
    switchToHttp: () => ({
      getRequest: () => ({ method: 'GET', url, originalUrl: url, headers: { authorization: 'Bearer tok' }, cookies: {} }),
    }),
  })

  // 1. Cache hit skips both student_registrations and semester_blueprints queries
  assert.equal(await guard.canActivate(makeCtx('/api/student/dashboard-summary')), true)
  assert.equal(pastRegQueries, 0)

  // 2. Promotion (sem 2 -> sem 3) invalidates cache and re-checks DB, blocking incomplete student without caching
  currentStudent = { ...currentStudent, current_semester: 3 }
  await assert.rejects(
    guard.canActivate(makeCtx('/api/student/dashboard-summary')),
    err => err.getStatus() === 403 && err.getResponse().past_registration_required === true,
  )
  assert.ok(pastRegQueries > 0)
  assert.notEqual(updatedMeta?.past_reg_done_sem, 3, 'incomplete student must never be cached as done for the new semester')

  // 3. Department transfer also invalidates cache
  currentStudent = { ...currentStudent, current_semester: 2, department_id: nextDeptId }
  pastRegQueries = 0
  await assert.rejects(
    guard.canActivate(makeCtx('/api/student/dashboard-summary')),
    err => err.getStatus() === 403 && err.getResponse().past_registration_required === true,
  )
  assert.ok(pastRegQueries > 0)
})
