const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

function loadTypeScript(filename) {
  const exports = {}
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  vm.runInNewContext(source, {
    exports, URL, AbortSignal, process,
    fetch: (...args) => globalThis.fetch(...args),
    require: name => name.startsWith('.')
      ? loadTypeScript(path.resolve(path.dirname(filename), name + '.ts'))
      : require(name),
  }, { filename })
  return exports
}

const { getStudentInitials } = loadTypeScript(path.resolve(__dirname, '../src/core/profile-photo.ts'))

function runDataProviderHarness({ pathname = '/dashboard/student', initialScope = 'session', initialDataScope, revalidateSpy, reloadSpy, replaceSpy, clearCacheSpy, bindScopeSpy, fetchImpl }) {
  const filename = path.resolve(__dirname, '../src/components/DataProvider.tsx')
  const source = fs.readFileSync(filename, 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText

  const windowTarget = new EventTarget()
  const docTarget = new EventTarget()
  docTarget.visibilityState = 'visible'
  docTarget.documentElement = { style: {} }
  windowTarget.location = {
    pathname,
    reload: reloadSpy || (() => {}),
    replace: replaceSpy || (() => {}),
  }

  let currentPathname = pathname
  let currentScope = initialScope
  let effectCleanup = null
  const stateValues = []
  const refValues = []
  let hookIdx = 0
  let refIdx = 0
  let intervalCalls = 0
  let broadcastCb = null
  let lastEffectDeps = null

  const ReactMock = {
    useState: (init) => {
      const idx = hookIdx++
      if (!(idx in stateValues)) stateValues[idx] = init
      return [stateValues[idx], (v) => { stateValues[idx] = typeof v === 'function' ? v(stateValues[idx]) : v }]
    },
    useRef: (init) => {
      const idx = refIdx++
      if (!(idx in refValues)) refValues[idx] = { current: init }
      return refValues[idx]
    },
    useEffect: (fn, deps) => {
      const changedDeps = !lastEffectDeps || !deps || deps.length !== lastEffectDeps.length || deps.some((d, i) => d !== lastEffectDeps[i])
      if (changedDeps) {
        effectCleanup?.()
        lastEffectDeps = deps
        effectCleanup = fn()
      }
    },
  }

  const exports = {}
  const ctx = {
    exports,
    module: { exports },
    window: windowTarget,
    document: docTarget,
    Date,
    Event,
    CustomEvent,
    fetch: fetchImpl,
    setInterval: () => { intervalCalls++; return 1 },
    clearInterval: () => {},
    require: (id) => {
      if (id === 'react') return ReactMock
      if (id === 'react/jsx-runtime') return { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) }
      if (id === 'next/navigation') return { usePathname: () => currentPathname }
      if (id === '@tanstack/react-query') return { QueryClientProvider: ({ children }) => children }
      if (id === '@/core/data-cache') {
        return {
          bindDataScope: (s) => { currentScope = s; bindScopeSpy?.(s) },
          cachedDataFetch: async () => new Response('{}'),
          clearDataCache: () => { currentScope = 'session'; clearCacheSpy?.() },
          currentDataScope: () => currentScope,
          dataClient: {},
          revalidateVisibleData: async () => { await revalidateSpy?.() },
        }
      }
      if (id === '@/core/security/refresh-coordinator') {
        return {
          installGlobalFetchInterceptor: () => {},
          invalidateRefreshSession: () => {},
          registerDataTransport: () => {},
        }
      }
      if (id === '@/core/security/session-identity') {
        return {
          installSessionBroadcast: (cb) => { broadcastCb = cb; return () => { broadcastCb = null } },
        }
      }
      throw new Error(`Unexpected require in DataProvider harness: ${id}`)
    },
  }

  vm.runInNewContext(compiled, ctx, { filename })
  const DataProvider = ctx.module.exports.default
  let tree = DataProvider({ children: 'child-content', initialDataScope })

  return {
    windowTarget,
    docTarget,
    getIntervalCalls: () => intervalCalls,
    triggerBroadcast: () => broadcastCb?.(),
    render: (nextPathname = currentPathname) => {
      currentPathname = nextPathname
      windowTarget.location.pathname = nextPathname
      hookIdx = 0
      refIdx = 0
      tree = DataProvider({ children: 'child-content', initialDataScope })
      return tree
    },
    clearSession: () => {
      currentScope = 'session'
      windowTarget.dispatchEvent(new Event('fyimp:session-cleared'))
    },
    isChildrenRendered: () => JSON.stringify(tree).includes('child-content'),
    cleanup: () => effectCleanup?.(),
  }
}

