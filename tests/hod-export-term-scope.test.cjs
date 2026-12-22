const { test } = require('node:test')
const assert = require('node:assert/strict')
const { NotFoundException } = require('@nestjs/common')
const { ExportService } = require('../backend/dist/modules/credit-ledger/export.service')

function createMockSupabase({ settings, settingsError = null, registrations, courses = [], blueprints = [], assignments = [] }) {
  const calls = []
  const getValue = (row, path) => path.split('.').reduce((acc, part) => acc?.[part], row)
  const admin = {
    from(table) {
      if (table === 'campus_settings') {
        calls.push({ table })
        const q = {
          select(cols) { calls[calls.length - 1].select = cols; return q },
          eq(k, v) { calls[calls.length - 1][k] = v; return q },
          async single() {
            return settingsError ? { data: null, error: settingsError } : { data: settings, error: null }
          },
        }
        return q
      }
      const source = {
        student_registrations: registrations,
        courses,
        semester_blueprints: blueprints,
        teacher_course_assignments: assignments,
        faculty: [],
      }[table] || []
      let rows = [...source]
      const filters = {}
      const q = {
        select() { return q },
        eq(k, v) { filters[k] = v; rows = rows.filter(r => getValue(r, k) === v); return q },
        in(k, list) { rows = rows.filter(r => list.includes(getValue(r, k))); return q },
        or(expr) {
          const clauses = expr.split(',').map(c => c.split('.eq.'))
          rows = rows.filter(r => clauses.some(([k, v]) => String(getValue(r, k) ?? '') === v))
          return q
        },
        order() { return q },
        async range(from, to) {
          calls.push({ table, filters: { ...filters } })
          return { data: rows.slice(from, to + 1), error: null }
        },
        async single() {
          return rows[0] ? { data: rows[0], error: null } : { data: null, error: { message: 'Not found' } }
        },
      }
      return q
    },
  }
  return { admin, calls }
}

const hodUser = {
  userId: 'hod-1',
  role: 'hod',
  campus_id: 'campus-a',
  department_id: 'dept-cs',
}

const sampleCourses = [{ id: 'course-1', title: 'Algorithms', course_code: 'CS101', credits: 4 }]
const sampleBlueprints = [{
  id: 'bp-1',
  department_id: 'dept-cs',
  semester: 2,
  pathways: [{ id: 'p-1', slots: [{ slot_number: 1, required: true }, { slot_number: 2, required: true }] }],
}]

const makeReg = (overrides) => ({
  id: overrides.id,
  student_id: overrides.student_id,
  campus_id: overrides.campus_id ?? 'campus-a',
  academic_year: overrides.academic_year ?? '2026-27',
  term_version: overrides.term_version ?? 1,
  semester: overrides.semester ?? 2,
  pathway_id: 'p-1',
  slot_1_course_id: 'course-1',
  slot_2_course_id: null,
  selections: [{ course_id: 'course-1', slot: 1, credits: 4 }],
  submitted_at: '2026-12-01T00:00:00Z',
  students: {
    id: overrides.student_id,
    full_name: overrides.full_name,
    register_number: overrides.register_number,
    campus_id: overrides.campus_id ?? 'campus-a',
    department_id: overrides.department_id ?? 'dept-cs',
    campuses: { id: overrides.campus_id ?? 'campus-a', name: 'Campus A' },
    departments: { id: overrides.department_id ?? 'dept-cs', name: 'CS', code: 'CS' },
  },
})

const sampleRegistrations = [
  makeReg({ id: 'r-old-ver', student_id: 's1', full_name: 'Old Term Ver', register_number: 'CS26001', academic_year: '2026-27', term_version: 0, semester: 1 }),
  makeReg({ id: 'r-cur', student_id: 's1', full_name: 'Current Student', register_number: 'CS26001', academic_year: '2026-27', term_version: 1, semester: 2 }),
  makeReg({ id: 'r-old-year', student_id: 's2', full_name: 'Old Year Student', register_number: 'CS25001', academic_year: '2025-26', term_version: 1, semester: 2 }),
  makeReg({ id: 'r-other-dept', student_id: 's3', full_name: 'Other Dept', register_number: 'MA26001', academic_year: '2026-27', term_version: 1, department_id: 'dept-math' }),
  makeReg({ id: 'r-other-campus', student_id: 's4', full_name: 'Other Campus', register_number: 'CS26099', academic_year: '2026-27', term_version: 1, campus_id: 'campus-b' }),
]

