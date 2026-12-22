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
const { validateProfilePhotoFile, fetchProfilePhotoStatus, removeProfilePhoto } = loadTypeScript(path.join(__dirname, '../src/core/profile-photo.ts'))

const origin = 'https://portal.example'

test('sessionRedirect preserves exact priority: 401 -> must_change_password -> consent_required -> profile_photo_required', () => {
  assert.equal(sessionRedirect(401, { must_change_password: true, consent_required: true, profile_photo_required: true }), '/login')
  assert.equal(sessionRedirect(403, { must_change_password: true, consent_required: true, profile_photo_required: true }), '/change-password')
  assert.equal(sessionRedirect(403, { consent_required: true, profile_photo_required: true }), '/consent')
  assert.equal(sessionRedirect(403, { profile_photo_required: true }), '/profile-photo')
  assert.equal(sessionRedirect(403, { message: 'Forbidden' }), null)
})

test('validateProfilePhotoFile accepts JPEG/PNG/WebP up to 5 MB and rejects invalid types/sizes', () => {
  assert.equal(validateProfilePhotoFile({ type: 'image/jpeg', size: 1024 }).ok, true)
  assert.equal(validateProfilePhotoFile({ type: 'image/png', size: 2 * 1024 * 1024 }).ok, true)
  assert.equal(validateProfilePhotoFile({ type: 'image/webp', size: 5 * 1024 * 1024 }).ok, true)
  assert.equal(validateProfilePhotoFile({ type: 'image/svg+xml', size: 512 }).ok, false)
  assert.equal(validateProfilePhotoFile({ type: 'image/gif', size: 512 }).ok, false)
  assert.equal(validateProfilePhotoFile({ type: 'image/jpeg', size: 0 }).ok, false)
  assert.equal(validateProfilePhotoFile({ type: 'image/jpeg', size: 5 * 1024 * 1024 + 1 }).ok, false)
})

test('middleware enforces gate priority and prevents redirect loops around /profile-photo', async t => {
  // 1. Unauthenticated access to /profile-photo redirects to /login
  const anonRes = await middleware(new NextRequest(`${origin}/profile-photo`))
  assert.equal(anonRes.status, 307)
  assert.equal(new URL(anonRes.headers.get('location')).pathname, '/login')

  // 2. Restricted (must_change_password) user visiting /profile-photo redirects to /change-password
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({
    must_change_password: true,
    role: 'student',
  }), { status: 403, headers: { 'content-type': 'application/json' } }))
  const pwdRes = await middleware(new NextRequest(`${origin}/profile-photo`, { headers: { cookie: 'auth_token=tok' } }))
  assert.equal(pwdRes.status, 307)
  assert.equal(new URL(pwdRes.headers.get('location')).pathname, '/change-password')

  // 3. Consent not accepted yet -> /profile-photo and /dashboard/student redirect to /consent
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({
    role: 'student',
    must_change_password: false,
    consent: { accepted: false },
    profile_photo: { eligible: true, required: true, completed: false },
  }), { status: 200, headers: { 'content-type': 'application/json' } }))
  const consentRes = await middleware(new NextRequest(`${origin}/profile-photo`, { headers: { cookie: 'auth_token=tok' } }))
  assert.equal(consentRes.status, 307)
  assert.equal(new URL(consentRes.headers.get('location')).pathname, '/consent')

  // 4. Eligible student needing photo: /dashboard/student, /consent, /login -> /profile-photo; /profile-photo -> next()
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({
    role: 'student',
    must_change_password: false,
    consent: { accepted: true },
    profile_photo: { eligible: true, required: true, completed: false },
  }), { status: 200, headers: { 'content-type': 'application/json' } }))
  for (const blockedPath of ['/dashboard/student', '/dashboard/student/register', '/consent', '/login', '/']) {
    const res = await middleware(new NextRequest(`${origin}${blockedPath}`, { headers: { cookie: 'auth_token=tok' } }))
    assert.equal(res.status, 307, `Expected redirect for ${blockedPath}`)
    assert.equal(new URL(res.headers.get('location')).pathname, '/profile-photo', `Expected /profile-photo for ${blockedPath}`)
  }
  const onboardingRes = await middleware(new NextRequest(`${origin}/profile-photo`, { headers: { cookie: 'auth_token=tok' } }))
  assert.equal(onboardingRes.status, 200)
  assert.equal(onboardingRes.headers.get('x-middleware-next'), '1')
  assert.equal(onboardingRes.headers.get('location'), null)

  // 5. Completed or ineligible user visiting /profile-photo redirects to role dashboard
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({
    role: 'student',
    must_change_password: false,
    consent: { accepted: true },
    profile_photo: { eligible: true, required: false, completed: true },
  }), { status: 200, headers: { 'content-type': 'application/json' } }))
  const doneRes = await middleware(new NextRequest(`${origin}/profile-photo`, { headers: { cookie: 'auth_token=tok' } }))
  assert.equal(doneRes.status, 307)
  assert.equal(new URL(doneRes.headers.get('location')).pathname, '/dashboard/student')

  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({
    role: 'teacher',
    must_change_password: false,
    consent: { accepted: true },
    profile_photo: { eligible: false, required: false, completed: false },
  }), { status: 200, headers: { 'content-type': 'application/json' } }))
  const teacherRes = await middleware(new NextRequest(`${origin}/profile-photo`, { headers: { cookie: 'auth_token=tok' } }))
  assert.equal(teacherRes.status, 307)
  assert.equal(new URL(teacherRes.headers.get('location')).pathname, '/dashboard/teacher')
})

test('fetchProfilePhotoStatus and removeProfilePhoto handle expired sessions and backend errors', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ message: 'Unauthorized' }), {
    status: 401,
    headers: { 'content-type': 'application/json' },
  }))
  const expired = await fetchProfilePhotoStatus()
  assert.equal(expired.redirectTo, '/login')

  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({
    eligible: true,
    required: false,
    completed: true,
    photoUrl: 'https://example.supabase.co/storage/v1/object/sign/profile-photos/u1/p.jpg',
    updatedAt: '2026-12-08T10:00:00Z',
  }), { status: 200, headers: { 'content-type': 'application/json' } }))
  const okStatus = await fetchProfilePhotoStatus()
  assert.equal(okStatus.redirectTo, null)
  assert.equal(okStatus.status?.completed, true)
  assert.ok(okStatus.status?.photoUrl?.startsWith('https://example.supabase.co/'))

  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ removed: true }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  }))
  const removed = await removeProfilePhoto()
  assert.equal(removed.ok, true)
  assert.equal(removed.redirectTo, '/profile-photo')
})
