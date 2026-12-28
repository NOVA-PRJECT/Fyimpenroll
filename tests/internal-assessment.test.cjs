const { test } = require('node:test')
const assert = require('node:assert/strict')
const { openFinalDatabase, fixture, uid } = require('./helpers/final-database.cjs')
const { selectComponents, calculateSheet } = require('../backend/dist/modules/faculty/assessment-selection')
const { AssessmentController } = require('../backend/dist/modules/faculty/assessment.controller')
const { HealthController } = require('../backend/dist/modules/health/health.controller')
const { CURRENT_POLICY_VERSION } = require('../backend/dist/modules/consent/consent.constants')
const { ConsentService } = require('../backend/dist/modules/consent/consent.service')
const { currentConsentStatus } = require('../backend/dist/core/auth/consent-status')
const read = file => require('node:fs').readFileSync(require.resolve('../' + file), 'utf8')

test('assessment policy requires renewed acceptance and matches the public pages', async () => {
  assert.equal(CURRENT_POLICY_VERSION, '2026-12-23')
  for (const route of ['privacy-policy','terms-of-use','consent']) {
    const page = read('frontend/src/app/' + route + '/page.tsx')
    assert.ok(page.includes(CURRENT_POLICY_VERSION))
    assert.match(page, /internal (?:marks|assessment)/i)
  }
  const old = '2026-10-22'
  const query = { select(){return this}, eq(){return this}, maybeSingle:async()=>({data:null}) }
  const db = {admin:{from:()=>query}}
  assert.equal((await currentConsentStatus(db,uid(1),old)).accepted,false)
  await assert.rejects(new ConsentService(db,{}).acceptConsent({userId:uid(1)},old,'127.0.0.1'),/version mismatch/)
})

test('API rejects old and partial schemas, and upgrade invalidates outstanding legacy snapshots', async t => {
  const first = '20261220000000_internal_assessment.sql'
  const second = '20261220010000_assessment_book.sql'
  const release = read('supabase/changes/assessment_release.sql')
  const registerMig = read('supabase/migrations/20261221000000_rename_cap_to_register_number.sql')
  const indexMig = '20261222053636_assessment_foreign_key_indexes.sql'
  const yearMig = '20261222162000_academic_year_integer.sql'
  const pastMig = '20261223000000_past_registration_backfill.sql'
  const decMigs = [
    '20261223010000_reduce_disk_io.sql',
    '20261227000000_campus_semester_parity.sql',
    '20261227010000_flip_parity_on_promotion.sql',
    '20261227020000_course_min_enrollment.sql',
    '20261228000000_release_readiness_2026_12.sql',
    '20261228010000_validate_review_check_constraints.sql',
  ]
  const db = await openFinalDatabase({omitFeatures:[first,second,'assessment_release.sql','20261221000000_rename_cap_to_register_number.sql',indexMig,yearMig,pastMig,...decMigs]})
  t.after(() => db.close())
  const health = new HealthController({admin:{rpc:async name=>{
    assert.equal(name,'production_readiness')
    return {data:(await db.query('select public.production_readiness() r')).rows[0].r}
  }}})
  const checkDb = () => { health.lastDatabaseCheck = undefined; return health.checkDatabase() }
  for (const migration of [first,second]) {
    assert.equal(await checkDb(),false)
    await assert.rejects(db.exec(release),/both assessment migrations/)
    await db.exec('rollback')
    await db.exec(read('supabase/migrations/' + migration))
  }
  assert.equal(await checkDb(),false)
  const f = await fixture(db,75)
  const delivery = (await db.query('select id from current_teacher_course_assignments where teacher_id=$1',[f.teacher])).rows[0].id
  const write = async input => (await db.query('select public.write_assessment($1,$2,$3,$4::jsonb) r',
    [f.teacher,f.course,delivery,JSON.stringify(input)])).rows[0].r
  const {component} = await write({action:'create',name:'Quiz',type:'Exam',maximum_marks:10})
  await write({action:'save',component_id:component.id,marks:[{student_id:f.students[0],marks_obtained:6}]})
  await db.exec(release)
  assert.equal(await checkDb(),false)
  await db.exec(registerMig)
  assert.equal(await checkDb(),false)
  await db.exec(read('supabase/migrations/' + indexMig))
  await db.exec(read('supabase/migrations/' + yearMig))
  await db.exec('set role service_role')
  assert.equal(await checkDb(),true)
  const stale = {action:'batch',components:[{...component,revision:0,deleted:false}],
    marks:[{component_id:component.id,student_id:f.students[0],marks_obtained:8}]}
  await assert.rejects(db.query('select public.save_assessment_book($1,$2,$3,$4::jsonb)',
    [f.teacher,f.course,delivery,JSON.stringify(stale)]),e=>e.code==='P4090')
  assert.equal((await db.query('select marks_obtained::float8 score from assessment_marks')).rows[0].score,6)
  await db.exec('reset role')
  await assert.rejects(db.exec(release), /does not exist/)
  await db.exec('rollback')
  assert.equal((await db.query('select revision from assessment_components')).rows[0].revision,1)
})