test('HOD exportFinalRegistrations returns only current academic_year and term_version rows', async () => {
  const supabase = createMockSupabase({
    settings: { academic_year: '2026-27', term_version: 1 },
    registrations: sampleRegistrations,
    courses: sampleCourses,
    blueprints: sampleBlueprints,
  })
  const exporter = new ExportService(supabase, null)
  const result = await exporter.exportFinalRegistrations({ format: 'json' }, hodUser)
  assert.equal(result.count, 1)
  assert.equal(result.data[0]['Student Name'], 'Current Student')
  const regQuery = supabase.calls.find(c => c.table === 'student_registrations')
  assert.equal(regQuery.filters.campus_id, 'campus-a')
  assert.equal(regQuery.filters.academic_year, '2026-27')
  assert.equal(regQuery.filters.term_version, 1)
})

test('HOD export overrides stale client academic_year with live campus_settings', async () => {
  const supabase = createMockSupabase({
    settings: { academic_year: '2026-27', term_version: 1 },
    registrations: sampleRegistrations,
    courses: sampleCourses,
    blueprints: sampleBlueprints,
  })
  const exporter = new ExportService(supabase, null)
  const result = await exporter.exportFinalRegistrations({ academic_year: '2025-26', format: 'json' }, hodUser)
  assert.equal(result.count, 1)
  assert.equal(result.data[0]['Academic Year'], '2026-27')
  assert.equal(result.data[0]['Student Name'], 'Current Student')
})

test('HOD export accepts term_version = 0', async () => {
  const supabase = createMockSupabase({
    settings: { academic_year: '2026-27', term_version: 0 },
    registrations: sampleRegistrations,
    courses: sampleCourses,
    blueprints: sampleBlueprints,
  })
  const exporter = new ExportService(supabase, null)
  const result = await exporter.exportFinalRegistrations({ format: 'json' }, hodUser)
  assert.equal(result.count, 1)
  assert.equal(result.data[0]['Student Name'], 'Old Term Ver')
  assert.equal(result.data[0]['Semester'], 1)
})

test('HOD export fails cleanly when campus_settings or term_version is unavailable', async () => {
  for (const scenario of [
    { settings: null, settingsError: { message: 'missing' } },
    { settings: { academic_year: '2026-27', term_version: null } },
    { settings: { academic_year: '2026-27', term_version: -1 } },
    { settings: { academic_year: '', term_version: 1 } },
  ]) {
    const supabase = createMockSupabase({ ...scenario, registrations: sampleRegistrations })
    const exporter = new ExportService(supabase, null)
    await assert.rejects(
      exporter.exportFinalRegistrations({ format: 'json' }, hodUser),
      error => error instanceof NotFoundException && error.getStatus() === 404,
    )
  }
})

test('HOD unresolved allocations and class roster share current term scoping', async () => {
  const supabase = createMockSupabase({
    settings: { academic_year: '2026-27', term_version: 1 },
    registrations: sampleRegistrations,
    courses: sampleCourses,
    blueprints: sampleBlueprints,
    assignments: [],
  })
  const exporter = new ExportService(supabase, null)
  const unresolved = await exporter.exportUnresolvedAllocations({ format: 'json' }, hodUser)
  assert.equal(unresolved.count, 1)
  assert.equal(unresolved.data[0]['Student Name'], 'Current Student')

  const roster = await exporter.exportCampusClassRoster({ course_id: 'course-1', format: 'json' }, hodUser)
  assert.equal(roster.count, 1)
  assert.equal(roster.data[0]['Student Name'], 'Current Student')
})

test('campus_director export retains existing behavior without campus_settings lookup', async () => {
  const supabase = createMockSupabase({
    settings: { academic_year: '2026-27', term_version: 1 },
    registrations: sampleRegistrations,
    courses: sampleCourses,
    blueprints: sampleBlueprints,
  })
  const exporter = new ExportService(supabase, null)
  const result = await exporter.exportFinalRegistrations(
    { academic_year: '2025-26', format: 'json' },
    { userId: 'dir-1', role: 'campus_director', campus_id: 'campus-a' },
  )
  assert.equal(supabase.calls.filter(c => c.table === 'campus_settings').length, 0)
  assert.equal(result.count, 1)
  assert.equal(result.data[0]['Student Name'], 'Old Year Student')
})
