const { test } = require('node:test')
const assert = require('node:assert/strict')
const { openFinalDatabase, fixture, uid } = require('./helpers/final-database.cjs')
const { lockingSql, markBook } = require('./helpers/assessment-locks.cjs')
const { AuditLoggerService } = require('../backend/dist/core/logging/audit-logger.service')
const { RateLimiterService } = require('../backend/dist/core/security/rate-limiter.service')
const { fetchAllPaginated, RecordLimitError } = require('../backend/dist/core/database/pagination.util')
const { HodService } = require('../backend/dist/modules/hod/hod.service')
const { ExportService } = require('../backend/dist/modules/credit-ledger/export.service')
const { serviceUrl } = require('../mobile/src/config/service-url.cjs')

test('HOD duplicate conflicts rely on the scoped transaction and never return the other name', async () => {
  const hod = new HodService({ admin: {
    from: () => assert.fail('unexpected identity lookup'),
    rpc: async (name, payload) => {
      assert.equal(name, 'run_current_term_operation')
      assert.equal(payload.p_payload.department_id, uid(1))
      return { error: { code: '23505', message: 'other student' } }
    },
  } })
  await assert.rejects(hod.updateStudent({ id: uid(2), register_number: 'IT25ICSR555', current_semester: 2 },
    { role: 'hod', userId: uid(3), term_version: 1, department_id: uid(1), campus_id: uid(4) }),
    e => e.message === 'This register number is already in use.')
})

test('both queued and synchronous audit events use the same minimal fields', async () => {
  const events = []
  const audit = new AuditLoggerService({admin:{from:()=>({insert: async e => { events.push(e); return {} }})}},
    { enqueue: async e => { events.push(e); return true } })
  for (const eventType of ['login_failed', 'student_updated']) {
    await audit.log({eventType, userId:'a@example.test', resourceId:'private', userRole:'student',
      action:'private', ipAddress:'127.0.0.1', userAgent:'private', resourceType:'student', status:'failure',
      metadata:{count:3,email:'private',previous_register_number:'private',updates:{full_name:'private'},student_count:'private'}})
  }
  assert.equal(events.length, 2)
  for (const event of events) {
    assert.deepEqual(event.metadata, {count:3})
    assert.doesNotMatch(JSON.stringify(event), /private|example|127\.0/)
  }
})

test('transport policy permits local HTTP only for explicitly opted-in development', () => {
  for (const url of ['http://portal.test', 'http://localhost:4000','https://u:p@portal.test','ftp://portal.test']) {
    assert.throws(() => serviceUrl('test', url))
  }
  assert.throws(() => serviceUrl('test', 'http://portal.test', true))
  assert.equal(serviceUrl('test', 'http://10.0.2.2:4000/', true), 'http://10.0.2.2:4000')
  assert.equal(serviceUrl('test', 'https://portal.test/'), 'https://portal.test')
})

test('exact report boundary works even when the provider caps page size', async () => {
  for (const size of [19999, 20000, 20001]) {
    for (const cap of [1000, 333]) {
      const range = async (from, to) => ({data: Array(Math.max(0, Math.min(size - from, to - from + 1, cap))).fill(1)})
      for (const query of [range, {range}]) {
        const output = fetchAllPaginated(query, 1000, 20000)
        if (size > 20000) await assert.rejects(output, RecordLimitError)
        else assert.equal((await output).length, size)
      }
    }
  }
})

test('Excel worker and CSV retain column order, types and formula protection across batches', async () => {
  const exporter = new ExportService(null, null)
  const rows = Array.from({length:2501}, (_, i) => Object.fromEntries(
    Array.from({length:10}, (_, j) => ['Column ' + j, j ? i : '=value'])))
  const csv = await exporter.renderOutput(rows, 'Results', 'csv')
  assert.equal(csv.buffer.toString().split('\r\n').length, 2502)
  assert.match(csv.buffer.toString(), /'=value,2500/)
  const ExcelJS = require('exceljs')
  for (const subset of [rows.slice(0,1), rows]) {
    const file = await exporter.renderOutput(subset, 'Results', 'xlsx')
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(file.buffer)
    const sheet = book.getWorksheet('Results')
    assert.equal(sheet.rowCount, subset.length + 1)
    assert.equal(sheet.getCell('A2').value, "'=value")
    assert.equal(sheet.getRow(sheet.rowCount).getCell(10).value, subset.length - 1)
    assert.equal(sheet.getCell('A1').font.bold, true)
  }
  const second = await exporter.renderOutput(rows.map(row => ({ ...row, 'Column 0': 'Next class' })), 'New', 'xlsx')
  const other = new ExcelJS.Workbook()
  await other.xlsx.load(second.buffer)
  assert.equal(other.worksheets.length, 1)
  assert.equal(other.getWorksheet('New').getCell('A2').value, 'Next class')
  await assert.rejects(exporter.renderOutput(Array(20000).fill(Object.fromEntries(
    Array.from({length:23},(_,i)=>[i,i]))), 'TooBig', 'xlsx'), /too large/)
})

test('register number edits and passwords have independent rate limits and bounded expiry', async () => {
  const s = new RateLimiterService({get:()=> 'dummy'})
  for (let i = 0; i < 5; i++) assert.ok((await s.checkLimit(s.registerNumberLimiter, 'u')).success)
  assert.equal((await s.checkLimit(s.registerNumberLimiter, 'u')).success, false)
  assert.ok((await s.checkLimit(s.passwordChangeLimiter, 'u')).success)
  const windows = s.localWindows.get(s.passwordChangeLimiter)
  windows.clear()
  for (let i=0;i<10000;i++) windows.set(String(i), { count:99, reset:1 })
  assert.ok((await s.checkLimit(s.passwordChangeLimiter,'9999')).success)
  assert.equal(windows.size, 9968)
  s.isConfigured = true
  s.redis = {}
  s.registerNumberLimiter.limit = async () => ({success:true,reason:'timeout'})
  assert.equal((await s.checkLimit(s.registerNumberLimiter,'u')).success, false)
})

test('optional course lock and rollback preserve stale-write checks and grants', async t => {
  const db = await openFinalDatabase()
  t.after(() => db.close())
  const save = await markBook(db, await fixture(db, 751))
  await db.exec(lockingSql())
  await db.exec('set role service_role')
  await save(db)
  await save(db, 0, 6)
  await assert.rejects(save(db, 0, 7), e => e.code === 'P4090')
  await db.exec('reset role')
  const access = (await db.query("select has_function_privilege('authenticated','public.lock_assessment_course(uuid)','execute') as allowed")).rows[0]
  assert.equal(access.allowed, false)
  await db.exec(lockingSql(true))
  await save(db, 1, 8)
  assert.equal((await db.query('select marks_obtained::int as mark from assessment_marks')).rows[0].mark, 8)
})
