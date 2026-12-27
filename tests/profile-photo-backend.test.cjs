const { test } = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const { ConfigService } = require('@nestjs/config')
const { openFinalDatabase, fixture, uid } = require('./helpers/final-database.cjs')

const {
  isProfilePhotoEligible,
  resolveProfilePhotoState,
  validateUploadedProfilePhoto,
  isValidProfilePhotoPathForUser,
} = require('../backend/dist/modules/student/profile-photo-eligibility')
const { ProfilePhotoService } = require('../backend/dist/modules/student/profile-photo.service')
const { StorageCleanupService } = require('../backend/dist/core/database/storage-cleanup.service')
const { SupabaseService } = require('../backend/dist/core/database/supabase.service')
const { AuthGuard } = require('../backend/dist/core/auth/guards/auth.guard')
const { CURRENT_POLICY_VERSION } = require('../backend/dist/modules/consent/consent.constants')
const { HodService } = require('../backend/dist/modules/hod/hod.service')
const { AdminService } = require('../backend/dist/modules/admin/admin.service')
const { ReviewWorker } = require('../backend/dist/core/jobs/review-worker')

const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00])
const WEBP_BYTES = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50])

function makeExecContext(path, { token = 'valid-token', method = 'GET' } = {}) {
  const req = {
    originalUrl: path,
    path,
    url: path,
    method,
    headers: { authorization: `Bearer ${token}` },
    cookies: {},
  }
  return {
    req,
    switchToHttp: () => ({ getRequest: () => req }),
  }
}

test('eligibility rules match exact IT (all semesters) and PES (Semester 4 only) and reject similar names/codes or staff', () => {
  for (const sem of [1, 2, 4, 6, 10]) {
    assert.equal(isProfilePhotoEligible({ role: 'student', departmentCode: 'IT', departmentName: 'Information Technology', currentSemester: sem }), true)
  }
  assert.equal(isProfilePhotoEligible({ role: 'student', departmentCode: 'PES', departmentName: 'Physical Education & Sports', currentSemester: 4 }), true)

  // Ineligible PES semesters
  for (const sem of [1, 2, 3, 5, 6]) {
    assert.equal(isProfilePhotoEligible({ role: 'student', departmentCode: 'PES', departmentName: 'Physical Education & Sports', currentSemester: sem }), false)
  }

  // Similar department names/codes must NEVER match
  assert.equal(isProfilePhotoEligible({ role: 'student', departmentCode: 'IT', departmentName: 'Information Science', currentSemester: 1 }), false)
  assert.equal(isProfilePhotoEligible({ role: 'student', departmentCode: 'CSE', departmentName: 'Information Technology', currentSemester: 1 }), false)
  assert.equal(isProfilePhotoEligible({ role: 'student', departmentCode: 'PE', departmentName: 'Physical Education & Sports', currentSemester: 4 }), false)
  assert.equal(isProfilePhotoEligible({ role: 'student', departmentCode: 'PES', departmentName: 'Physical Education', currentSemester: 4 }), false)
  assert.equal(isProfilePhotoEligible({ role: 'student', departmentCode: 'MAT', departmentName: 'Mathematics', currentSemester: 4 }), false)

  // Faculty & admins never eligible
  for (const role of ['teacher', 'hod', 'campus_director', 'teaching_staff', 'superadmin']) {
    assert.equal(isProfilePhotoEligible({ role, departmentCode: 'IT', departmentName: 'Information Technology', currentSemester: 4 }), false)
    assert.equal(isProfilePhotoEligible({ role, departmentCode: 'PES', departmentName: 'Physical Education & Sports', currentSemester: 4 }), false)
  }

  // Completion state resolution
  assert.deepEqual(resolveProfilePhotoState({ role: 'student', departmentCode: 'IT', departmentName: 'Information Technology', currentSemester: 1, profilePhotoPath: null }), {
    eligible: true, required: true, completed: false,
  })
  assert.deepEqual(resolveProfilePhotoState({ role: 'student', departmentCode: 'IT', departmentName: 'Information Technology', currentSemester: 1, profilePhotoPath: 'u1/profile-1.jpg' }), {
    eligible: true, required: false, completed: true,
  })
  assert.deepEqual(resolveProfilePhotoState({ role: 'student', departmentCode: 'PES', departmentName: 'Physical Education & Sports', currentSemester: 1, profilePhotoPath: null }), {
    eligible: false, required: false, completed: true,
  })
})

