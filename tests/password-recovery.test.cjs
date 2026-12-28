const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { Module } = require('@nestjs/common')
const { NestFactory } = require('@nestjs/core')
const cookieParser = require('cookie-parser')
const { parseCookieHeader, serializeCookieHeader } = require('@supabase/ssr')
require('reflect-metadata')

const {
  isValidRecoveryTokenFormat,
  requestRecoveryEmail,
  checkRecoverySession,
  confirmRecoveryToken,
  submitRecoveredPassword,
  retryRecoveryProfileSync,
} = require('../frontend/src/core/security/password-recovery.ts')
const { apiFetch } = require('../frontend/src/core/security/refresh-coordinator.ts')
const { AuthController } = require('../backend/dist/modules/auth/auth.controller')
const { AuthService } = require('../backend/dist/modules/auth/auth.service')
const { AuthGuard } = require('../backend/dist/core/auth/guards/auth.guard')
const { RateLimitGuard } = require('../backend/dist/core/security/rate-limit.guard')
const { RateLimiterService } = require('../backend/dist/core/security/rate-limiter.service')
const { SupabaseService, RECOVERY_SESSION_COOKIE_KEY } = require('../backend/dist/core/database/supabase.service')
const { assertPasswordNotCompromised } = require('../backend/dist/core/security/password-security')

const logger = { log: async () => {}, warn() {}, error() {} }
const pkceTokenHash = 'pkce_6e4412cee43d5f4bc33d11d74740462bf6bb5dc5bd28c2dd8b7786aa'
const hexTokenHash = 'a'.repeat(64)
const safePwnedResponse = () => new Response('A'.repeat(35) + ':0\r\n')

function makeMockRecoveryHarness(options = {}) {
  let metadata = { role: 'student', must_change_password: true, ...(options.initialMetadata || {}) }
  let activeRecoveryUserId = null
  let updatedPassword = null
  let adminPasswordWrites = 0
  let studentSyncCalls = 0
  let verifyCalls = 0
  let resetEmailCalls = 0
  const usedTokens = new Set()

  function writeRecoveryCookies(res, req, sessionValue) {
    const isProd = process.env.NODE_ENV === 'production'
    if (sessionValue) {
      res.setHeader?.('Cache-Control', 'private, no-store, no-cache, must-revalidate')
      const cookie = serializeCookieHeader(RECOVERY_SESSION_COOKIE_KEY, sessionValue, {
        httpOnly: true,
        secure: isProd,
        sameSite: 'lax',
        path: '/',
        maxAge: 3600,
      })
      if (typeof res.appendHeader === 'function') res.appendHeader('Set-Cookie', cookie)
      else res.setHeader?.('Set-Cookie', [cookie])
    } else {
      const cookie = serializeCookieHeader(RECOVERY_SESSION_COOKIE_KEY, '', {
        httpOnly: true,
        secure: isProd,
        sameSite: 'lax',
        path: '/',
        maxAge: 0,
      })
      if (typeof res.appendHeader === 'function') res.appendHeader('Set-Cookie', cookie)
      else res.setHeader?.('Set-Cookie', [cookie])
    }
  }

  function readRecoveryCookie(req) {
    const raw = req?.headers?.cookie
    if (typeof raw === 'string') {
      const hit = parseCookieHeader(raw).find((c) => c.name === RECOVERY_SESSION_COOKIE_KEY)
      if (hit?.value) return hit.value
    }
    return req?.cookies?.[RECOVERY_SESSION_COOKIE_KEY] || null
  }

  const supabase = {
    hasRecoveryCookies(req) {
      return Boolean(readRecoveryCookie(req))
    },
    clearRecoveryCookies(req, res) {
      writeRecoveryCookies(res, req, '')
    },
    createRecoveryServerClient(req, res) {
      return {
        auth: {
          async resetPasswordForEmail(email, opts) {
            resetEmailCalls++
            if (options.onResetEmail) options.onResetEmail(email, opts)
            return { data: {}, error: options.resetError || null }
          },
          async verifyOtp({ token_hash, type }) {
            verifyCalls++
            assert.equal(type, 'recovery')
            if (options.expiredTokens?.has(token_hash)) {
              return { data: { user: null, session: null }, error: { status: 400, code: 'otp_expired', message: 'Token has expired or is invalid' } }
            }
            if (usedTokens.has(token_hash)) {
              return { data: { user: null, session: null }, error: { status: 400, code: 'otp_expired', message: 'Token already used' } }
            }
            usedTokens.add(token_hash)
            activeRecoveryUserId = options.userId || 'recovered-student-id'
            const cookieVal = options.cookieValue || `recovery-session-${activeRecoveryUserId}`
            writeRecoveryCookies(res, req, cookieVal)
            return {
              data: {
                user: { id: activeRecoveryUserId, app_metadata: { ...metadata } },
                session: { access_token: 'recovery-access', refresh_token: 'recovery-refresh' },
              },
              error: null,
            }
          },
          async getUser() {
            const cookieVal = readRecoveryCookie(req)
            if (!cookieVal || options.sessionExpired || !activeRecoveryUserId) {
              return { data: { user: null }, error: { status: 401, message: 'Invalid session' } }
            }
            return { data: { user: { id: activeRecoveryUserId, app_metadata: { ...metadata } } }, error: null }
          },
          async updateUser({ password }) {
            const cookieVal = readRecoveryCookie(req)
            if (!cookieVal || !activeRecoveryUserId) {
              return { data: { user: null }, error: { status: 401, code: 'session_not_found' } }
            }
            updatedPassword = password
            return { data: { user: { id: activeRecoveryUserId } }, error: null }
          },
          async signOut() {
            writeRecoveryCookies(res, req, '')
            return { error: null }
          },
        },
      }
    },
    admin: {
      auth: {
        admin: {
          async getUserById() {
            return { data: { user: { id: activeRecoveryUserId || 'recovered-student-id', app_metadata: { ...metadata } } }, error: null }
          },
          async updateUserById(_id, patch) {
            if (patch.password) adminPasswordWrites++
            metadata = { ...metadata, ...patch.app_metadata }
            return { error: null }
          },
        },
      },
      from() {
        return {
          update() {
            return {
              async eq() {
                studentSyncCalls++
                if (options.failStudentSyncOnce && studentSyncCalls === 1) {
                  return { error: { message: 'temporary database error' } }
                }
                return { error: null }
              },
            }
          },
        }
      },
    },
  }

  return {
    supabase,
    state: () => ({
      metadata,
      updatedPassword,
      adminPasswordWrites,
      studentSyncCalls,
      verifyCalls,
      resetEmailCalls,
      activeRecoveryUserId,
    }),
  }
}

