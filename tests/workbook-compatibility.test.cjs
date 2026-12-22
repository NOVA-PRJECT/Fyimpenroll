const { test } = require('node:test')
const assert = require('node:assert/strict')
const ExcelJS = require('exceljs')
const { renderWorkbook } = require('../backend/dist/modules/credit-ledger/workbook')

test('ExcelJS streams small and worker-generated reports that can be read back', async () => {
  const columns = ['Row', 'Course', 'Semester', 'Credits', 'Registered']
  for (const count of [251, 5001]) {
    const title = 'Report ' + count
    const bytes = await renderWorkbook(title, columns, count, offset =>
      Array.from({ length: Math.min(250, count - offset) }, (_, i) =>
        [offset + i + 1, 'Arts & Science', 2, 4, true]))
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(bytes)
    const sheet = book.getWorksheet(title)
    assert.equal(sheet.rowCount, count + 1)
    assert.deepEqual(sheet.getRow(1).values.slice(1), columns)
    for (const i of [1, 250, 251, count]) {
      assert.deepEqual(sheet.getRow(i + 1).values.slice(1), [i, 'Arts & Science', 2, 4, true])
    }
  }
})