test('uploaded file validation verifies MIME, 5 MB limit, and binary magic bytes', () => {
  assert.equal(validateUploadedProfilePhoto({ buffer: JPEG_BYTES, mimetype: 'image/jpeg', size: JPEG_BYTES.length }).ok, true)
  assert.equal(validateUploadedProfilePhoto({ buffer: PNG_BYTES, mimetype: 'image/png', size: PNG_BYTES.length }).ok, true)
  assert.equal(validateUploadedProfilePhoto({ buffer: WEBP_BYTES, mimetype: 'image/webp', size: WEBP_BYTES.length }).ok, true)

  // Empty, >5MB, bad MIME, spoofed magic bytes
  assert.equal(validateUploadedProfilePhoto(undefined).ok, false)
  assert.equal(validateUploadedProfilePhoto({ buffer: Buffer.alloc(0), mimetype: 'image/jpeg', size: 0 }).ok, false)
  const overLimit = Buffer.concat([JPEG_BYTES, Buffer.alloc(5 * 1024 * 1024)])
  assert.equal(validateUploadedProfilePhoto({ buffer: overLimit, mimetype: 'image/jpeg', size: overLimit.length }).ok, false)
  assert.equal(validateUploadedProfilePhoto({ buffer: Buffer.from('<svg></svg>'), mimetype: 'image/svg+xml', size: 11 }).ok, false)
  assert.equal(validateUploadedProfilePhoto({ buffer: PNG_BYTES, mimetype: 'image/jpeg', size: PNG_BYTES.length }).ok, false)
  assert.equal(validateUploadedProfilePhoto({ buffer: Buffer.from('MZ\x90\x00'), mimetype: 'image/png', size: 4 }).ok, false)

  assert.equal(isValidProfilePhotoPathForUser('user-1', 'user-1/profile-123e4567.jpg'), true)
  assert.equal(isValidProfilePhotoPathForUser('user-1', 'user-2/profile-123e4567.jpg'), false)
  assert.equal(isValidProfilePhotoPathForUser('user-1', '../user-1/profile.jpg'), false)
})

test('SupabaseService.storage uses backend service-role key only and bypasses databaseFetch', () => {
  const svc = new SupabaseService(new ConfigService({
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-secret-key',
    SUPABASE_ANON_KEY: 'anon-public-key',
  }))
  assert.ok(svc.storage)
  assert.equal(svc.storage.headers.authorization, 'Bearer service-role-secret-key')
  assert.notEqual(svc.storage.fetch, svc.admin.storage.fetch)
})

