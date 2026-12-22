const fs = require('node:fs')
const { randomUUID } = require('node:crypto')

function lockingSql(rollback = false) {
  return fs.readFileSync(require.resolve('../../supabase/changes/assessment_locking' +
    (rollback ? '_rollback' : '') + '.sql'), 'utf8')
}

async function markBook(db, f) {
  const delivery = (await db.query('select id from current_teacher_course_assignments where teacher_id=$1', [f.teacher])).rows[0].id
  const id = randomUUID()
  return (client, revision = null, mark = 5) => client.query(
    'select public.save_assessment_book($1,$2,$3,$4::jsonb) as result',
    [f.teacher, f.course, delivery, JSON.stringify({
      action: 'batch',
      components: [{ id, name: 'Quiz', type: 'Exam', maximum_marks: 10, revision, deleted: false }],
      marks: [{ student_id: f.students[0], component_id: id, marks_obtained: mark }],
    })])
}
module.exports = { lockingSql, markBook }