test('DataProvider removes 60s and focus/visibility polling while preserving initial, broadcast, and online reconnect verification', async () => {
  let fetchCount = 0
  let revalidateCount = 0
  let statusCode = 200
  let reloadCount = 0
  let replaceUrl = null
  let clearCount = 0

  const harness = runDataProviderHarness({
    revalidateSpy: () => { revalidateCount++ },
    reloadSpy: () => { reloadCount++ },
    replaceSpy: (url) => { replaceUrl = url },
    clearCacheSpy: () => { clearCount++ },
    fetchImpl: async (url) => {
      assert.equal(url, '/api/auth/session')
      fetchCount++
      if (statusCode !== 200) return new Response('{}', { status: statusCode })
      return new Response(JSON.stringify({ dataScope: 'user-A' }), { status: 200 })
    },
  })

  // 1. No unconditional 60s interval timer registered
  assert.equal(harness.getIntervalCalls(), 0, 'DataProvider must not register a 60s setInterval')

  // Initial protected-route verification runs once
  await new Promise(r => setTimeout(r, 20))
  assert.equal(fetchCount, 1, 'initial protected-route verification must run once')
  assert.equal(revalidateCount, 0, 'initial verification must not trigger redundant revalidateVisibleData')

  // 2. Repeated tab visibility and focus changes produce ZERO additional /api/auth/session requests
  for (let i = 0; i < 5; i++) {
    harness.docTarget.visibilityState = 'hidden'
    harness.docTarget.dispatchEvent(new Event('visibilitychange'))
    harness.docTarget.visibilityState = 'visible'
    harness.docTarget.dispatchEvent(new Event('visibilitychange'))
    harness.windowTarget.dispatchEvent(new Event('focus'))
  }
  await new Promise(r => setTimeout(r, 20))
  assert.equal(fetchCount, 1, 'repeated focus/visibilitychange events must produce zero additional /api/auth/session requests')
  assert.equal(revalidateCount, 0)

  // 3. Online reconnect while hidden triggers independent data revalidation upon returning visible WITHOUT calling /api/auth/session
  harness.docTarget.visibilityState = 'hidden'
  harness.windowTarget.dispatchEvent(new Event('online'))
  await new Promise(r => setTimeout(r, 15))
  assert.equal(fetchCount, 1, 'hidden online event must not call /api/auth/session')
  harness.docTarget.visibilityState = 'visible'
  harness.docTarget.dispatchEvent(new Event('visibilitychange'))
  await new Promise(r => setTimeout(r, 15))
  assert.equal(fetchCount, 1, 'visibility return after hidden online must revalidate data without calling /api/auth/session')
  assert.equal(revalidateCount, 1, 'deferred reconnect data revalidation must still run')

  // 4. Online reconnect while visible verifies session and revalidates visible data
  harness.windowTarget.dispatchEvent(new Event('online'))
  await new Promise(r => setTimeout(r, 20))
  assert.equal(fetchCount, 2, 'visible online reconnect verifies /api/auth/session')
  assert.equal(revalidateCount, 2, 'visible online reconnect calls revalidateVisibleData')

  // 5. Identity change & session broadcast reload protected page cleanly
  harness.triggerBroadcast()
  assert.equal(reloadCount, 1)
  assert.ok(clearCount >= 1)

  // 6. 401 on reconnect redirects to /login and clears cache
  statusCode = 401
  harness.windowTarget.dispatchEvent(new Event('online'))
  await new Promise(r => setTimeout(r, 20))
  assert.equal(replaceUrl, '/login')

  harness.cleanup()
})