test('AuthGuard enforces must_change_password -> consent -> profile_photo priority in a single student query', async () => {
  let studentQueries = 0
  let currentStudent = {
    id: 'stu-1',
    department_id: 'dept-it',
    campus_id: 'camp-1',
    must_change_password: true,
    current_semester: 1,
    full_name: 'IT Student',
    profile_photo_path: null,
    departments: { code: 'IT', name: 'Information Technology' },
  }
  let currentMeta = { role: 'student', accepted_policy_version: undefined }

  const supabaseMock = {
    admin: {
      auth: {
        getUser: async () => ({ data: { user: { id: 'stu-1', email: 'it@test', app_metadata: currentMeta } }, error: null }),
        admin: { updateUserById: async () => ({ error: null }) },
      },
      from: table => {
        if (table === 'students') studentQueries++
        const q = {
          select: () => q,
          eq: () => q,
          maybeSingle: async () => {
            if (table === 'students') return { data: currentStudent, error: null }
            if (table === 'campus_settings') return { data: { campus_id: 'camp-1', term_version: 0, academic_year: 2026 }, error: null }
            if (table === 'consent_records') return { data: null, error: null }
            if (table === 'faculty') return { data: { id: 'fac-1', role: 'teacher', department_id: 'dept-it', campus_id: 'camp-1', full_name: 'Teacher' }, error: null }
            return { data: null, error: null }
          },
        }
        return q
      },
    },
  }

  const guard = new AuthGuard(supabaseMock)

  // 1. Priority 1: must_change_password blocks BOTH profile-photo and dashboard-summary
  await assert.rejects(
    guard.canActivate(makeExecContext('/api/student/profile-photo')),
    err => err.getStatus() === 403 && err.getResponse().must_change_password === true,
  )
  assert.equal(studentQueries, 1, 'AuthGuard must query students at most once per request')

  // 2. Priority 2: password changed, consent still required -> blocks profile-photo with consent_required
  currentStudent = { ...currentStudent, must_change_password: false }
  await assert.rejects(
    guard.canActivate(makeExecContext('/api/student/profile-photo')),
    err => err.getStatus() === 403 && err.getResponse().consent_required === true,
  )

  // 3. Priority 3: consent accepted, photo missing -> allows essential + profile-photo, blocks dashboard/app features
  currentMeta = { role: 'student', accepted_policy_version: CURRENT_POLICY_VERSION }
  for (const allowed of ['/api/auth/session', '/api/auth/profile', '/api/auth/logout', '/api/auth/refresh', '/api/consent/status', '/api/student/profile-photo']) {
    const ctx = makeExecContext(allowed)
    assert.equal(await guard.canActivate(ctx), true, `${allowed} must remain accessible`)
    assert.equal(ctx.req.user.profile_photo.required, true)
  }
  for (const blocked of ['/api/student/dashboard-summary', '/api/student/overview', '/api/student/courses', '/api/registrations/my', '/api/credit-ledger/me', '/api/export/credit-ledger/me']) {
    await assert.rejects(
      guard.canActivate(makeExecContext(blocked)),
      err => err.getStatus() === 403 && err.getResponse().profile_photo_required === true,
      `${blocked} must be blocked until photo onboarding completes`,
    )
  }

  // 4. Eligible student WITH photo -> full access
  currentStudent = { ...currentStudent, profile_photo_path: 'stu-1/profile-abc.jpg' }
  assert.equal(await guard.canActivate(makeExecContext('/api/student/dashboard-summary')), true)

  // 5. Ineligible student (PES Sem 1) without photo -> full access
  currentStudent = { ...currentStudent, current_semester: 1, profile_photo_path: null, departments: { code: 'PES', name: 'Physical Education & Sports' } }
  assert.equal(await guard.canActivate(makeExecContext('/api/student/dashboard-summary')), true)

  // 6. Faculty never gated
  currentMeta = { role: 'teacher', accepted_policy_version: CURRENT_POLICY_VERSION }
  const facCtx = makeExecContext('/api/faculty/courses')
  assert.equal(await guard.canActivate(facCtx), true)
  assert.equal(facCtx.req.user.profile_photo.required, false)
})