const students = ['Anna', 'Ben'].map((full_name, i) => ({ id: uid(40 + i), full_name }))
const components = [10, 20, 10, 10, 5, 10].map((maximum_marks, i) =>
  ({ id: uid(i), name: 'Test ' + i, type: 'Exam', maximum_marks }))
const marks = [[9, 15, 8, 0, 4, 7], [4, 20, 5, 6.25, 3, 9]].flatMap((values, i) =>
  values.map((marks_obtained, j) => ({ student_id: students[i].id, component_id: uid(j), marks_obtained })))
const prompt = 'Best two of Test 0, Test 1 and Test 2, mandatory Test 3, and the better of Test 4 or Test 5.'
const plan = { status: 'ok', question: '', aiExplanation: 'I included Test 3 for everyone.', excluded: [], groups: [
  { mode: 'best', ids: ['C1', 'C2', 'C3'], count: 2 },
  { mode: 'mandatory', ids: ['C4'], count: 1 },
  { mode: 'alternative', ids: ['C5', 'C6'], count: 1 },
] }
function mockAI(t, options = {}) {
  const approved = process.env.ASSESSMENT_AI_APPROVED
  process.env.ASSESSMENT_AI_APPROVED = 'true'
  t.after(() => {
    if (approved === undefined) delete process.env.ASSESSMENT_AI_APPROVED
    else process.env.ASSESSMENT_AI_APPROVED = approved
  })
  const previous = process.env.GEMINI_API_KEY
  process.env.GEMINI_API_KEY = 'synthetic-key'
  t.after(() => {
    if (previous === undefined) delete process.env.GEMINI_API_KEY
    else process.env.GEMINI_API_KEY = previous
  })
  const requests = []
  t.mock.method(global, 'fetch', async (url, init) => {
    const body = JSON.parse(init.body)
    const input = JSON.parse(body.contents[0].parts[0].text)
    requests.push({ url, body, input })
    const output = options.plan || plan
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(output) }] } }] })
  })
  return requests
}

test('external processing requires explicit approval even with a configured key', async t => {
  const calls = mockAI(t)
  delete process.env.ASSESSMENT_AI_APPROVED
  await assert.rejects(selectComponents(students, components, marks, prompt), /disabled/)
  assert.equal(calls.length, 0)
})

