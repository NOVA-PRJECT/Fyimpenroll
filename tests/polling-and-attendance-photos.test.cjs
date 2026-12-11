const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
require('reflect-metadata')

const { ProfilePhotoService } = require('../backend/dist/modules/student/profile-photo.service')
const { PeriodAttendanceService } = require('../backend/dist/modules/period-attendance/period-attendance.service')

function loadMobileQueryClient() {
  const filename = path.resolve(__dirname, '../mobile/src/lib/query-client.ts')
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const exports = {}
  vm.runInNewContext(compiled, {
    exports,
    module: { exports },
    require: (id) => require(id),
  }, { filename })
  return exports
}

test('mobile queryClient removes global 60s polling while preserving staleTime and reconnect/focus', () => {
  const { queryClient } = loadMobileQueryClient()
  const qDefaults = queryClient.getDefaultOptions().queries
  assert.equal(qDefaults.refetchInterval, false)
  assert.equal(qDefaults.refetchIntervalInBackground, undefined)
  assert.equal(qDefaults.staleTime, 60000)
  assert.equal(qDefaults.gcTime, 1800000)
  assert.equal(qDefaults.retry, false)
  assert.equal(qDefaults.refetchOnReconnect, true)
  assert.equal(qDefaults.refetchOnWindowFocus, true)
})