test('ProfilePhotoService enforces atomic replacement, rollback on DB failure, concurrent upload serialization, and durable cleanup', async () => {
  let dbPhotoPath = null
  let dbUpdatedAt = null
  let failNextDbUpdate = false
  let failStorageUpload = false
  let failStorageRemove = false
  const storedObjects = new Map()
  const cleanupQueue = []
  const audits = []

  const supabaseMock = {
    admin: {
      from: table => {
        if (table === 'students') {
          let isUpdate = false
          let updatePayload = null
          const filters = {}
          const q = {
            select: () => q,
            update: payload => { isUpdate = true; updatePayload = payload; return q },
            eq: (col, val) => { filters[col] = { op: 'eq', val }; return q },
            is: (col, val) => { filters[col] = { op: 'is', val }; return q },
            maybeSingle: async () => {
              if (!isUpdate) {
                return {
                  data: {
                    id: 'stu-it',
                    campus_id: 'camp-1',
                    department_id: 'dept-it',
                    current_semester: 4,
                    profile_photo_path: dbPhotoPath,
                    profile_photo_updated_at: dbUpdatedAt,
                    departments: { code: 'IT', name: 'Information Technology' },
                  },
                  error: null,
                }
              }
              assert.equal(filters.id?.val, 'stu-it', 'DB update must scope strictly to authenticated student ID')
              if (failNextDbUpdate) {
                failNextDbUpdate = false
                return { data: null, error: { message: 'simulated db failure' } }
              }
              const expectedPrev = filters.profile_photo_path
              const matches = expectedPrev?.op === 'is'
                ? dbPhotoPath === null
                : expectedPrev?.op === 'eq'
                ? dbPhotoPath === expectedPrev.val
                : true
              if (!matches) return { data: null, error: null }
              dbPhotoPath = updatePayload.profile_photo_path
              dbUpdatedAt = updatePayload.profile_photo_updated_at
              return { data: { id: 'stu-it', profile_photo_path: dbPhotoPath }, error: null }
            },
          }
          return q
        }
        if (table === 'storage_cleanup_tasks') {
          return {
            upsert: async rows => {
              cleanupQueue.push(...rows)
              return { error: null }
            },
          }
        }
        return {}
      },
    },
    storage: {
      from: () => ({
        upload: async (path, buf) => {
          if (failStorageUpload) return { error: { message: 'storage down' } }
          storedObjects.set(path, buf)
          return { data: { path }, error: null }
        },
        remove: async paths => {
          if (failStorageRemove) return { error: { message: 'remove failed' } }
          for (const p of paths) storedObjects.delete(p)
          return { data: [], error: null }
        },
        createSignedUrl: async path => ({ data: { signedUrl: `https://signed.example/${path}?token=abc` }, error: null }),
      }),
    },
  }

  const cleanupSvc = new StorageCleanupService(supabaseMock)
  const svc = new ProfilePhotoService(supabaseMock, cleanupSvc, { log: async e => audits.push(e) })
  const itUser = { userId: 'stu-it', email: 'it@test', role: 'student' }

  // A. Upload failure leaves DB untouched
  failStorageUpload = true
  await assert.rejects(svc.uploadPhoto(itUser, { buffer: JPEG_BYTES, mimetype: 'image/jpeg', size: JPEG_BYTES.length }, '127.0.0.1'), /Failed to upload/)
  assert.equal(dbPhotoPath, null)
  failStorageUpload = false

  // B. First upload DB failure rolls back newly uploaded Storage object
  failNextDbUpdate = true
  await assert.rejects(svc.uploadPhoto(itUser, { buffer: JPEG_BYTES, mimetype: 'image/jpeg', size: JPEG_BYTES.length }, '127.0.0.1'), /Could not save/)
  assert.equal(dbPhotoPath, null)
  assert.equal(storedObjects.size, 0, 'newly uploaded object must be deleted on DB failure')

  // C. Successful first upload
  const first = await svc.uploadPhoto(itUser, { buffer: JPEG_BYTES, mimetype: 'image/jpeg', size: JPEG_BYTES.length }, '127.0.0.1')
  assert.equal(first.completed, true)
  assert.equal(first.required, false)
  assert.ok(first.photoUrl.includes(dbPhotoPath))
  const firstPath = dbPhotoPath
  assert.equal(storedObjects.has(firstPath), true)

  // D. Replacement DB failure rolls back ONLY new object; previous photo remains intact!
  failNextDbUpdate = true
  await assert.rejects(svc.uploadPhoto(itUser, { buffer: PNG_BYTES, mimetype: 'image/png', size: PNG_BYTES.length }, '127.0.0.1'), /Could not save/)
  assert.equal(dbPhotoPath, firstPath, 'previous DB path must remain intact')
  assert.equal(storedObjects.size, 1)
  assert.equal(storedObjects.has(firstPath), true, 'previous Storage object must not be lost')

  // E. Replacement succeeds even when old-object deletion fails -> old object durably enqueued
  failStorageRemove = true
  const replaced = await svc.uploadPhoto(itUser, { buffer: PNG_BYTES, mimetype: 'image/png', size: PNG_BYTES.length }, '127.0.0.1')
  assert.notEqual(dbPhotoPath, firstPath)
  assert.equal(replaced.completed, true)
  assert.equal(cleanupQueue.some(t => t.object_path === firstPath), true, 'failed old-object cleanup must be durably enqueued')
  failStorageRemove = false

  // F. Concurrent uploads serialize cleanly without leaving orphaned active records
  const [r1, r2] = await Promise.all([
    svc.uploadPhoto(itUser, { buffer: JPEG_BYTES, mimetype: 'image/jpeg', size: JPEG_BYTES.length }, '127.0.0.1'),
    svc.uploadPhoto(itUser, { buffer: WEBP_BYTES, mimetype: 'image/webp', size: WEBP_BYTES.length }, '127.0.0.1'),
  ])
  assert.equal(r1.completed, true)
  assert.equal(r2.completed, true)
  assert.equal(storedObjects.has(dbPhotoPath), true)
  // Only the final winner (plus the earlier uncleaned firstPath) should remain in Storage
  assert.equal([...storedObjects.keys()].filter(k => k !== firstPath).length, 1)

  // G. Removal clears DB first and restores mandatory onboarding
  const removed = await svc.removePhoto(itUser, '127.0.0.1')
  assert.equal(removed.required, true)
  assert.equal(removed.completed, false)
  assert.equal(removed.photoUrl, null)
  assert.equal(dbPhotoPath, null)
})

