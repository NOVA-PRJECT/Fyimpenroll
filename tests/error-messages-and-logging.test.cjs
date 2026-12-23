const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { stripTypeScriptTypes } = require('node:module')
const { HttpStatus } = require('@nestjs/common')
const { formatSafeError, getRetryAfterSeconds, formatRetryWait } = require('../backend/dist/core/logging/safe-error')
const { ReviewWorker } = require('../backend/dist/core/jobs/review-worker')
const { ServerLoggerService } = require('../backend/dist/core/logging/server-logger.service')
const { RateLimitGuard } = require('../backend/dist/core/security/rate-limit.guard')
const { AuthService } = require('../backend/dist/modules/auth/auth.service')
const { apiErrorMessage } = require('../frontend/src/core/api-error.ts')
const { requestRecoveryEmail } = require('../frontend/src/core/security/password-recovery.ts')

function loadPasswordChangeError() {
  const src = stripTypeScriptTypes(fs.readFileSync(path.resolve(__dirname, '../frontend/src/core/validation/passwordChangeErrors.ts'), 'utf8'))
    .replace("import { apiErrorMessage } from '../api-error'", 'const { apiErrorMessage } = deps')
    .replace('export function passwordChangeError', 'function passwordChangeError') + '\nmodule.exports = { passwordChangeError }'
  const mod = { exports: {} }
  vm.runInNewContext(src, { module: mod, exports: mod.exports, deps: { apiErrorMessage } })
  return mod.exports.passwordChangeError
}
const passwordChangeError = loadPasswordChangeError()

test('formatSafeError preserves diagnostic code/status and strips PII and secrets', () => {
  const err = Object.assign(
    new Error('RPC failed for student@example.com id=123e4567-e89b-12d3-a456-426614174000 Bearer abc.def_123 eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiJ9.sig https://host.test/api?apikey=secret123&foo=bar'),
    { code: 'PGRST301', status: 503 },
  )
  const formatted = formatSafeError(err)
  assert.match(formatted, /Error code=PGRST301 status=503:/)
  assert.doesNotMatch(formatted, /student@example\.com|123e4567|abc\.def_123|eyJhbGciOi|secret123/)
  assert.match(formatted, /\[email\]/)
  assert.match(formatted, /\[id\]/)
  assert.match(formatted, /Bearer \[redacted\]/)
  assert.match(formatted, /\[jwt\]/)
  assert.match(formatted, /\?\[redacted\]/)
  assert.ok(formatted.length <= 320)
})

test('getRetryAfterSeconds and formatRetryWait format readable cooldowns', () => {
  const now = 1_000_000
  assert.equal(getRetryAfterSeconds(now + 44_100, now), 45)
  assert.equal(getRetryAfterSeconds(now - 100, now), 1)
  assert.equal(formatRetryWait(1), '1 second')
  assert.equal(formatRetryWait(45), '45 seconds')
  assert.equal(formatRetryWait(60), '1 minute')
  assert.equal(formatRetryWait(61), '2 minutes')
})

test('ReviewWorker logs operation name and safe error details instead of a vague string', async () => {
  const worker = new ReviewWorker({
    admin: {
      rpc: async name => ({ data: null, error: { code: '57014', message: `timeout on ${name} for student@example.com` } }),
    },
  }, {})
  const logs = []
  worker.logger = {
    error: msg => logs.push(msg),
    warn: msg => logs.push(msg),
    log: () => {},
  }
  const timer = setTimeout(() => worker.stop(), 50)
  try {
    await worker.run()
  } finally {
    clearTimeout(timer)
  }
  assert.ok(logs.some(m => m.includes('expensiveWork') && m.includes('code=57014') && m.includes('[email]')))
  assert.ok(logs.some(m => m.includes('cleanupAccounts') && m.includes('code=57014') && m.includes('[email]')))
  assert.ok(logs.every(m => !m.includes('student@example.com')))
})

