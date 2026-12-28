const { test } = require('node:test')
const assert = require('node:assert/strict')
const { ForbiddenException, InternalServerErrorException } = require('@nestjs/common')
const { parseSemesterParity } = require('../contracts/index.cjs')
const { readCampusSemesterParity } = require('../backend/dist/core/database/semester-parity')
const {
  validateOriginConfiguration,
  isAllowedCorsOrigin,
  assertAllowedMutatingOrigin,
} = require('../backend/dist/core/security/origin')
const { DirectorService } = require('../backend/dist/modules/director/director.service')
const { HodService } = require('../backend/dist/modules/hod/hod.service')
const { AuthController } = require('../backend/dist/modules/auth/auth.controller')

test('parseSemesterParity accepts only odd or even and returns null otherwise', () => {
  assert.equal(parseSemesterParity('odd'), 'odd')
  assert.equal(parseSemesterParity('even'), 'even')
  assert.equal(parseSemesterParity('ODD'), null)
  assert.equal(parseSemesterParity(''), null)
  assert.equal(parseSemesterParity(null), null)
  assert.equal(parseSemesterParity(undefined), null)
  assert.equal(parseSemesterParity({}), null)
})

test('readCampusSemesterParity distinguishes uninitialized row from DB errors and invalid values', async () => {
  assert.equal(await readCampusSemesterParity({ admin: {} }, null), null)

  const missingSupabase = {
    admin: {
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
    },
  }
  assert.equal(await readCampusSemesterParity(missingSupabase, 'campus-1'), null)

  const evenSupabase = {
    admin: {
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { semester_parity: 'even' }, error: null }) }) }) }),
    },
  }
  assert.equal(await readCampusSemesterParity(evenSupabase, 'campus-1'), 'even')

  const errorSupabase = {
    admin: {
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { code: '57014', message: 'secret db detail' } }) }) }) }),
    },
  }
  await assert.rejects(readCampusSemesterParity(errorSupabase, 'campus-1'), InternalServerErrorException)

  const invalidSupabase = {
    admin: {
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { semester_parity: 'weird' }, error: null }) }) }) }),
    },
  }
  await assert.rejects(readCampusSemesterParity(invalidSupabase, 'campus-1'), InternalServerErrorException)
})

test('DirectorService.getSettings reuses verifiedCampusSettings parity in one campus query and propagates errors', async () => {
  let settingsCalls = 0
  const okSupabase = {
    admin: {
      from: (table) => {
        if (table === 'campuses') {
          return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { name: 'Main Campus', latitude: 10, longitude: 76, geofence_radius_meters: 200 }, error: null }) }) }) }
        }
        if (table === 'campus_settings') {
          settingsCalls += 1
          return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }
        }
        throw new Error(`Unexpected table ${table}`)
      },
    },
  }
  const director = new DirectorService(okSupabase, { log: async () => {} })
  const res = await director.getSettings({
    userId: 'dir-1',
    role: 'campus_director',
    full_name: 'Director One',
    campus_id: 'campus-1',
    verifiedCampusSettings: {
      deadline: '2026-12-31T00:00:00Z',
      min_credits: 18,
      max_credits: 26,
      academic_year: 2026,
      last_promoted_at: null,
      term_version: 1,
      term_started_at: '2026-07-01T00:00:00Z',
      semester_parity: 'even',
    },
  })
  assert.equal(settingsCalls, 0)
  assert.equal(res.settings.semester_parity, 'even')

  const failingCampusSupabase = {
    admin: {
      from: (table) => {
        if (table === 'campuses') {
          return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { code: 'XX000', message: 'internal campus failure' } }) }) }) }
        }
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }
      },
    },
  }
  const failingDirector = new DirectorService(failingCampusSupabase, { log: async () => {} })
  await assert.rejects(
    failingDirector.getSettings({
      userId: 'dir-1',
      role: 'campus_director',
      full_name: 'Director One',
      campus_id: 'campus-1',
      verifiedCampusSettings: { semester_parity: 'even', academic_year: 2026, deadline: '2026-12-31T00:00:00Z' },
    }),
    (err) => err instanceof InternalServerErrorException && !JSON.stringify(err.getResponse()).includes('internal campus failure'),
  )
})

