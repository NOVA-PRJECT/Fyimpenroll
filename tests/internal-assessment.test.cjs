const { test } = require('node:test')
const assert = require('node:assert/strict')
const { openFinalDatabase, fixture, uid } = require('./helpers/final-database.cjs')
const { selectComponents, calculateSheet } = require('../backend/dist/modules/faculty/assessment-selection')
const { AssessmentController } = require('../backend/dist/modules/faculty/assessment.controller')

const students = ['Anna', 'Ben'].map((full_name, i) => ({ id: uid(40 + i), full_name }))
const components = [10, 20, 10, 10, 5, 10].map((maximum_marks, i) =>
  ({ id: uid(i), name: 'Test ' + i, type: 'Exam', maximum_marks }))
const marks = [[9, 15, 8, 0, 4, 7], [4, 20, 5, 6.25, 3, 9]].flatMap((values, i) =>
  values.map((marks_obtained, j) => ({ student_id: students[i].id, component_id: uid(j), marks_obtained })))
const groups = [
  { mode: 'best', ids: [uid(0), uid(1), uid(2)], count: 2 },
  { mode: 'mandatory', ids: [uid(3)], count: 1 },
  { mode: 'alternative', ids: [uid(4), uid(5)], count: 1 },
]
const valid = { row0: [0, 2, 3, 4].map(uid), row1: [1, 2, 3, 5].map(uid) }
function mockAI(t, answer) {
  process.env.ASSESSMENT_AI_URL = 'https://example.invalid'
  process.env.ASSESSMENT_AI_MODEL = 'test'
  return t.mock.method(global, 'fetch', async (_, init) => {
    const payload = JSON.parse(init.body)
    assert.equal(payload.store, false)
    assert.ok(!init.body.includes('Anna') && !init.body.includes(uid(40)))
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(answer) } }] })
  })
}

test('different valid IDs per student, normalized ranking, zero and weighted final out of 50', async t => {
  mockAI(t, valid)
  const selected = await selectComponents(students, components, marks, groups)
  const sheet = calculateSheet(selected, components, marks)
  assert.deepEqual(sheet.map(r => r.final), [30, 40.25])
  assert.deepEqual(sheet[0].components, ['Test 0', 'Test 2', 'Test 3', 'Test 4'])
})

test('rejects missing marks and overlapping groups before sending data', async t => {
  const ai = mockAI(t, valid)
  await assert.rejects(selectComponents(students, components, marks.slice(1), groups), /Anna/)
  await assert.rejects(selectComponents(students, components, marks, [...groups, groups[0]]), /group sizes/)
  assert.equal(ai.mock.callCount(), 0)
})

test('fails closed on partial, foreign, duplicate, extra, lower-ranked or tied out-of-order IDs', async t => {
  const answer = { ...valid }
  mockAI(t, answer)
  for (const ids of [undefined, [0,2,4], [0,2,3,99], [0,2,3,4,4], [0,1,2,3,4], [0,1,3,4], [0,2,3,5]]) {
    answer.row0 = ids?.map(uid)
    await assert.rejects(selectComponents(students, components, marks, groups), /invalid AI/)
  }
  answer.row0 = valid.row0
  answer.final = 50
  await assert.rejects(selectComponents(students, components, marks, groups), /invalid AI/)
  delete answer.final
  answer.row0 = [0,2,3,5].map(uid)
  const tied = marks.map((m,i) => i === 5 ? { ...m, marks_obtained: 8 } : m)
  await assert.rejects(selectComponents(students, components, tied, groups), /invalid AI/)
})

test('generation rechecks authoritative data and audits failure without rules or scores', async t => {
  mockAI(t, valid)
  const logs = []
  const controller = new AssessmentController({}, {}, { log: entry => logs.push(entry) })
  let reads = 0
  controller.snapshot = async () => ({ students, components, marks: ++reads === 1 ? marks : marks.slice(1) })
  const run = role => controller.run(uid(90), uid(91), { role, userId: uid(92) }, { action: 'generate', groups })
  await assert.rejects(run('hod'), /Forbidden/)
  await assert.rejects(run('teacher'), /changed/)
  assert.equal(reads, 2)
  assert.equal(logs[0].status, 'failure')
  assert.doesNotMatch(JSON.stringify(logs), /mandatory|marks_obtained|Anna/)
})

test('bootstrap, assigned writes, limits, mixed-roster rollback and revoked delivery', async t => {
  const db = await openFinalDatabase()
  t.after(() => db.close())
  const f = await fixture(db, 74)
  const delivery = (await db.query('select id from current_teacher_course_assignments where teacher_id=$1', [f.teacher])).rows[0].id
  const write = async (input, actor = f.teacher) => (await db.query(
    'select public.write_assessment($1,$2,$3,$4::jsonb) result',
    [actor, f.course, delivery, JSON.stringify(input)])).rows[0].result
  const create = { action: 'create', name: 'Seminar', type: 'Presentation', maximum_marks: 10 }
  await db.exec('set role authenticated')
  await assert.rejects(write(create), /permission denied/)
  await assert.rejects(db.query('select * from assessment_marks'), /permission denied/)
  await db.exec('set role service_role')
  await assert.rejects(write(create, f.hod), /assignment/)
  const { component } = await write(create)
  const save = (value, extra = []) => write({ action: 'save', component_id: component.id,
    marks: [{ student_id: f.students[0], marks_obtained: value }, ...extra] })
  await save(0)
  await save(8.5)
  await assert.rejects(save(11), /maximum/)
  await assert.rejects(save(-1), /check constraint/)
  await assert.rejects(save(4, [{ student_id: uid(88), marks_obtained: 3 }]), /Roster/)
  assert.deepEqual((await db.query('select marks_obtained::float8 as score from assessment_marks')).rows, [{ score: 8.5 }])
  await db.exec('reset role')
  await db.query('delete from teacher_course_assignments where id=$1', [delivery])
  await assert.rejects(save(2), /assignment/)
})