test('Gemini interprets instructions once per sheet without student data or rankings', async t => {
  const calls = mockAI(t)
  const { selections: selected, explanation, aiExplanation } = await selectComponents(students, components, marks, prompt)
  const sheet = calculateSheet(selected, components, marks)
  assert.deepEqual(sheet.map(r => r.final), [30, 41])
  assert.deepEqual(sheet[0].selected, selected[0].selected)
  assert.deepEqual(sheet[0].scores, components.map(c =>
    marks.find(m => m.component_id === c.id && m.student_id === sheet[0].student.id)?.marks_obtained ?? null))
  assert.deepEqual(sheet[0].components, ['Test 0', 'Test 2', 'Test 3', 'Test 4'])
  await selectComponents(students, components, marks, prompt)
  assert.equal(calls.length, 2)
  assert.equal(calls[0].input.prompt, prompt)
  assert.deepEqual(calls[0].input.components[0], { id: 'C1', name: 'Test 0' })
  assert.equal(aiExplanation, plan.aiExplanation)
  assert.deepEqual(explanation, ['Choose the best 2 from Test 0, Test 1, Test 2 for each student.',
    'Always include Test 3.', 'Choose the best 1 from Test 4, Test 5 for each student.'])
  for (const call of calls) {
    assert.deepEqual(call.input, { prompt, components: components.map((c,i) => ({ id: 'C'+(i+1), name: c.name })) })
    assert.equal(new URL(call.url).hostname, 'generativelanguage.googleapis.com')
    assert.doesNotMatch(JSON.stringify(call), /Anna|Ben|00000000-|6\.25|synthetic-key/)
    assert.equal(call.body.generationConfig.responseMimeType, 'application/json')
  }
})

test('rounds only the final scaled score up to a whole mark', () => {
  const component = { ...components[0], maximum_marks: 1000 }
  for (const [obtained, expected] of [[0, 0], [1, 1], [780, 39], [789, 40], [800, 40], [1000, 50]]) {
    const [row] = calculateSheet([{ student: students[0], selected: [component.id] }], [component],
      [{ ...marks[0], marks_obtained: obtained }])
    assert.equal(row.final, expected)
  }
})

test('unsafe AI text is suppressed without affecting the verified selection', async t => {
  const options = { plan: { ...plan } }
  mockAI(t, options)
  for (const text of ['Anna gets Test 3.', 'Use C1.', '{"groups":[]}', 'Gemini response', 'x'.repeat(501)]) {
    options.plan.aiExplanation = text
    const { aiExplanation, selections, explanation } = await selectComponents(students, components, marks, prompt)
    assert.equal(aiExplanation, '')
    assert.equal(explanation[1], 'Always include Test 3.')
    assert.deepEqual(calculateSheet(selections, components, marks).map(r => r.final), [30, 41])
  }
})

test('rejects identifiers before sending, incomplete marks before selecting, and ambiguous or overlapping interpretations', async t => {
  const options = {}
  const calls = mockAI(t, options)
  for (const text of ['Include Anna', 'Exclude REG42', 'Include ' + uid(40)]) {
    await assert.rejects(selectComponents([{ ...students[0], register_number: 'REG42' }], components, marks, text), /identifiers/)
  }
  await assert.rejects(selectComponents(students, [{ ...components[0], name: 'Anna' }], marks, prompt), /identifiers/)
  assert.equal(calls.length, 0)
  await assert.rejects(selectComponents(students, components, marks.slice(1), prompt), e => {
    assert.equal(e.getResponse().aiExplanation, plan.aiExplanation)
    assert.deepEqual(e.getResponse().missing, [uid(0)])
    return true
  })
  options.plan = { ...plan, groups: [...plan.groups, plan.groups[0]] }
  await assert.rejects(selectComponents(students, components, marks, prompt), /invalid AI/)
  options.plan = { status: 'clarify', question: '', aiExplanation: '', groups: [], excluded: [] }
  await assert.rejects(selectComponents(students, components, marks, prompt), /Please specify/)
  options.plan.question = 'Should Lab Test always count?'
  await assert.rejects(selectComponents(students, components, marks, prompt), e =>
    e.getResponse().clarification && e.message === options.plan.question)
  options.plan.question = 'Should C1 count?'
  await assert.rejects(selectComponents(students, components, marks, prompt), /Please specify/)
  await assert.rejects(selectComponents(students, [...components, { ...components[0], name: 'TEST 0' }], marks, prompt), /distinct name/)
  assert.ok(calls.every(c => !c.input.rows))
})