test('DirectorService and HodService never leak provider error messages or internal campus IDs', async () => {
  const secretLeak = 'relation "secret_table" violates constraint "internal_xyz" campus_secret_id'
  const directorSupabase = {
    admin: {
      from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { min_credits: 18, max_credits: 26 }, error: null }) }) }) }),
      rpc: async () => ({ data: null, error: { code: 'XX000', message: secretLeak } }),
    },
  }
  const director = new DirectorService(directorSupabase, { log: async () => {} })
  await assert.rejects(
    director.updateSettings({ min_credits: 16 }, { userId: 'd1', role: 'campus_director', campus_id: 'campus-secret-999', term_version: 1 }),
    (err) => {
      const serialized = JSON.stringify(err.getResponse())
      return !serialized.includes(secretLeak) && !serialized.includes('campus-secret-999') && !serialized.includes('F54')
    },
  )

  const hodSupabase = {
    admin: {
      from: (table) => ({
        insert: () => ({ select: () => ({ single: async () => ({ data: null, error: { code: '23514', message: secretLeak } }) }) }),
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: 'c1', course_code: 'CS101', department_id: 'dept-1' }, error: null }) }) }),
      }),
      rpc: async () => ({ data: null, error: { code: 'P4090', message: secretLeak, details: '[]' } }),
    },
  }
  const hod = new HodService(hodSupabase, { log: async () => {} }, { error: () => {} }, {})
  await assert.rejects(
    hod.createCourse({ course_code: 'CS101', title: 'Test', semester: 1, credits: 4, category: 'DSC' }, { userId: 'h1', role: 'hod', department_id: 'dept-1' }),
    (err) => !JSON.stringify(err.getResponse()).includes(secretLeak),
  )
  await assert.rejects(
    hod.updateCourse('c1', { course_code: 'CS101', title: 'Test', credits: 4, category: 'DSC' }, { userId: 'h1', role: 'hod', department_id: 'dept-1' }),
    (err) => !JSON.stringify(err.getResponse()).includes(secretLeak),
  )
})

test('origin policy validates production config strictly and rejects malformed/disallowed origins', async () => {
  assert.throws(() => validateOriginConfiguration({ NODE_ENV: 'production', FRONTEND_URL: '' }))
  assert.throws(() => validateOriginConfiguration({ NODE_ENV: 'production', FRONTEND_URL: 'http://insecure.example.com' }))
  assert.throws(() => validateOriginConfiguration({ NODE_ENV: 'production', FRONTEND_URL: 'not-a-url' }))
  assert.deepEqual(
    validateOriginConfiguration({ NODE_ENV: 'production', FRONTEND_URL: 'https://portal.example.com/path, https://portal.example.com' }),
    ['https://portal.example.com'],
  )

  const prevNodeEnv = process.env.NODE_ENV
  const prevFrontendUrl = process.env.FRONTEND_URL
  try {
    process.env.NODE_ENV = 'production'
    process.env.FRONTEND_URL = 'https://portal.example.com'

    assert.equal(isAllowedCorsOrigin('https://portal.example.com'), true)
    assert.equal(isAllowedCorsOrigin('https://evil.example.com'), false)
    assert.equal(isAllowedCorsOrigin('not-a-url'), false)

    assert.doesNotThrow(() => assertAllowedMutatingOrigin({ method: 'POST', headers: {} }))
    assert.doesNotThrow(() => assertAllowedMutatingOrigin({ method: 'POST', headers: { origin: 'https://portal.example.com' } }))
    assert.throws(() => assertAllowedMutatingOrigin({ method: 'POST', headers: { origin: 'not-a-url' } }), ForbiddenException)
    assert.throws(() => assertAllowedMutatingOrigin({ method: 'POST', headers: { origin: 'https://evil.example.com' } }), ForbiddenException)

    // Development allows loopback only, not arbitrary origins.
    process.env.NODE_ENV = 'development'
    delete process.env.FRONTEND_URL
    assert.equal(isAllowedCorsOrigin('http://localhost:3000'), true)
    assert.equal(isAllowedCorsOrigin('https://evil.example.com'), false)

    // AuthController cookie login/refresh/logout enforce origin checks in production.
    process.env.NODE_ENV = 'production'
    process.env.FRONTEND_URL = 'https://portal.example.com'
    const authController = new AuthController({})
    const mockRes = { setHeader: () => {}, cookie: () => {}, clearCookie: () => {} }
    await assert.rejects(
      authController.login({ email: 'a@b.test', password: 'pw' }, { method: 'POST', headers: { origin: 'https://evil.example.com' } }, mockRes),
      ForbiddenException,
    )
    await assert.rejects(
      authController.refresh({}, { method: 'POST', headers: { origin: 'https://evil.example.com' }, cookies: { refresh_token: 'rt' } }, mockRes),
      ForbiddenException,
    )
    await assert.rejects(
      authController.logout({ method: 'POST', headers: { origin: 'https://evil.example.com' }, cookies: { auth_token: 'at' } }, mockRes),
      ForbiddenException,
    )
  } finally {
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = prevNodeEnv
    if (prevFrontendUrl === undefined) delete process.env.FRONTEND_URL
    else process.env.FRONTEND_URL = prevFrontendUrl
  }
})