test('PeriodAttendanceService requires ProfilePhotoService DI and batch-signs valid slot-marks photos without exposing raw paths', async () => {
  const paramTypes = Reflect.getMetadata('design:paramtypes', PeriodAttendanceService)
  assert.ok(Array.isArray(paramTypes))
  assert.equal(paramTypes[2], ProfilePhotoService, 'ProfilePhotoService must be a required injected dependency')

  const studentA = '11111111-1111-4111-8111-111111111111'
  const studentB = '22222222-2222-4222-8222-222222222222'
  const studentC = '33333333-3333-4333-8333-333333333333'
  const validPathA = `${studentA}/profile-abcd1234.jpg`
  const invalidPathC = `${studentA}/profile-hijacked.jpg` // belongs to wrong user!

  let batchCalls = 0
  let singleCalls = 0
  let batchSignedPaths = null
  let failBatch = false
  let rosterSelectCols = null

  const slotEntry = {
    id: 'slot-1',
    course_id: 'course-1',
    campus_id: 'camp-1',
    teacher_id: 'teacher-1',
    academic_year: '2026-27',
    semester: 4,
    session_type: 'theory',
    is_lab_block: false,
    status: 'published',
    courses: { id: 'course-1', course_code: 'IT401', title: 'Networks', semester: 4 },
    time_slots: { day_of_week: 1, period_number: 1, start_time: '09:30', end_time: '10:30' },
  }

  const supabaseMock = {
    admin: {
      from: (table) => {
        let fromOffset = 0
        const q = {
          select: (cols) => {
            if (table === 'students') rosterSelectCols = cols
            return q
          },
          eq: () => q,
          in: () => q,
          or: () => q,
          order: () => q,
          range: (a) => { fromOffset = a; return q },
          maybeSingle: async () => {
            if (table === 'current_timetable_entries' || table === 'timetable_entries') return { data: slotEntry, error: null }
            if (table === 'period_attendance_sessions') return { data: { revision: 2, revision_token: 'rev-2', last_marked_at: '2026-12-08T10:00:00Z', marked_by: 'teacher-1' }, error: null }
            if (table === 'faculty_profiles') return { data: { id: 'teacher-1', campus_id: 'camp-1' }, error: null }
            return { data: null, error: null }
          },
          then: (resolve) => {
            if (table === 'current_student_registrations') {
              return Promise.resolve({
                data: fromOffset ? [] : [
                  { student_id: studentA, campus_id: 'camp-1' },
                  { student_id: studentB, campus_id: 'camp-1' },
                  { student_id: studentC, campus_id: 'camp-1' },
                ],
                error: null,
              }).then(resolve)
            }
            if (table === 'students') {
              return Promise.resolve({
                data: [
                  { id: studentA, full_name: 'Alice IT', cap_application_number: 'CAP101', current_semester: 4, campus_id: 'camp-1', profile_photo_path: validPathA },
                  { id: studentB, full_name: 'Bala PES', cap_application_number: 'CAP102', current_semester: 4, campus_id: 'camp-1', profile_photo_path: null },
                  { id: studentC, full_name: 'Chitra Tampered', cap_application_number: 'CAP103', current_semester: 4, campus_id: 'camp-1', profile_photo_path: invalidPathC },
                ],
                error: null,
              }).then(resolve)
            }
            if (table === 'period_attendance') {
              return Promise.resolve({
                data: fromOffset ? [] : [
                  { student_id: studentA, status: 'present', marked_at: '2026-12-08T10:00:00Z', marked_by: 'teacher-1' },
                  { student_id: studentB, status: 'absent', marked_at: '2026-12-08T10:00:00Z', marked_by: 'teacher-1' },
                ],
                error: null,
              }).then(resolve)
            }
            return Promise.resolve({ data: [], error: null }).then(resolve)
          },
        }
        return q
      },
    },
    storage: {
      from: (bucket) => {
        assert.equal(bucket, 'profile-photos')
        return {
          createSignedUrl: async () => { singleCalls++; return { data: { signedUrl: 'https://n-plus-1-forbidden' }, error: null } },
          createSignedUrls: async (paths, ttl) => {
            batchCalls++
            assert.equal(ttl, 300)
            batchSignedPaths = paths
            if (failBatch) return { data: null, error: { message: 'storage temporary failure' } }
            return {
              data: paths.map(p => ({ path: p, signedUrl: `https://signed.example/${p}?token=ok`, error: null })),
              error: null,
            }
          },
        }
      },
    },
  }

  const photoSvc = new ProfilePhotoService(supabaseMock, { deleteOrEnqueue: async () => {} }, { log: async () => {} })
  const attendanceSvc = new PeriodAttendanceService(supabaseMock, { log: async () => {} }, photoSvc)
  // Stub class assignment check to isolate slot-marks photo enrichment
  attendanceSvc.assertClassDeliveryAuthority = async () => {}
  // Monday date matching day_of_week: 1
  const mondayDate = '2026-12-07'

  const res = await attendanceSvc.getSlotMarks(
    { userId: 'teacher-1', role: 'teacher', campus_id: 'camp-1', email: 't@test' },
    'slot-1',
    mondayDate,
  )

  assert.equal(batchCalls, 1, 'must use a single batch createSignedUrls call')
  assert.equal(singleCalls, 0, 'must not fall back to N+1 per-student createSignedUrl calls')
  assert.deepEqual(batchSignedPaths, [validPathA], 'only valid owned path may be sent to Storage')

  assert.equal(res.students.length, 3)
  const a = res.students.find(s => s.id === studentA)
  const b = res.students.find(s => s.id === studentB)
  const c = res.students.find(s => s.id === studentC)
  assert.equal(a.photoUrl, `https://signed.example/${validPathA}?token=ok`)
  assert.equal(b.photoUrl, null)
  assert.equal(c.photoUrl, null, 'cross-user / invalid path must resolve to null')

  for (const s of res.students) {
    assert.equal('profile_photo_path' in s, false, 'raw storage path must never be returned to client')
  }
  assert.equal(a.status, 'present')
  assert.equal(b.status, 'absent')
  assert.equal(c.status, 'unmarked')
  assert.equal(res.revision, 2)

  // Signed URL batch failure must never break attendance roster loading
  failBatch = true
  const degraded = await attendanceSvc.getSlotMarks(
    { userId: 'teacher-1', role: 'teacher', campus_id: 'camp-1', email: 't@test' },
    'slot-1',
    mondayDate,
  )
  assert.equal(degraded.students.length, 3)
  assert.ok(degraded.students.every(s => s.photoUrl === null))
  assert.equal(degraded.students.find(s => s.id === studentB).status, 'absent')

  // Shared getEnrolledRoster() default call does not select profile_photo_path
  await attendanceSvc.getEnrolledRoster('course-1', '2026-27', 'camp-1', 4)
  assert.equal(rosterSelectCols.includes('profile_photo_path'), false)
})