test('email template points to backend confirmation with {{ .TokenHash }} and type=recovery, and no browser Supabase client persists implicit sessions', () => {
  const template = readFileSync(join(__dirname, '..', 'supabase', 'templates', 'recovery.html'), 'utf8')
  assert.match(template, /\/api\/auth\/recovery\/confirm\?token_hash=\{\{\s*\.TokenHash\s*\}\}&type=recovery/)

  const orphanedClientPath = join(__dirname, '..', 'frontend', 'src', 'core', 'supabase', 'client.ts')
  assert.equal(require('node:fs').existsSync(orphanedClientPath), false)
  const supabaseServiceSource = readFileSync(join(__dirname, '..', 'backend', 'src', 'core', 'database', 'supabase.service.ts'), 'utf8')
  assert.doesNotMatch(supabaseServiceSource, /flowType:\s*'implicit'/)
})

test('frontend recovery helpers validate pkce_ and hex tokens and use backend endpoints', async () => {
  assert.equal(isValidRecoveryTokenFormat(pkceTokenHash), true)
  assert.equal(isValidRecoveryTokenFormat(hexTokenHash), true)
  assert.equal(isValidRecoveryTokenFormat('too-short'), false)
  assert.equal(isValidRecoveryTokenFormat('pkce_nothex!'), false)

  await assert.rejects(confirmRecoveryToken(pkceTokenHash, 'email'), /valid recovery proof/)

  const calls = []
  const fetcher = async (url, init) => {
    calls.push({ url, method: init.method, credentials: init.credentials, body: init.body ? JSON.parse(init.body) : null })
    if (url === '/api/auth/recovery/session') return Response.json({ authenticated: true })
    return Response.json({ success: true, verified: true })
  }

  await requestRecoveryEmail('student@kannuruniv.ac.in', fetcher)
  assert.deepEqual(await checkRecoverySession(fetcher), { authenticated: true })
  await confirmRecoveryToken(pkceTokenHash, 'recovery', fetcher)
  await submitRecoveredPassword('Synthetic-Permanent-381', fetcher)
  await retryRecoveryProfileSync(fetcher)

  assert.deepEqual(
    calls.map((c) => [c.method, c.url, c.credentials]),
    [
      ['POST', '/api/auth/recovery/request', 'same-origin'],
      ['GET', '/api/auth/recovery/session', 'same-origin'],
      ['POST', '/api/auth/recovery/confirm', 'same-origin'],
      ['POST', '/api/auth/recovery/update-password', 'same-origin'],
      ['POST', '/api/auth/recovery/sync-status', 'same-origin'],
    ],
  )
  assert.deepEqual(calls[3].body, { newPassword: 'Synthetic-Permanent-381' })
})