test('ServerLoggerService stores safe redacted error diagnostics without stack or user_id', async () => {
  const inserts = []
  const logger = new ServerLoggerService({
    admin: { from: () => ({ insert: async row => { inserts.push(row); return { error: null } } }) },
  })
  logger.logger = { error: () => {}, warn: () => {}, log: () => {} }
  await logger.logServerError('/api/students/123e4567-e89b-12d3-a456-426614174000?token=secret', Object.assign(new Error('DB down for user@example.com'), { code: 'ECONNRESET' }), { method: 'GET' })
  assert.equal(inserts.length, 1)
  assert.equal(inserts[0].route, '/api/students/:id')
  assert.equal(inserts[0].error_stack, null)
  assert.equal(inserts[0].user_id, null)
  assert.match(inserts[0].error_message, /code=ECONNRESET/)
  assert.doesNotMatch(inserts[0].error_message, /user@example\.com/)
})

test('AuthService.login distinguishes IP and email 429 errors with codes and wait times', async () => {
  const now = Date.now()
  const makeService = (ipResult, emailResult) => new AuthService(
    { createAuthClient: () => assert.fail('must not call auth when rate-limited') },
    {
      loginLimiter: 'ip',
      emailLoginLimiter: 'email',
      checkLimit: async limiter => limiter === 'ip' ? ipResult : emailResult,
    },
    {},
    {},
  )

  await assert.rejects(
    makeService({ success: false, reset: now + 120_000 }, { success: true, reset: now + 120_000 }).login('a@example.com', 'pw', '1.2.3.4'),
    err => {
      assert.equal(err.getStatus(), HttpStatus.TOO_MANY_REQUESTS)
      const body = err.getResponse()
      assert.equal(body.code, 'LOGIN_IP_RATE_LIMITED')
      assert.equal(body.scope, 'ip')
      assert.ok(body.retryAfterSeconds >= 119 && body.retryAfterSeconds <= 121)
      assert.match(body.message, /network or device/i)
      assert.match(body.message, /minute/i)
      return true
    },
  )

  await assert.rejects(
    makeService({ success: true, reset: now + 60_000 }, { success: false, reset: now + 30_000 }).login('a@example.com', 'pw', '1.2.3.4'),
    err => {
      assert.equal(err.getStatus(), HttpStatus.TOO_MANY_REQUESTS)
      const body = err.getResponse()
      assert.equal(body.code, 'LOGIN_EMAIL_RATE_LIMITED')
      assert.equal(body.scope, 'account')
      assert.ok(body.retryAfterSeconds >= 29 && body.retryAfterSeconds <= 31)
      assert.match(body.message, /email account/i)
      assert.match(body.message, /second/i)
      return true
    },
  )
})

test('RateLimitGuard sets Retry-After header and returns action-specific 429 message', async () => {
  const headers = {}
  const guard = new RateLimitGuard(
    { getAllAndOverride: () => 'password_change' },
    {
      passwordChangeLimiter: 'pw',
      checkLimit: async () => ({ success: false, reset: Date.now() + 90_000 }),
    },
  )
  const ctx = {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({
      getRequest: () => ({ user: { userId: 'u1' }, ip: '1.2.3.4' }),
      getResponse: () => ({ setHeader: (k, v) => { headers[k] = v } }),
    }),
  }
  await assert.rejects(guard.canActivate(ctx), err => {
    assert.equal(err.getStatus(), HttpStatus.TOO_MANY_REQUESTS)
    const body = err.getResponse()
    assert.equal(body.code, 'RATE_LIMITED')
    assert.equal(body.scope, 'password_change')
    assert.match(body.message, /password update or reset/i)
    assert.match(body.message, /2 minutes/i)
    assert.equal(headers['Retry-After'], String(body.retryAfterSeconds))
    return true
  })
})

test('frontend error helpers preserve specific backend 429 messages and Retry-After', async () => {
  const specific = 'Too many password update or reset attempts. Please try again in 2 minutes.'
  assert.equal(passwordChangeError({ message: specific }, 429).message, specific)
  assert.equal(apiErrorMessage({ message: specific }, 'Fallback', 429), specific)
  assert.match(apiErrorMessage({}, 'Fallback', 429), /Too many requests/i)
  await assert.rejects(
    requestRecoveryEmail('user@example.com', async () => new Response(JSON.stringify({}), { status: 429, headers: { 'Retry-After': '45' } })),
    /45 seconds/,
  )
  await assert.rejects(
    requestRecoveryEmail('user@example.com', async () => new Response(JSON.stringify({ message: specific }), { status: 429 })),
    err => err.message === specific,
  )
})
