const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { validateBackendEnv } = require('../backend/dist/core/config/env.schema')
const { consolidateMinEnrollment } = require('../backend/dist/modules/allocation/min-enrollment')
const { registrationSlotState } = require('../frontend/src/core/registration-display.ts')

const root = path.resolve(__dirname, '..')

test('validateBackendEnv enforces required prod keys, paired Redis vars, and never leaks secret values', () => {
  assert.doesNotThrow(() => validateBackendEnv({ NODE_ENV: 'development' }))

  const secretKey = 'super-secret-value-never-print-12345'
  assert.throws(
    () => validateBackendEnv({
      NODE_ENV: 'production',
      SUPABASE_URL: 'http://insecure.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: secretKey,
      FRONTEND_URL: 'https://portal.example.com',
    }),
    (err) => {
      assert.match(err.message, /SUPABASE_ANON_KEY/)
      assert.match(err.message, /https:\/\//)
      assert.equal(err.message.includes(secretKey), false)
      return true
    },
  )

  assert.throws(
    () => validateBackendEnv({ NODE_ENV: 'development', TRUST_PROXY_HOPS: '9' }),
    /TRUST_PROXY_HOPS/,
  )

  assert.throws(
    () => validateBackendEnv({ NODE_ENV: 'development', UPSTASH_REDIS_REST_URL: 'https://redis.example.com' }),
    /configured together/,
  )

  assert.doesNotThrow(() => validateBackendEnv({
    NODE_ENV: 'production',
    SUPABASE_URL: 'https://project.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'svc',
    SUPABASE_ANON_KEY: 'anon',
    FRONTEND_URL: 'https://portal.example.com',
    UPSTASH_REDIS_REST_URL: 'https://redis.example.com',
    UPSTASH_REDIS_REST_TOKEN: 'tok',
    TRUST_PROXY_HOPS: '1',
    RUN_REVIEW_WORKER: 'true',
  }))
})

test('DB5: empty slot and below_min_enrollment cancelled slot stay distinguishable and unconfirmed', () => {
  const emptyState = registrationSlotState({
    allocationCompleted: true,
    submitted: true,
    windowOpen: false,
    persistedCourseId: null,
    fixed: false,
  })
  assert.equal(emptyState.confirmed, false)

  const courseMap = new Map([
    ['c-low', { id: 'c-low', course_code: 'SEC99', title: 'Small Course', semester: 4, seat_limit: 60, enforce_min_enrollment: true }],
  ])
  const slotMap = new Map(Array.from({ length: 8 }, (_, i) => [`slot_${i + 1}`, { resolved: i === 4, course_id: i === 4 ? 'c-low' : null }]))
  const res = consolidateMinEnrollment({
    runId: 'run-db5',
    courseMap,
    studentPreferences: [{
      student_id: 'stu-1',
      preference_id: 'pref-1',
      submitted_at: '2026-12-01T10:00:00Z',
      student_semester: 4,
      slots: [{ slot: 5, is_fixed: false, choices: [{ course_id: 'c-low', rank: 1 }] }],
    }],
    studentSlotState: new Map([['stu-1', slotMap]]),
    allocations: [{
      student_id: 'stu-1',
      preference_id: 'pref-1',
      slot_key: 'slot_5',
      course_id: 'c-low',
      metadata: { allocated_by: 'rank_1', run_id: 'run-db5', score: 0 },
    }],
    remainingElectiveSeats: new Map([['c-low', 59]]),
    existingCampusEnrollmentCounts: new Map(),
    existingStudentCourses: new Map(),
    nowIso: '2026-12-28T00:00:00Z',
  })

  const cancelledMeta = res.droppedUnallocated.get('stu-1:slot_5')?.metadata
  assert.ok(cancelledMeta)
  assert.equal(cancelledMeta.reason, 'below_min_enrollment')
  assert.equal(cancelledMeta.dropped_course_code, 'SEC99')
  assert.equal(res.droppedUnallocated.get('stu-1:slot_6'), undefined)
})

test('A3/D3/D4 cleanup invariants hold in workspace sources', () => {
  const clientSrc = fs.readFileSync(path.join(root, 'frontend/src/app/dashboard/student/StudentDashboardClient.tsx'), 'utf8')
  assert.doesNotMatch(clientSrc, /from ['"]\.\/page['"]/)
  assert.equal(fs.existsSync(path.join(root, 'frontend/src/core/supabase/client.ts')), false)

  const entrySrc = fs.readFileSync(path.join(root, 'frontend/src/core/security/dashboard-entry.ts'), 'utf8')
  assert.doesNotMatch(entrySrc, /saveDashboardEntry/)

  const dateSrc = fs.readFileSync(path.join(root, 'frontend/src/core/utils/dateTime.ts'), 'utf8')
  assert.doesNotMatch(dateSrc, /isRegistrationWindowOpen/)

  const frontendPkg = JSON.parse(fs.readFileSync(path.join(root, 'frontend/package.json'), 'utf8'))
  assert.equal(frontendPkg.dependencies['@supabase/supabase-js'], undefined)

  const backendPkg = JSON.parse(fs.readFileSync(path.join(root, 'backend/package.json'), 'utf8'))
  assert.equal(backendPkg.dependencies.papaparse, undefined)
  assert.equal(backendPkg.devDependencies['@types/papaparse'], undefined)
})
