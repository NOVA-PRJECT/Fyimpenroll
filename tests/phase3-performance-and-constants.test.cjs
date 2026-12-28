const { test } = require('node:test')
const assert = require('node:assert/strict')
const contracts = require('../contracts/index.cjs')
const { MIN_COURSE_ENROLLMENT } = require('../backend/dist/modules/allocation/min-enrollment')
const { HodService } = require('../backend/dist/modules/hod/hod.service')
const { RegistrationsService } = require('../backend/dist/modules/registrations/registrations.service')

test('shared batch and policy constants stay aligned across contracts and allocation module', () => {
  assert.equal(contracts.RPC_BATCH_SIZE, 200)
  assert.equal(contracts.DEFAULT_COURSE_SEAT_LIMIT, 60)
  assert.equal(contracts.MIN_COURSE_ENROLLMENT, 10)
  assert.equal(MIN_COURSE_ENROLLMENT, contracts.MIN_COURSE_ENROLLMENT)
})

test('HodService.getCourses paginates ownOnly and broad branches past 1000 rows with explicit columns', async () => {
  const total = 1001
  const allRows = Array.from({ length: total }, (_, i) => ({
    id: `c-${String(i).padStart(4, '0')}`,
    course_code: `CS${String(i).padStart(4, '0')}`,
    title: `Course ${i}`,
    department_id: i % 2 === 0 ? 'dept-1' : 'dept-2',
    semester: 1,
    credits: 4,
    category: 'DSC',
    theory_hours_per_week: 3,
    practical_hours_per_week: 0,
    seat_limit: 60,
    enforce_min_enrollment: false,
    prerequisites: [],
    departments: { name: 'Dept', code: 'D', campus_id: 'campus-1' },
  }))
  const seenSelects = []

  const supabase = {
    admin: {
      from: (table) => {
        if (table === 'departments') {
          return { select: () => ({ eq: async () => ({ data: [{ id: 'dept-1' }, { id: 'dept-2' }], error: null }) }) }
        }
        const query = {
          select(cols) { seenSelects.push(cols); return query },
          eq() { return query },
          lt() { return query },
          or() { return query },
          order() { return query },
          async range(from, to) {
            return { data: allRows.slice(from, to + 1), error: null }
          },
        }
        return query
      },
    },
  }

  const hod = new HodService(supabase, { log: async () => {} }, { error: () => {} }, {})
  const user = { userId: 'h1', role: 'hod', department_id: 'dept-1', campus_id: 'campus-1' }

  const ownRows = await hod.getCourses(1, user, true)
  assert.equal(ownRows.length, total)
  assert.equal(new Set(ownRows.map((r) => r.id)).size, total)

  const broadRows = await hod.getCourses(1, user, false)
  assert.equal(broadRows.length, total)
  assert.equal(new Set(broadRows.map((r) => r.id)).size, total)
  assert.equal(broadRows.every((r) => r.is_own_campus === true), true)

  assert.equal(seenSelects.length, 2)
  for (const sel of seenSelects) {
    assert.equal(sel.includes('*'), false, `expected explicit columns, got: ${sel}`)
    assert.ok(sel.includes('enforce_min_enrollment'))
  }
})