test('explicit recovery cookie requests are never replaced by refresh retry on 401', async (t) => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls++
    return Response.json({ code: 'AUTH_SESSION_REJECTED' }, { status: 401 })
  })
  const response = await apiFetch('/api/auth/complete-password-reset', {
    method: 'POST',
    credentials: 'omit',
    headers: { Authorization: 'Bearer recovery-token' },
  })
  assert.equal(response.status, 401)
  assert.equal(calls, 1)
})

test('compromised-password checking sends only a padded hash-prefix query and rejects known leaks', async (t) => {
  const password = 'synthetic-compromised-regression-value'
  const digest = createHash('sha1').update(password).digest('hex').toUpperCase()
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.pwnedpasswords.com/range/' + digest.slice(0, 5))
    assert.equal(options.headers['Add-Padding'], 'true')
    assert.equal(options.body, undefined)
    return new Response(digest.slice(5) + ':15\r\n')
  })
  await assert.rejects(
    assertPasswordNotCompromised(password),
    (error) => error.getStatus() === 400 && error.getResponse().code === 'PASSWORD_COMPROMISED',
  )
})

test('password screening fails closed on outages and malformed responses', async (t) => {
  for (const response of [() => new Response('unavailable', { status: 503 }), () => new Response('malformed')]) {
    const mock = t.mock.method(globalThis, 'fetch', async () => response())
    await assert.rejects(assertPasswordNotCompromised('Synthetic-Permanent-381'), (error) => error.getStatus() === 503)
    mock.mock.restore()
  }
})

