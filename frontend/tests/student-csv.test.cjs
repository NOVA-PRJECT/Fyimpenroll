const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readStudentCsv } = require('../src/core/student-csv.ts')

const header = 'full_name,register_number,academic_year_joined,current_semester,email'
const row = '"Example, Student",S1,2026,1,s1@example.test'
const csv = text => new File([text], 'students.CSV')

test('CSV preview accepts 100 records with quoted commas and blank lines', async () => {
  const file = csv(['\uFEFF' + header, ...Array(100).fill(row)].join('\r\n\r\n'))
  const result = await readStudentCsv(file)
  assert.equal(result.rows.length, 100)
  assert.equal(result.rows[99].full_name, 'Example, Student')
})

test('CSV preview rejects oversized batches, including blank-line separated records', async () => {
  for (const count of [101, 200]) {
    for (const separator of ['\n', '\n\n']) {
      const file = csv([header, ...Array(count).fill(row)].join(separator))
      await assert.rejects(readStudentCsv(file), /Maximum 100/)
    }
  }
})

test('CSV extension and byte limits are checked before reading', async () => {
  const text = () => assert.fail('should not read file contents')
  await assert.rejects(readStudentCsv({ name: 'a.xls', size: 1, text }), /CSV file only/)
  await assert.rejects(readStudentCsv({ name: 'a.csv', size: 262145, text }), /256 KB/)
})

test('CSV preview rejects empty, missing, duplicated and malformed fields', async () => {
  await assert.rejects(readStudentCsv(csv(header + '\n')), /empty/)
  await assert.rejects(readStudentCsv(csv('full_name\nExample')), /Missing required/)
  for (const text of [header + ',email\n' + row + ',duplicate', header + '\na,b', header + '\n"unclosed']) {
    await assert.rejects(readStudentCsv(csv(text)), /Check the CSV/)
  }
})