test('DataProvider avoids redundant /api/auth/session calls on protected navigation while re-verifying after session clear', async () => {
  let fetchCount = 0
  let currentIdentity = 'user-A'
  const harness = runDataProviderHarness({
    pathname: '/dashboard/student',
    fetchImpl: async () => {
      fetchCount++
      return new Response(JSON.stringify({ dataScope: currentIdentity }), { status: 200 })
    },
  })

  // Before initial session verification finishes, protected children are withheld
  assert.equal(harness.isChildrenRendered(), false)
  await new Promise(r => setTimeout(r, 20))
  assert.equal(fetchCount, 1)
  harness.render('/dashboard/student')
  assert.equal(harness.isChildrenRendered(), true)

  // Client-side navigation across protected routes skips /api/auth/session and renders immediately
  harness.render('/dashboard/student/courses')
  assert.equal(harness.isChildrenRendered(), true)
  harness.render('/dashboard/student/timetable')
  assert.equal(harness.isChildrenRendered(), true)
  await new Promise(r => setTimeout(r, 20))
  assert.equal(fetchCount, 1, 'protected route navigation must not re-fetch /api/auth/session')

  // After logout / session clear, re-entering a protected route verifies the new session
  harness.clearSession()
  currentIdentity = 'user-B'
  harness.render('/login')
  assert.equal(harness.isChildrenRendered(), true, 'public routes render without waiting on session')
  harness.render('/dashboard/hod')
  assert.equal(harness.isChildrenRendered(), false, 'must wait for new session verification after session clear')
  await new Promise(r => setTimeout(r, 20))
  assert.equal(fetchCount, 2)
  harness.render('/dashboard/hod')
  assert.equal(harness.isChildrenRendered(), true)

  harness.cleanup()
})

test('getStudentInitials formats student names cleanly for fallback avatars', () => {
  assert.equal(getStudentInitials('Muhammed Zayyan'), 'MZ')
  assert.equal(getStudentInitials('Asha'), 'A')
  assert.equal(getStudentInitials('  Fathima  Noor  Khan '), 'FK')
  assert.equal(getStudentInitials(''), '?')
  assert.equal(getStudentInitials(null), '?')
})

test('DataProvider trusts SSR initialDataScope once without double-fetching /api/auth/session and re-verifies after session clear', async () => {
  let fetchCount = 0
  let reloadCount = 0
  let revalidateCount = 0
  const bound = []

  const harness = runDataProviderHarness({
    pathname: '/dashboard/student',
    initialDataScope: 'ssr-scope-A',
    bindScopeSpy: (s) => bound.push(s),
    reloadSpy: () => { reloadCount++ },
    revalidateSpy: () => { revalidateCount++ },
    fetchImpl: async () => {
      fetchCount++
      return new Response(JSON.stringify({ dataScope: 'ssr-scope-B' }), { status: 200 })
    },
  })

  // Renders immediately on frame 1 with zero initial /api/auth/session fetch
  assert.equal(harness.isChildrenRendered(), true)
  assert.deepEqual(bound, ['ssr-scope-A'])
  await new Promise(r => setTimeout(r, 20))
  assert.equal(fetchCount, 0, 'SSR-verified initialDataScope must skip redundant /api/auth/session fetch')

  // Online reconnect still verifies and revalidates visible data
  harness.windowTarget.dispatchEvent(new Event('online'))
  await new Promise(r => setTimeout(r, 20))
  assert.equal(fetchCount, 1)
  assert.equal(reloadCount, 1, 'identity mismatch on reconnect must reload')
  assert.equal(revalidateCount, 0)

  // After logout / session clear, initialDataScope is NEVER reused
  harness.clearSession()
  harness.render('/login')
  assert.equal(harness.isChildrenRendered(), true)
  harness.render('/dashboard/hod')
  assert.equal(harness.isChildrenRendered(), false, 'must re-verify after session clear instead of reusing SSR prop')
  await new Promise(r => setTimeout(r, 20))
  assert.equal(fetchCount, 2)
  harness.render('/dashboard/hod')
  assert.equal(harness.isChildrenRendered(), true)

  harness.cleanup()
})