test('local selection uses percentages, stable ties and validated IDs only', async t => {
  const options = {}
  const calls = mockAI(t, options)
  const tied = marks.map((m,i) => i === 5 ? { ...m, marks_obtained: 8 } : m)
  const { selections } = await selectComponents(students, components, tied, prompt)
  assert.deepEqual(selections[0].selected, [uid(0),uid(2),uid(3),uid(4)])
  assert.deepEqual(selections[1].selected, [uid(1),uid(2),uid(3),uid(5)])
  for (const ids of [['C1','C2','C99'], ['C1','C2','C2'], ['C1']]) {
    options.plan = { ...plan, groups: [{ ...plan.groups[0], ids }, ...plan.groups.slice(1)] }
    await assert.rejects(selectComponents(students, components, marks, prompt), /invalid AI/)
  }
  options.plan = { ...plan, selections: [] }
  await assert.rejects(selectComponents(students, components, marks, prompt), /invalid AI/)
  assert.ok(calls.every(c => !c.input.rows))
})

test('generation rechecks authoritative data and audits failure without rules or scores', async t => {
  mockAI(t)
  const logs = []
  const controller = new AssessmentController({}, {}, { log: entry => logs.push(entry) })
  let reads = 0
  controller.snapshot = async () => ({ students, components, marks: ++reads === 1 ? marks : marks.slice(1) })
  const run = role => controller.run(uid(90), uid(91), { role, userId: uid(92) }, { action: 'generate', prompt })
  await assert.rejects(run('hod'), /Forbidden/)
  await assert.rejects(run('teacher'), /changed/)
  assert.equal(reads, 2)
  assert.equal(logs[0].status, 'failure')
  assert.doesNotMatch(JSON.stringify(logs), /mandatory|marks_obtained|Anna|Best two/)
})

test('a valid subset ignores unused unmarked components with one interpretation for a large class', async t => {
  const options = {
    plan: { status: 'ok', question: '', aiExplanation: '', groups: [plan.groups[0]], excluded: ['C4', 'C5', 'C6'] },
  }
  const requests = mockAI(t, options)
  const roster = Array.from({ length: 300 }, (_, i) => ({ id: uid(100 + i), full_name: 'Student ' + i }))
  const scores = roster.flatMap(s => marks.slice(0, 3).map(m => ({ ...m, student_id: s.id })))
  const { selections: result } = await selectComponents(roster, components, scores, 'Only the best two of Test 0, Test 1 and Test 2')
  assert.deepEqual(result.map(row => row.student), roster)
  assert.ok(result.every(row => row.selected.join() === [uid(0), uid(2)].join()))
  assert.equal(requests.length, 1)
  assert.equal(result.length, 300)
  assert.equal(requests[0].input.rows, undefined)
})

test('controller signs roster photos only on load and sends one validated batch without leaking marks to logs', async () => {
  const writes = [], logs = []
  const teacher = { role: 'teacher', userId: uid(42) }
  const controller = new AssessmentController({}, { admin: { rpc: async (name, args) => {
    writes.push({ name, args })
    return { data: { revisions: { [uid(1)]: 1 } } }
  } } }, { log: event => logs.push(event) }, { createSignedPhotoUrls: async () => new Map([[students[0].id, 'signed']]) })
  controller.snapshot = async () => ({ students, components, marks, photoPaths: ['private'] })
  const run = input => controller.run(uid(10), uid(11), teacher, input)
  for (const action of ['save','create']) {
    await assert.rejects(run({ action }), e => e.getStatus() === 409 && /Reload/.test(e.message))
  }
  assert.equal(writes.length, 0)
  const book = await run({ action: 'load' })
  assert.equal(book.teacherId, teacher.userId)
  assert.equal(book.students[0].photoUrl, 'signed')
  assert.equal(book.photoPaths, undefined)
  const input = { action: 'batch', components: [{ ...components[1], revision: 0, deleted: false }],
    marks: [{ ...marks[1], marks_obtained: null }, marks[7]] }
  await run(input)
  await assert.rejects(run({ ...input, marks: [{ ...marks[1], marks_obtained: 1.2 }] }), /whole numbers/)
  await assert.rejects(run({ ...input, components: [{ ...input.components[0], maximum_marks: 1.5 }] }), /whole numbers/)
  await assert.rejects(run({ ...input, marks: [marks[1], marks[1]] }), /Check component/)
  assert.equal(writes.length, 1)
  assert.equal(writes[0].name, 'save_assessment_book')
  assert.deepEqual(writes[0].args.p_input, input)
  const converted = { ...marks[1], marks_obtained: 8.5 }
  await run({ ...input, marks: [{ ...converted, scaled: true }] })
  assert.deepEqual(writes[1].args.p_input.marks, [converted])
  for (const value of [1.123, -1, 1000000]) {
    await assert.rejects(run({ ...input, marks: [{ ...converted, scaled: true, marks_obtained: value }] }), /whole numbers/)
  }
  assert.equal(writes.length, 2)
  assert.equal(logs[0].metadata.student_count, 2)
  assert.doesNotMatch(JSON.stringify(logs), /marks_obtained|Anna|signed/)
})