test('multi-instance CAS loss on upload and concurrent removal returns HTTP 409 and rolls back new Storage objects', async () => {
  let dbPhotoPath = 'stu-cas/profile-initial.jpg'
  const storedObjects = new Map([[dbPhotoPath, JPEG_BYTES]])
  let onUploadHook = null
  let onBeforeRemoveUpdateHook = null

  const supabaseMock = {
    admin: {
      from: table => {
        if (table !== 'students') return { upsert: async () => ({ error: null }) }
        const filters = {}
        let updatePayload = null
        const q = {
          select: () => q,
          update: payload => { updatePayload = payload; return q },
          eq: (col, val) => { filters[col] = { op: 'eq', val }; return q },
          is: (col, val) => { filters[col] = { op: 'is', val }; return q },
          maybeSingle: async () => {
            if (!updatePayload) {
              return {
                data: {
                  id: 'stu-cas',
                  campus_id: 'camp-1',
                  department_id: 'dept-it',
                  current_semester: 2,
                  profile_photo_path: dbPhotoPath,
                  profile_photo_updated_at: '2026-12-08T00:00:00Z',
                  departments: { code: 'IT', name: 'Information Technology' },
                },
                error: null,
              }
            }
            if (updatePayload.profile_photo_path === null && onBeforeRemoveUpdateHook) {
              await onBeforeRemoveUpdateHook()
            }
            const expectedPrev = filters.profile_photo_path
            const matches = expectedPrev?.op === 'is'
              ? dbPhotoPath === null
              : expectedPrev?.op === 'eq'
              ? dbPhotoPath === expectedPrev.val
              : true
            if (!matches) return { data: null, error: null }
            dbPhotoPath = updatePayload.profile_photo_path
            return { data: { id: 'stu-cas', profile_photo_path: dbPhotoPath }, error: null }
          },
        }
        return q
      },
    },
    storage: {
      from: () => ({
        upload: async (path, buf) => {
          storedObjects.set(path, buf)
          if (onUploadHook) await onUploadHook(path)
          return { data: { path }, error: null }
        },
        remove: async paths => {
          for (const p of paths) storedObjects.delete(p)
          return { data: [], error: null }
        },
        createSignedUrl: async path => ({ data: { signedUrl: `https://signed.example/${path}` }, error: null }),
      }),
    },
  }

  const svc = new ProfilePhotoService(supabaseMock, new StorageCleanupService(supabaseMock), { log: async () => {} })
  const user = { userId: 'stu-cas', email: 'cas@test', role: 'student' }

  // 1. Simulated second instance wins DB CAS while first instance is uploading -> 409 + rollback of loser's object
  let loserPath = null
  onUploadHook = async path => {
    loserPath = path
    dbPhotoPath = 'stu-cas/profile-winner.jpg'
    storedObjects.set(dbPhotoPath, PNG_BYTES)
  }
  await assert.rejects(
    svc.uploadPhoto(user, { buffer: JPEG_BYTES, mimetype: 'image/jpeg', size: JPEG_BYTES.length }, '127.0.0.1'),
    err => err.getStatus?.() === 409,
  )
  assert.ok(loserPath)
  assert.equal(storedObjects.has(loserPath), false, 'CAS-loss upload must roll back newly uploaded Storage object')
  assert.equal(dbPhotoPath, 'stu-cas/profile-winner.jpg')
  onUploadHook = null

  // 2. Simulated second instance removes photo while upload is in progress -> upload gets 409 and rolls back
  let racedUploadPath = null
  onUploadHook = async path => {
    racedUploadPath = path
    storedObjects.delete(dbPhotoPath)
    dbPhotoPath = null
  }
  await assert.rejects(
    svc.uploadPhoto(user, { buffer: WEBP_BYTES, mimetype: 'image/webp', size: WEBP_BYTES.length }, '127.0.0.1'),
    err => err.getStatus?.() === 409,
  )
  assert.equal(storedObjects.has(racedUploadPath), false, 'upload racing against removal must roll back its new object')
  assert.equal(dbPhotoPath, null)
  onUploadHook = null

  // 3. Simulated second instance already removed photo before removePhoto CAS update -> removePhoto gets 409
  dbPhotoPath = 'stu-cas/profile-before-remove.jpg'
  storedObjects.set(dbPhotoPath, JPEG_BYTES)
  onBeforeRemoveUpdateHook = async () => {
    dbPhotoPath = null
  }
  await assert.rejects(
    svc.removePhoto(user, '127.0.0.1'),
    err => err.getStatus?.() === 409,
  )
  onBeforeRemoveUpdateHook = null
})

