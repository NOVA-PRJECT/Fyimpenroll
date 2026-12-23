const { test } = require('node:test')
const assert = require('node:assert/strict')
const contracts = require('../contracts/index.cjs')
const { AuthGuard } = require('../backend/dist/core/auth/guards/auth.guard')
const { CURRENT_POLICY_VERSION } = require('../backend/dist/modules/consent/consent.constants')
const { StudentService } = require('../backend/dist/modules/student/student.service')
const { openFinalDatabase, fixture } = require('./helpers/final-database.cjs')

test('register number pattern allows any 2 letters while enforcing joining year and exact 11-char format', () => {
  assert.equal(contracts.isValidRegisterNumber('IT25ICSR024', 'IT', 2025), true)
  assert.equal(contracts.isValidRegisterNumber(' it25icsr024 ', 'IT', 2025), true)
  assert.equal(contracts.isValidRegisterNumber('TI25ICSR024', 'IT', 2025), true)
  assert.equal(contracts.isValidRegisterNumber('AB25ICSR024', 'IT', 2025), true)
  assert.equal(contracts.isValidRegisterNumber('IT24ICSR024', 'IT', 2025), false)
  assert.equal(contracts.isValidRegisterNumber('PE24ICSR007', 'PES', 2024), true)
  assert.equal(contracts.isValidRegisterNumber('PS24ICSR007', 'PES', 2024), true)
  assert.equal(contracts.isValidRegisterNumber('PP24ICSR007', 'PES', 2024), true)
  assert.equal(contracts.isValidRegisterNumber('IT24ICSR007', 'PES', 2024), true)
  assert.equal(contracts.isValidRegisterNumber('PE25ICSR007', 'PES', 2024), false)
  assert.equal(contracts.isValidRegisterNumber('250012345', 'IT', 2025), false)
  assert.equal(contracts.isValidRegisterNumber('IT25ICSR24', 'IT', 2025), false)
  assert.equal(contracts.isValidRegisterNumber('IT25-ICSR-024', 'IT', 2025), false)
  assert.equal(contracts.isValidRegisterNumber('IT25ICSR1234', 'IT', 2025), false)
})

test('forced register number gate applies only to non-Semester-1 students and leaves self-edit reachable', async () => {
  function makeGuard(studentRow) {
    const supabase = {
      admin: {
        auth: {
          getUser: async () => ({
            data: { user: { id: 'stu-1', email: 'stu@test.invalid', app_metadata: { role: 'student', accepted_policy_version: CURRENT_POLICY_VERSION } } },
            error: null,
          }),
        },
        from: table => {
          const row = table === 'students' ? studentRow
            : table === 'campus_settings' ? { campus_id: 'c1', term_version: 0, academic_year: 2025 }
            : table === 'consent_records' ? { policy_version: CURRENT_POLICY_VERSION }
            : null
          const chain = {
            select: () => chain,
            eq: () => chain,
            maybeSingle: async () => ({ data: row, error: null }),
          }
          return chain
        },
      },
    }
    return new AuthGuard(supabase)
  }

  const makeCtx = (url, method = 'GET') => {
    const req = { method, url, originalUrl: url, path: url, headers: { authorization: 'Bearer tok' }, cookies: {} }
    return {
      req,
      ctx: { switchToHttp: () => ({ getRequest: () => req }) },
    }
  }

  // Sem 1 student holding CAP number is NOT blocked.
  const sem1Guard = makeGuard({
    id: 'stu-1', department_id: 'd1', campus_id: 'c1', must_change_password: false,
    current_semester: 1, full_name: 'Sem One', register_number: '250012345',
    academic_year_joined: 2025, profile_photo_path: null, departments: { code: 'CS', name: 'Computer Science' },
  })
  assert.equal(await sem1Guard.canActivate(makeCtx('/api/student/dashboard-summary').ctx), true)

  // Sem 2 student holding CAP number IS blocked on normal API routes, allowed on /api/student/register-number.
  const sem2Guard = makeGuard({
    id: 'stu-1', department_id: 'd1', campus_id: 'c1', must_change_password: false,
    current_semester: 2, full_name: 'Sem Two', register_number: '250012345',
    academic_year_joined: 2025, profile_photo_path: null, departments: { code: 'CS', name: 'Computer Science' },
  })
  await assert.rejects(
    sem2Guard.canActivate(makeCtx('/api/student/dashboard-summary').ctx),
    err => err.getStatus?.() === 403 && err.getResponse?.()?.register_number_required === true,
  )
  assert.equal(await sem2Guard.canActivate(makeCtx('/api/student/register-number', 'POST').ctx), true)
})