test('end-to-end HTTP recovery flow: scanner-safe GET, POST verifyOtp with pkce_ token_hash, HttpOnly cookie session, StrictMode-safe reload, and cookie-authenticated updateUser', async (t) => {
  const originalFetch = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (String(url).startsWith('https://api.pwnedpasswords.com/')) return safePwnedResponse()
    return originalFetch(url, init)
  })

  const expiredToken = 'pkce_' + 'b'.repeat(56)
  let capturedRedirectTo = null
  const harness = makeMockRecoveryHarness({
    expiredTokens: new Set([expiredToken]),
    failStudentSyncOnce: true,
    onResetEmail(_email, opts) {
      capturedRedirectTo = opts.redirectTo
    },
  })

  const emailRecoveryLimiter = { __name: 'emailRecoveryLimiter' }
  const emailCounts = new Map()
  const rateLimiter = {
    emailRecoveryLimiter,
    async checkLimit(limiter, key) {
      if (limiter !== emailRecoveryLimiter) return { success: true, remaining: 10, reset: Date.now() + 60000 }
      const count = (emailCounts.get(key) || 0) + 1
      emailCounts.set(key, count)
      return { success: count <= 5, remaining: Math.max(0, 5 - count), reset: Date.now() + 60000 }
    },
  }
  const authService = new AuthService(harness.supabase, rateLimiter, logger, logger)

  class TestRecoveryModule {}
  Module({
    controllers: [AuthController],
    providers: [
      { provide: SupabaseService, useValue: harness.supabase },
      { provide: AuthService, useValue: authService },
      AuthGuard,
      { provide: RateLimitGuard, useValue: { canActivate: () => true } },
      { provide: RateLimiterService, useValue: rateLimiter },
    ],
  })(TestRecoveryModule)

  const app = await NestFactory.create(TestRecoveryModule, { logger: ['error'], abortOnError: false })
  app.use(cookieParser())
  await app.listen(0, '127.0.0.1')
  const base = await app.getUrl()

  try {
    // 1. Recovery request goes through backend and returns generic enumeration-safe response
    const reqRes1 = await originalFetch(`${base}/api/auth/recovery/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'student@kannuruniv.ac.in' }),
    })
    assert.equal(reqRes1.status, 200)
    assert.equal((await reqRes1.json()).success, true)
    assert.equal(harness.state().resetEmailCalls, 1)
    assert.match(capturedRedirectTo, /\/reset-password\/confirm$/)

    // Generic response stays identical even if email were absent; bad email fails 400
    const badEmailRes = await originalFetch(`${base}/api/auth/recovery/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'not-an-email' }),
    })
    assert.equal(badEmailRes.status, 400)

    // 2. Email scanner / GET confirm MUST NOT consume the token or call verifyOtp
    const scannerRes = await originalFetch(
      `${base}/api/auth/recovery/confirm?token_hash=${pkceTokenHash}&type=recovery&next=https://evil.example/steal`,
      { redirect: 'manual' },
    )
    assert.equal(scannerRes.status, 303)
    assert.equal(scannerRes.headers.get('location'), `/reset-password/confirm?token_hash=${encodeURIComponent(pkceTokenHash)}&type=recovery`)
    assert.match(scannerRes.headers.get('cache-control') || '', /no-store/)
    assert.equal(harness.state().verifyCalls, 0)

    // Invalid type or malformed token_hash redirects safely to status=invalid
    const wrongTypeRes = await originalFetch(
      `${base}/api/auth/recovery/confirm?token_hash=${pkceTokenHash}&type=email`,
      { redirect: 'manual' },
    )
    assert.equal(wrongTypeRes.status, 303)
    assert.equal(wrongTypeRes.headers.get('location'), '/reset-password/confirm?status=invalid')
    assert.equal(harness.state().verifyCalls, 0)

    // 3. Password update without verified recovery session is rejected (401)
    const unauthUpdate = await originalFetch(`${base}/api/auth/recovery/update-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ newPassword: 'Synthetic-Permanent-381' }),
    })
    assert.equal(unauthUpdate.status, 401)
    assert.equal(harness.state().updatedPassword, null)

    // 4. Expired token is rejected on explicit confirmation POST without setting cookies
    const expiredPost = await originalFetch(`${base}/api/auth/recovery/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token_hash: expiredToken, type: 'recovery' }),
    })
    assert.equal(expiredPost.status, 401)

    // 5. Cross-device explicit POST confirmation with pkce_ token_hash (zero browser code_verifier cookie)
    const verifyRes = await originalFetch(`${base}/api/auth/recovery/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token_hash: pkceTokenHash, type: 'recovery' }),
    })
    assert.equal(verifyRes.status, 200)
    assert.deepEqual(await verifyRes.json(), { verified: true })
    assert.equal(harness.state().verifyCalls, 2)

    const setCookies = verifyRes.headers.getSetCookie ? verifyRes.headers.getSetCookie() : [verifyRes.headers.get('set-cookie')].filter(Boolean)
    const recoveryCookieHeader = setCookies.find((c) => c.startsWith(`${RECOVERY_SESSION_COOKIE_KEY}=`))
    assert.ok(recoveryCookieHeader, 'HttpOnly recovery cookie must be set on verification response')
    assert.match(recoveryCookieHeader, /HttpOnly/i)
    assert.match(recoveryCookieHeader, /SameSite=Lax/i)
    assert.match(recoveryCookieHeader, /Path=\//i)
    const cookiePair = recoveryCookieHeader.split(';')[0]

    // 6. Reusing an already-consumed recovery link is rejected cleanly
    const replayRes = await originalFetch(`${base}/api/auth/recovery/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token_hash: pkceTokenHash, type: 'recovery' }),
    })
    assert.equal(replayRes.status, 401)

    // 7. Page refresh / React StrictMode idempotent session checks keep the recovery form active
    for (let i = 0; i < 2; i++) {
      const sessionRes = await originalFetch(`${base}/api/auth/recovery/session`, {
        headers: { Cookie: cookiePair },
      })
      assert.equal(sessionRes.status, 200)
      assert.deepEqual(await sessionRes.json(), { authenticated: true })
    }

    // 8. Arbitrary userId field in body is strictly rejected (400)
    const forgedIdRes = await originalFetch(`${base}/api/auth/recovery/update-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookiePair },
      body: JSON.stringify({ newPassword: 'Synthetic-Permanent-381', userId: 'victim-id' }),
    })
    assert.equal(forgedIdRes.status, 400)

    // 9. Password update calls updateUser({ password }) on verified cookie session (no Admin password shortcut)
    const firstUpdateRes = await originalFetch(`${base}/api/auth/recovery/update-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookiePair },
      body: JSON.stringify({ newPassword: 'Synthetic-Permanent-381' }),
    })
    assert.equal(firstUpdateRes.status, 200)
    const firstPayload = await firstUpdateRes.json()
    assert.equal(firstPayload.canRetrySync, true)
    assert.equal(harness.state().updatedPassword, 'Synthetic-Permanent-381')
    assert.equal(harness.state().adminPasswordWrites, 0)

    // Retry profile sync completes cleanly and clears recovery cookies
    const retryRes = await originalFetch(`${base}/api/auth/recovery/sync-status`, {
      method: 'POST',
      headers: { Cookie: cookiePair },
    })
    assert.equal(retryRes.status, 200)
    assert.equal((await retryRes.json()).success, true)
    assert.equal(harness.state().metadata.must_change_password, false)
    assert.equal(harness.state().metadata.pending_profile_sync, false)
    const clearedCookies = retryRes.headers.getSetCookie ? retryRes.headers.getSetCookie() : []
    assert.ok(clearedCookies.some((c) => c.startsWith(`${RECOVERY_SESSION_COOKIE_KEY}=`) && /Max-Age=0/i.test(c)))
  } finally {
    await app.close()
  }
})