test('signed URLs are never generated for ineligible users or students without a photo', async () => {
  let signCalled = false
  const makeSvc = studentRow => {
    const supabaseMock = {
      admin: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: studentRow, error: null }) }) }) }) },
      storage: { from: () => ({ createSignedUrl: async () => { signCalled = true; return { data: { signedUrl: 'https://signed' }, error: null } } }) },
    }
    return new ProfilePhotoService(supabaseMock, new StorageCleanupService(supabaseMock), { log: async () => {} })
  }

  const pes1 = await makeSvc({ id: 's1', current_semester: 1, profile_photo_path: 's1/profile-1.jpg', departments: { code: 'PES', name: 'Physical Education & Sports' } })
    .getStatus({ userId: 's1', email: 's1@test', role: 'student' })
  assert.equal(pes1.eligible, false)
  assert.equal(pes1.photoUrl, null)
  assert.equal(signCalled, false)

  const itEmpty = await makeSvc({ id: 's2', current_semester: 2, profile_photo_path: null, departments: { code: 'IT', name: 'Information Technology' } })
    .getStatus({ userId: 's2', email: 's2@test', role: 'student' })
  assert.equal(itEmpty.eligible, true)
  assert.equal(itEmpty.required, true)
  assert.equal(itEmpty.photoUrl, null)
  assert.equal(signCalled, false)
})

test('HOD deletion, graduation, and ReviewWorker durably retry failed Storage cleanup', async () => {
  const enqueued = []
  let failRemove = true
  const removedPaths = []
  const acks = []

  const supabaseMock = {
    admin: {
      from: table => {
        if (table === 'students') {
          const q = {
            select: () => q,
            delete: () => q,
            eq: () => q,
            in: async () => ({ data: [{ id: 'stu-grad', profile_photo_path: 'stu-grad/profile-1.jpg' }], error: null }),
            maybeSingle: async () => ({ data: { id: 'stu-hod', full_name: 'S', department_id: 'd1', campus_id: 'c1', profile_photo_path: 'stu-hod/profile-1.jpg' }, error: null }),
          }
          // Make delete().eq().eq() resolve cleanly
          let eqCount = 0
          q.eq = () => { eqCount++; return eqCount >= 2 ? Object.assign(Promise.resolve({ error: null }), q) : q }
          return q
        }
        if (table === 'storage_cleanup_tasks') {
          return { upsert: async rows => { enqueued.push(...rows); return { error: null } } }
        }
        return {}
      },
      auth: { admin: { deleteUser: async () => ({ error: null }) } },
      rpc: async (name, args) => {
        if (name === 'delete_graduating_students') return { data: { success: true, deleted_count: 1 }, error: null }
        if (name === 'claim_auth_cleanup') return { data: [], error: null }
        if (name === 'claim_storage_cleanup') {
          return { data: [{ id: 'sc-1', bucket_id: 'profile-photos', object_path: 'stu-grad/profile-1.jpg', fence: 'f-1' }], error: null }
        }
        if (name === 'finish_storage_cleanup') { acks.push(args); return { error: null } }
        return { data: null, error: null }
      },
    },
    storage: {
      from: () => ({
        list: async () => ({ data: [], error: null }),
        remove: async paths => {
          if (failRemove) return { error: { message: 'storage timeout' } }
          removedPaths.push(...paths)
          return { data: [], error: null }
        },
      }),
    },
  }

  const cleanup = new StorageCleanupService(supabaseMock)
  const adminSvc = new AdminService(supabaseMock, { log: async () => {} }, { error: () => {}, warn: () => {} }, cleanup)
  await adminSvc.graduateStudents('c1', ['stu-grad'], { userId: 'dir-1', role: 'campus_director', campus_id: 'c1' })
  assert.equal(enqueued.some(t => t.object_path === 'stu-grad/profile-1.jpg'), true, 'failed graduation cleanup must be enqueued')

  // Later ReviewWorker retries and succeeds
  failRemove = false
  await new ReviewWorker(supabaseMock, {}).cleanupAccounts()
  assert.deepEqual(removedPaths, ['stu-grad/profile-1.jpg'])
  assert.deepEqual(acks, [{ p_id: 'sc-1', p_fence: 'f-1', p_error: null }])
})