test('students can edit register number anytime with validation, uniqueness, audit log and cache invalidation', async () => {
  let stored = '250012345'
  const logs = []
  const invalidated = []
  const db = {
    admin: {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: {
                id: 'stu-1', register_number: stored, current_semester: 1,
                academic_year_joined: 2025, campus_id: 'c1', department_id: 'd1',
                departments: { code: 'PES', name: 'Physical Education & Sports' },
              },
              error: null,
            }),
          }),
        }),
        update: payload => {
          const q = { eq: () => q, select: () => q, maybeSingle: async () => {
            if (payload.register_number === 'PE25TAKN001') return { error: { code: '23505' } }
            stored = payload.register_number
            return { data: { id: 'stu-1' }, error: null }
          } }
          return q
        },
      }),
    },
  }
  const svc = new StudentService(db, {}, undefined, { log: async e => logs.push(e) }, { invalidate: async t => invalidated.push(...t) })
  const user = { userId: 'stu-1', role: 'student', email: 's@test.invalid' }

  await assert.rejects(svc.updateRegisterNumber('PE24ICSR001', user), /then 25/)
  await assert.rejects(svc.updateRegisterNumber('PE25TAKN001', user), /already assigned/)
  const first = await svc.updateRegisterNumber('zz25icsr024', user, '127.0.0.1')
  assert.equal(first.register_number.value, 'ZZ25ICSR024')
  const second = await svc.updateRegisterNumber('es25icsr025', user, '127.0.0.1')
  assert.equal(second.register_number.value, 'ES25ICSR025')
  assert.equal(logs.length, 2)
  assert.deepEqual(logs[1].metadata, { current_semester: 1 })
  assert.doesNotMatch(JSON.stringify(logs), /ICSR|127\.0\.0\.1/)
  assert.deepEqual(invalidated.slice(0, 4), ['people', 'enrollment', 'assignments', 'timetable'])
})

test('compareByRegisterNumber sorts rosters ascending with deterministic tie-breakers', () => {
  const input = [
    { id: 'c', full_name: 'Zoe', register_number: 'IT25ICSR024' },
    { id: 'b', full_name: 'Bala', register_number: 'IT25ICSR002' },
    { id: 'a', full_name: 'Asha', register_number: 'IT25ICSR002' },
    { id: 'd', full_name: 'Dev', register_number: 'it25icsr010' },
  ]
  const ordered = [...input].sort(contracts.compareByRegisterNumber)
  assert.deepEqual(ordered.map(r => `${r.register_number}:${r.full_name}`), [
    'IT25ICSR002:Asha',
    'IT25ICSR002:Bala',
    'it25icsr010:Dev',
    'IT25ICSR024:Zoe',
  ])
})

test('Sem 1 -> Sem 2 promotion keeps existing CAP value without crashing and enforces case-insensitive uniqueness', async t => {
  const db = await openFinalDatabase()
  t.after(() => db.close())
  const f = await fixture(db, 91, { count: 2, semester: 1 })
  await db.query("UPDATE public.students SET register_number = '250099901' WHERE id = $1", [f.students[0]])
  await db.query("UPDATE public.students SET register_number = 'IT25ICSR024' WHERE id = $1", [f.students[1]])
  await db.query('SELECT public.promote_campus_students_atomic($1,$2,0)', [f.campus, f.director])
  const after = (await db.query('SELECT current_semester, register_number FROM public.students WHERE id = $1', [f.students[0]])).rows[0]
  assert.equal(after.current_semester, 2)
  assert.equal(after.register_number, '250099901')
  await assert.rejects(
    db.query("UPDATE public.students SET register_number = 'it25icsr024' WHERE id = $1", [f.students[0]]),
    /unique/i,
  )
})