test('ordinary authenticated sessions cannot invoke legacy complete-password-reset or update arbitrary accounts', async () => {
  const { supabase, state } = makeMockRecoveryHarness()
  const service = new AuthService(supabase, {}, logger, logger)
  await assert.rejects(
    service.completePasswordReset('ordinary-login-user', { newPassword: 'Synthetic-Password-381', token_hash: hexTokenHash }),
    (error) => error.getStatus() === 400,
  )
  assert.equal(state().adminPasswordWrites, 0)
})

test('SupabaseService.createRecoveryServerClient isolates recovery cookies and enforces HttpOnly + SameSite=Lax + Path=/', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
    const payload = Buffer.from(JSON.stringify({ sub: 'user-ssr-1', role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url')
    return Response.json({
      access_token: `${header}.${payload}.sig`,
      token_type: 'bearer',
      expires_in: 3600,
      refresh_token: 'refresh-ssr-1',
      user: { id: 'user-ssr-1', aud: 'authenticated', role: 'authenticated' },
    })
  })

  const config = {
    get(key) {
      if (key === 'SUPABASE_URL') return 'https://example.supabase.co'
      if (key === 'SUPABASE_ANON_KEY') return 'anon-test-key'
      if (key === 'SUPABASE_SERVICE_ROLE_KEY') return 'service-test-key'
      return undefined
    },
  }
  const headers = {}
  const setCookies = []
  const req = { headers: {} }
  const res = {
    setHeader(name, value) { headers[name.toLowerCase()] = value },
    getHeader(name) { return headers[name.toLowerCase()] },
    appendHeader(name, value) {
      if (name.toLowerCase() === 'set-cookie') setCookies.push(String(value))
    },
  }

  const service = new SupabaseService(config)
  const client = service.createRecoveryServerClient(req, res)
  const { data, error } = await client.auth.verifyOtp({ token_hash: pkceTokenHash, type: 'recovery' })
  assert.equal(error, null)
  assert.equal(data.user.id, 'user-ssr-1')
  assert.ok(setCookies.length >= 1, 'Expected @supabase/ssr to emit recovery Set-Cookie header')
  assert.ok(setCookies.every((c) => c.startsWith(`${RECOVERY_SESSION_COOKIE_KEY}`)))
  assert.ok(setCookies.every((c) => /HttpOnly/i.test(c) && /SameSite=Lax/i.test(c) && /Path=\//i.test(c)))
  assert.match(headers['cache-control'] || '', /no-store/)
})