test('bootstrap, assigned writes, limits, mixed-roster rollback and revoked delivery', async t => {
  const db = await openFinalDatabase()
  t.after(() => db.close())
  const f = await fixture(db, 74)
  const cleanup = require('node:fs').readFileSync(require.resolve('../supabase/migrations/20261220020000_remove_redundant_register_number.sql'), 'utf8')
  await db.exec(cleanup)
  assert.equal((await db.query('select register_number from public.students where id=$1', [f.students[0]])).rows[0].register_number, 'REVIEW74_0')
  const delivery = (await db.query('select id from current_teacher_course_assignments where teacher_id=$1', [f.teacher])).rows[0].id
  const component = { id: uid(507), name: 'Seminar', type: 'Presentation', maximum_marks: 10, revision: null, deleted: false }
  const batch = async (components, marks, actor = f.teacher) => (await db.query(
    'select public.save_assessment_book($1,$2,$3,$4::jsonb) result',
    [actor, f.course, delivery, JSON.stringify({ action: 'batch', components, marks })])).rows[0].result
  await db.exec('set role authenticated')
  await assert.rejects(batch([component], []), /permission denied/)
  await assert.rejects(db.query('select * from assessment_marks'), /permission denied/)
  await db.exec('set role service_role')
  const initial = value => batch([component], [{ student_id: f.students[0], component_id: component.id, marks_obtained: value }])
  await assert.rejects(initial(-1), /check constraint/)
  await initial(8.5)
  const first = { ...component, name: 'Exam', revision: 0, deleted: false }
  const second = { ...first, id: uid(508), name: 'Viva', revision: null }
  const cell = (c, marks_obtained) => ({ component_id: c.id, student_id: f.students[0], marks_obtained })
  const both = [first, second]
  await assert.rejects(batch(both, [], f.hod), /assignment/)
  await assert.rejects(batch(both, [cell(first, 6), cell(second, 11)]), /maximum/)
  await assert.rejects(batch(both, [{ ...cell(first, 6), student_id: uid(99) }]), /Roster/)
  await assert.rejects(batch([{ ...first, maximum_marks: 5 }], []), /maximum/)
  assert.deepEqual((await db.query('select name from assessment_components')).rows, [{ name: 'Seminar' }])
  const result = await batch(both, [cell(first, 6), cell(second, 0)])
  assert.deepEqual(result.revisions, { [first.id]: 1, [second.id]: 0 })
  await assert.rejects(batch(both, [cell(first, 8)]), /changed/)
  await assert.rejects(db.query('select public.write_assessment($1::uuid,$2::uuid,$3::uuid,$4::jsonb)',
    [f.teacher,f.course,delivery,JSON.stringify({action:'save',component_id:first.id,marks:[cell(first,8)]})]), /does not exist/)
  assert.equal((await db.query('select marks_obtained::float8 as score from assessment_marks where component_id=$1',[first.id])).rows[0].score,6)
  await batch([{ ...first, revision: 1 }, { id: second.id, deleted: true, revision: 0 }], [cell(first, null)])
  assert.deepEqual((await db.query('select name from assessment_components')).rows, [{ name: 'Exam' }])
  assert.equal((await db.query('select * from assessment_marks')).rows.length, 0)
  await db.exec('reset role')
  await db.query('delete from teacher_course_assignments where id=$1', [delivery])
  await assert.rejects(batch([{ ...first, revision: 2 }], [cell(first,2)]), /assignment/)
})
