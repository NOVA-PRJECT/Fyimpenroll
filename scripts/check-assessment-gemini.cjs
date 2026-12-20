// Run from the repository root after npm run build:backend.
// Only this process uses Gemini. No database or FYIMP server is involved.
const { randomUUID } = require('node:crypto')
const assert = require('node:assert/strict')
const { selectComponents, calculateSheet } = require('../backend/dist/modules/faculty/assessment-selection')

async function check() {
  if (!process.env.GEMINI_API_KEY?.trim()) {
    throw new Error('Set GEMINI_API_KEY in backend/.env to run the synthetic test.')
  }

  const students = ['Example A', 'Example B'].map(full_name => ({ id: randomUUID(), full_name }))
  const components = [10, 20, 10].map((maximum_marks, index) => ({
    id: randomUUID(), maximum_marks, name: 'Example ' + index, type: 'Practice',
  }))
  const marks = [[9, 12, 7], [4, 19, 8]].flatMap((row, i) => row.map((marks_obtained, j) => ({
    student_id: students[i].id, component_id: components[j].id, marks_obtained,
  })))
  const selected = await selectComponents(students, components, marks,
    'Take the better of Example 0 and Example 1. Always include Example 2.')
  assert.deepEqual(calculateSheet(selected, components, marks).map(r => r.final), [40, 45])
  console.log('Passed. Gemini selected different components for two fictional students. FYIMP calculated 40 and 45 out of 50.')
}

check().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
