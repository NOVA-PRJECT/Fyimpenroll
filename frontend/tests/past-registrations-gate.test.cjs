const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const { NextRequest } = require('next/server')

function loadTypeScript(filename) {
  const exports = {}
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  vm.runInNewContext(source, {
    exports, URL, AbortSignal, process, Headers, Buffer, crypto,
    fetch: (...args) => globalThis.fetch(...args),
    require: name => name.startsWith('.')
      ? loadTypeScript(path.resolve(path.dirname(filename), name + '.ts'))
      : require(name),
  }, { filename })
  return exports
}

const { proxy: middleware } = loadTypeScript(path.join(__dirname, '../src/proxy.ts'))
const { sessionRedirect } = loadTypeScript(path.join(__dirname, '../src/core/security/session-response.ts'))

const origin = 'https://portal.example'

test('sessionRedirect preserves exact 5-gate priority through past_registration_required', () => {
  assert.equal(
    sessionRedirect(401, {
      must_change_password: true,
      consent_required: true,
      profile_photo_required: true,
      register_number_required: true,
      past_registration_required: true,
    }),
    '/login',
  )
  assert.equal(
    sessionRedirect(403, {
      must_change_password: true,
      consent_required: true,
      profile_photo_required: true,
      register_number_required: true,
      past_registration_required: true,
    }),
    '/change-password',
  )
  assert.equal(
    sessionRedirect(403, {
      consent_required: true,
      profile_photo_required: true,
      register_number_required: true,
      past_registration_required: true,
    }),
    '/consent',
  )
  assert.equal(
    sessionRedirect(403, {
      profile_photo_required: true,
      register_number_required: true,
      past_registration_required: true,
    }),
    '/profile-photo',
  )
  assert.equal(
    sessionRedirect(403, {
      register_number_required: true,
      past_registration_required: true,
    }),
    '/dashboard/student/register-number',
  )
  assert.equal(
    sessionRedirect(403, { past_registration_required: true }),
    '/dashboard/student/past-registrations',
  )
  assert.equal(sessionRedirect(403, { message: 'Forbidden' }), null)
})

test('proxy enforces Gate #5 past_registration priority and prevents redirect loops', async t => {
  const mockSession = payload => t.mock.method(globalThis, 'fetch', async () => new Response(
    JSON.stringify(payload),
    { status: payload.must_change_password ? 403 : 200, headers: { 'content-type': 'application/json' } },
  ))

  // 1. Unauthenticated -> /login
  const anon = await middleware(new NextRequest(`${origin}/dashboard/student/past-registrations`))
  assert.equal(anon.status, 307)
  assert.equal(new URL(anon.headers.get('location')).pathname, '/login')

  // 2. must_change_password -> /change-password
  mockSession({ must_change_password: true, role: 'student' })
  const pwd = await middleware(new NextRequest(`${origin}/dashboard/student/past-registrations`, { headers: { cookie: 'auth_token=tok' } }))
  assert.equal(pwd.status, 307)
  assert.equal(new URL(pwd.headers.get('location')).pathname, '/change-password')

  // 3. consent required -> /consent
  mockSession({
    role: 'student',
    must_change_password: false,
    consent: { accepted: false },
    profile_photo: { required: true },
    register_number: { required: true },
    past_registration: { enabled: true, required: true, missing_semesters: [1], completed_semesters: [] },
  })
  const consent = await middleware(new NextRequest(`${origin}/dashboard/student/past-registrations`, { headers: { cookie: 'auth_token=tok' } }))
  assert.equal(consent.status, 307)
  assert.equal(new URL(consent.headers.get('location')).pathname, '/consent')

  // 4. profile_photo required -> /profile-photo
  mockSession({
    role: 'student',
    must_change_password: false,
    consent: { accepted: true },
    profile_photo: { required: true },
    register_number: { required: true },
    past_registration: { enabled: true, required: true, missing_semesters: [1], completed_semesters: [] },
  })
  const photo = await middleware(new NextRequest(`${origin}/dashboard/student/past-registrations`, { headers: { cookie: 'auth_token=tok' } }))
  assert.equal(photo.status, 307)
  assert.equal(new URL(photo.headers.get('location')).pathname, '/profile-photo')

  // 5. register_number required -> /dashboard/student/register-number
  mockSession({
    role: 'student',
    must_change_password: false,
    consent: { accepted: true },
    profile_photo: { required: false },
    register_number: { required: true },
    past_registration: { enabled: true, required: true, missing_semesters: [1], completed_semesters: [] },
  })
  const regNo = await middleware(new NextRequest(`${origin}/dashboard/student/past-registrations`, { headers: { cookie: 'auth_token=tok' } }))
  assert.equal(regNo.status, 307)
  assert.equal(new URL(regNo.headers.get('location')).pathname, '/dashboard/student/register-number')

  // 6. past_registration required (all prior gates clear)
  mockSession({
    role: 'student',
    must_change_password: false,
    consent: { accepted: true },
    profile_photo: { required: false },
    register_number: { required: false },
    past_registration: { enabled: true, required: true, missing_semesters: [1, 2], completed_semesters: [] },
  })
  for (const blocked of ['/dashboard/student', '/dashboard/student/register', '/consent', '/profile-photo', '/login', '/']) {
    const res = await middleware(new NextRequest(`${origin}${blocked}`, { headers: { cookie: 'auth_token=tok' } }))
    assert.equal(res.status, 307, `Expected redirect for ${blocked}`)
    assert.equal(new URL(res.headers.get('location')).pathname, '/dashboard/student/past-registrations', `Expected past-registrations for ${blocked}`)
  }
  const allowedSelf = await middleware(new NextRequest(`${origin}/dashboard/student/past-registrations`, { headers: { cookie: 'auth_token=tok' } }))
  assert.equal(allowedSelf.status, 200)
  assert.equal(allowedSelf.headers.get('x-middleware-next'), '1')

  const allowedPwd = await middleware(new NextRequest(`${origin}/dashboard/student/change-password`, { headers: { cookie: 'auth_token=tok' } }))
  assert.equal(allowedPwd.status, 200)
  assert.equal(allowedPwd.headers.get('x-middleware-next'), '1')

  const allowedRegNo = await middleware(new NextRequest(`${origin}/dashboard/student/register-number`, { headers: { cookie: 'auth_token=tok' } }))
  assert.equal(allowedRegNo.status, 200)
  assert.equal(allowedRegNo.headers.get('x-middleware-next'), '1')

  // 7. Completed / disabled student -> /dashboard/student
  mockSession({
    role: 'student',
    must_change_password: false,
    consent: { accepted: true },
    profile_photo: { required: false },
    register_number: { required: false },
    past_registration: { enabled: true, required: false, missing_semesters: [], completed_semesters: [1, 2] },
  })
  const completed = await middleware(new NextRequest(`${origin}/dashboard/student/past-registrations`, { headers: { cookie: 'auth_token=tok' } }))
  assert.equal(completed.status, 307)
  assert.equal(new URL(completed.headers.get('location')).pathname, '/dashboard/student')

  // 8. Non-student -> role dashboard
  mockSession({
    role: 'teacher',
    must_change_password: false,
    consent: { accepted: true },
    profile_photo: { required: false },
    register_number: { required: false },
    past_registration: { enabled: false, required: false, missing_semesters: [], completed_semesters: [] },
  })
  const teacher = await middleware(new NextRequest(`${origin}/dashboard/student/past-registrations`, { headers: { cookie: 'auth_token=tok' } }))
  assert.equal(teacher.status, 307)
  assert.equal(new URL(teacher.headers.get('location')).pathname, '/dashboard/teacher')
})