test('HodService addStudent and bulkCreateStudents roll back auth user and student row on failures', async () => {
  const user = { userId: 'hod-1', role: 'hod', department_id: 'dept-1', campus_id: 'campus-1', term_version: 1 }

  for (const mode of ['insert-error', 'insert-throw', 'meta-error', 'meta-throw']) {
    const events = []
    let counter = 0
    const supabase = {
      admin: {
        auth: {
          admin: {
            createUser: async () => ({ data: { user: { id: `stu-${++counter}` } }, error: null }),
            deleteUser: async (id) => { events.push(`deleteUser:${id}`); return { error: null } },
            updateUserById: async () => {
              events.push('updateUserById')
              if (mode === 'meta-error') return { error: { message: 'metadata failed' } }
              if (mode === 'meta-throw') throw new Error('metadata threw')
              return { error: null }
            },
          },
        },
        rpc: async () => {
          events.push('insert_student')
          if (mode === 'insert-error') return { error: { message: 'db insert error' } }
          if (mode === 'insert-throw') throw new Error('db insert threw')
          return { data: { id: `stu-${counter}` }, error: null }
        },
        from: (table) => ({
          delete: () => ({
            eq: async (_col, id) => { events.push(`deleteRow:${table}:${id}`); return { error: null } },
          }),
        }),
      },
    }
    const hod = new HodService(supabase, { log: async () => {} }, { error: () => {} }, {})

    await assert.rejects(
      hod.addStudent({
        full_name: 'Student A',
        register_number: 'CS26TEST001',
        email: 'a@test.invalid',
        password: 'TempPassword1!',
        current_semester: 1,
        academic_year_joined: 2026,
      }, user),
    )
    assert.ok(events.includes('deleteUser:stu-1'), `${mode} addStudent must delete auth user: ${events}`)
    if (mode.startsWith('meta')) {
      assert.ok(events.includes('deleteRow:students:stu-1'), `${mode} addStudent must delete student row: ${events}`)
    }

    events.length = 0
    const bulkRes = await hod.bulkCreateStudents([{
      full_name: 'Student B',
      register_number: 'CS26TEST002',
      email: 'b@test.invalid',
      current_semester: 1,
      academic_year_joined: 2026,
    }], 'TempPassword1!', user)
    assert.equal(bulkRes.inserted_count, 0)
    assert.equal(bulkRes.error_count, 1)
    assert.ok(events.includes('deleteUser:stu-2'), `${mode} bulkCreateStudents must delete auth user: ${events}`)
    if (mode.startsWith('meta')) {
      assert.ok(events.includes('deleteRow:students:stu-2'), `${mode} bulkCreateStudents must delete student row: ${events}`)
    }
  }
})