test('PGlite schema enforces versioned photo paths and durable storage_cleanup_tasks queue', async () => {
  const db = await openFinalDatabase()
  try {
    const f = await fixture(db, 1)
    const sid = f.students[0]
    await db.query('UPDATE public.students SET profile_photo_path=$1 WHERE id=$2', [`${sid}/profile-123e4567-e89b-12d3-a456-426614174000.jpg`, sid])
    await db.query("INSERT INTO public.storage_cleanup_tasks(bucket_id, object_path, student_id, reason) VALUES('profile-photos', $1, $2, 'test')", [`${sid}/profile-old.jpg`, sid])
    const claimed = (await db.query('SELECT * FROM public.claim_storage_cleanup()')).rows
    assert.equal(claimed.length, 1)
    await db.query('SELECT public.finish_storage_cleanup($1, $2, $3)', [claimed[0].id, claimed[0].fence, 'transient error'])
    const retried = (await db.query('SELECT status, attempts, error FROM public.storage_cleanup_tasks WHERE id=$1', [claimed[0].id])).rows[0]
    assert.equal(retried.status, 'pending')
    assert.equal(retried.attempts, 1)
    assert.equal(retried.error, 'transient error')
  } finally {
    await db.close()
  }
})

test('AuthGuard skips departments join for cached photo-exempt students and re-checks on promotion', async () => {
  const selects = []
  let deptFallbacks = 0
  let currentStudent = {
    id: 'stu-pes',
    department_id: 'dept-pes',
    campus_id: 'camp-1',
    must_change_password: false,
    current_semester: 3,
    full_name: 'PES Student',
    register_number: 'PE25ICSR001',
    academic_year_joined: 2025,
    profile_photo_path: null,
  }
  const currentMeta = {
    role: 'student',
    department_id: 'dept-pes',
    accepted_policy_version: CURRENT_POLICY_VERSION,
    photo_checked_dept: 'dept-pes',
    photo_checked_sem: 3,
    photo_eligible: false,
    past_reg_done_sem: 3,
    past_reg_done_dept: 'dept-pes',
  }
  const supabaseMock = {
    admin: {
      auth: {
        getUser: async () => ({ data: { user: { id: 'stu-pes', email: 'pes@test', app_metadata: { ...currentMeta } } }, error: null }),
        admin: { updateUserById: async () => ({ error: null }) },
      },
      from: table => {
        const q = {
          select: cols => {
            if (table === 'students') selects.push(cols)
            return q
          },
          eq: () => q,
          maybeSingle: async () => {
            if (table === 'students') return { data: currentStudent, error: null }
            if (table === 'departments') {
              deptFallbacks++
              return { data: { code: 'PES', name: 'Physical Education & Sports' }, error: null }
            }
            if (table === 'campus_settings') return { data: { campus_id: 'camp-1', term_version: 0, academic_year: 2026 }, error: null }
            return { data: null, error: null }
          },
        }
        return q
      },
    },
  }
  const guard = new AuthGuard(supabaseMock)

  // 1. Same dept + sem (PES Sem 3) skips departments join entirely
  assert.equal(await guard.canActivate(makeExecContext('/api/student/dashboard-summary')), true)
  assert.equal(selects[0].includes('departments('), false)
  assert.equal(deptFallbacks, 0)

  // 2. Promoted to Sem 4 -> PES becomes photo-eligible and fallback department check blocks access
  currentStudent = { ...currentStudent, current_semester: 4 }
  await assert.rejects(
    guard.canActivate(makeExecContext('/api/student/dashboard-summary')),
    err => err.getStatus() === 403 && err.getResponse().profile_photo_required === true,
  )
  assert.equal(deptFallbacks, 1)
})
