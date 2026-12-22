// Exercise the real production proxy against synthetic account states only.
const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { setTimeout: wait } = require('node:timers/promises')
const host = '127.0.0.1'
const backend = 'http://127.0.0.1:4376'
const origin = 'http://127.0.0.1:4377'
const api = createServer((req, res) => {
  const state = req.headers.authorization?.split(' ')[1]
  const unavailable = state === 'unavailable'
  res.writeHead(unavailable ? 503 : 200, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ role: 'student', must_change_password: state === 'password',
    consent: { accepted: state !== 'consent' }, profile_photo: { required: state === 'photo' },
    register_number: { required: state === 'number' } }))
})

async function browserSmoke() {
  const { chromium } = require('@playwright/test')
  const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'chrome' : undefined })
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' })
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    const failures = []
    page.on('pageerror', () => failures.push('page error'))
    await page.addInitScript(() => {
      window.policyErrors = []
      document.addEventListener('securitypolicyviolation', e => window.policyErrors.push([e.effectiveDirective, e.blockedURI, e.sourceFile, e.lineNumber, e.columnNumber]))
    })
    await page.goto(origin + '/login', { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: 'Show password' }).click()
    await page.getByRole('button', { name: 'Hide password' }).waitFor()
    assert.ok(await page.locator('html').getAttribute('data-theme'))
    assert.deepEqual(await page.evaluate(() => window.policyErrors), [])
    assert.deepEqual(failures, [])
    console.log('Login hydration, theme and browser CSP passed.')
  } finally { await browser.close() }
}

async function main() {
  api.listen(4376, host)
  await once(api, 'listening')
  const server = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'start', 'frontend',
    '--hostname', host, '--port', '4377'], { stdio: 'inherit', windowsHide: true,
    env: { ...process.env, BACKEND_URL: backend, FYIMP_LOOPBACK_TEST: '1' } })
  try {
    const get = (path, state) => fetch(origin + path, { redirect: 'manual', signal: AbortSignal.timeout(12000),
      headers: state ? { cookie: 'auth_token=' + state } : {} })
    for (let i = 0; i < 100; i++) {
      if (server.exitCode !== null) throw new Error('Web server exited')
      if (await get('/login').catch(() => null)) break
      await wait(250)
    }
    for (const [state, target] of [[null, '/login'], ['password', '/change-password'],
      ['consent', '/consent'], ['photo', '/profile-photo'], ['number', '/dashboard/student/register-number'],
      ['ready', '/dashboard/student']]) {
      const response = await get('/dashboard/hod', state)
      assert.equal(response.status, 307, 'unexpected routing for ' + state)
      assert.equal(new URL(response.headers.get('location'), origin).pathname, target)
    }
    assert.equal((await get('/dashboard/student', 'unavailable')).status, 503)
    const nonces = new Set()
    for (const path of ['/login', '/login', '/privacy-policy', '/dashboard/student']) {
      const res = await get(path, path.includes('dashboard') ? 'ready' : null)
      assert.equal(res.status, 200)
      const scripts = res.headers.get('content-security-policy')?.match(/script-src [^;]+/)?.[0]
      assert.ok(scripts)
      assert.doesNotMatch(scripts, /unsafe-inline|unsafe-eval/)
      const nonce = scripts.match(/'nonce-([^']+)'/)?.[1]
      assert.ok(nonce && !nonces.has(nonce))
      nonces.add(nonce)
      const html = await res.text()
      assert.ok(html.includes('id="portal-theme-init"'), 'missing theme bootstrap on ' + path)
      for (const [tag] of html.matchAll(/<script\b[^>]*>/gi)) {
        if (!tag.includes(' src=')) assert.ok(tag.includes('nonce="' + nonce + '"'), 'missing nonce on ' + tag)
      }
    }
    if (process.argv.includes('--browser')) await browserSmoke()
    console.log('Production redirects, outage handling, and per-request script nonces passed.')
  } finally { server.kill() }
}
main().catch(err => { console.error(err); process.exitCode = 1 }).finally(() => api.close())