test('HodService.bulkCreateStudents deduplicates batch, caps concurrency at 4, and isolates 429 failures', async () => {
  let active = 0
  let maxActive = 0
  const createdEmails = []

  const supabase = {
    admin: {
      auth: {
        admin: {
          createUser: async ({ email }) => {
            active += 1
            maxActive = Math.max(maxActive, active)
            await new Promise((r) => setTimeout(r, 15))
            active -= 1
            createdEmails.push(email)
            if (email === 'ratelimited@test.invalid') {
              const err = new Error('Too many requests')
              err.status = 429
              throw err
            }
            return { data: { user: { id: `u-${email}` } }, error: null }
          },
          updateUserById: async () => ({ error: null }),
          deleteUser: async () => ({ error: null }),
        },
      },
      rpc: async () => ({ data: { id: 'ok' }, error: null }),
      from: () => ({ delete: () => ({ eq: async () => ({ error: null }) }) }),
    },
  }

  const hod = new HodService(supabase, { log: async () => {} }, { error: () => {} }, {})
  const user = { userId: 'h1', role: 'hod', department_id: 'dept-1', campus_id: 'campus-1', term_version: 1 }

  const rows = [
    ...Array.from({ length: 10 }, (_, i) => ({
      full_name: `Student ${i}`,
      email: `s${i}@test.invalid`,
      register_number: `CS26TEST${String(i).padStart(3, '0')}`,
      current_semester: 1,
      academic_year_joined: 2026,
    })),
    { full_name: 'Dup Email', email: 'S0@test.invalid', register_number: 'CS26TEST901', current_semester: 1, academic_year_joined: 2026 },
    { full_name: 'Dup Reg', email: 'unique@test.invalid', register_number: 'cs26test001', current_semester: 1, academic_year_joined: 2026 },
    { full_name: 'Rate Limited', email: 'ratelimited@test.invalid', register_number: 'CS26TEST902', current_semester: 1, academic_year_joined: 2026 },
  ]

  const res = await hod.bulkCreateStudents(rows, 'TempPassword1!', user)
  assert.equal(res.inserted_count, 10)
  assert.equal(res.error_count, 3)
  assert.equal(res.results.length, rows.length)
  assert.ok(maxActive >= 2 && maxActive <= 4, `expected bounded concurrency 2..4, got ${maxActive}`)
  assert.equal(createdEmails.includes('unique@test.invalid'), false)
  assert.match(res.results[10].issues[0], /Duplicate email/i)
  assert.match(res.results[11].issues[0], /Duplicate register number/i)
  assert.match(res.results[12].issues[0], /Rate limit/i)
  assert.deepEqual(res.results.map((r) => r.row), rows.map((_, i) => i + 1))
})

test('RegistrationsService batches course_enrollment_counts at RPC_BATCH_SIZE boundaries (199, 200, 201)', async () => {
  for (const count of [199, 200, 201]) {
    const batchSizes = []
    const options = Array.from({ length: count }, (_, i) => ({
      id: `course-${i}`,
      course_code: `C${i}`,
      title: `Course ${i}`,
      credits: 3,
      department_id: 'dept-1',
      department_name: 'CS',
      category: 'SEC',
      seat_limit: null,
      prerequisites: [],
    }))
    const supabase = {
      admin: {
        from: (table) => {
          if (table === 'campus_settings') {
            return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { academic_year: 2026 }, error: null }) }) }) }
          }
          if (table === 'semester_blueprints') {
            return {
              select: () => ({
                eq: () => ({
                  eq: () => ({
                    maybeSingle: async () => ({
                      data: { pathways: [{ id: 'p1', name: 'Path 1', slots: [{ slot: 1, rule: 'GLOBAL_BASKET', target: 'SEC' }] }] },
                      error: null,
                    }),
                  }),
                }),
              }),
            }
          }
          if (table === 'departments') {
            return { select: async () => ({ data: [{ id: 'dept-1', name: 'CS', code: 'CS' }], error: null }) }
          }
          throw new Error(`Unexpected table ${table}`)
        },
        rpc: async (name, args) => {
          assert.equal(name, 'course_enrollment_counts')
          batchSizes.push(args.p_course_ids.length)
          return { data: args.p_course_ids.map((id) => ({ course_id: id, enrolled: 0 })), error: null }
        },
      },
    }
    const svc = new RegistrationsService(supabase, { log: async () => {} })
    svc.resolvePathwaySlots = async () => ([
      { slot: 1, rule: 'GLOBAL_BASKET', options },
    ])
    const res = await svc.getAvailableSeats(1, 'slot_1', 'p1', {
      userId: 's1',
      role: 'student',
      campus_id: 'campus-1',
      department_id: 'dept-1',
      current_semester: 1,
    })
    assert.equal(res.courses.length, count)
    assert.equal(res.courses[0].seat_limit, 60)
    const expectedBatches = count <= 200 ? [count] : [200, count - 200]
    assert.deepEqual(batchSizes, expectedBatches)
  }
})
