const { test, expect } = require('@playwright/test')
const ExcelJS = require('exceljs')

test('teacher saves marks, describes selections and downloads the verified sheet', async ({ page }) => {
  const student = { id: 's1', full_name: '=Student', department: 'English', cap_application_number: 'REG42' }
  const calls = []
  page.on('pageerror', error => { throw error })
  await page.route('**/api/assessments/paper/delivery', async route => {
    const input = route.request().postDataJSON()
    if (input.prompt === 'Take one') return route.fulfill({ status: 400, json: {
      clarification: true, message: 'Should I include Exam or Viva?' } })
    calls.push(input)
    const responses = {
      load: { aiEnabled: true, components: [{ name: 'Exam', type: 'Exam', id: 'a', maximum_marks: 20, revision: 0 }],
        students: [student], marks: [{ student_id: 's1', component_id: 'a', marks_obtained: 17 }] },
      batch: { revisions: Object.fromEntries((input.components ?? []).map(c => [c.id, 1])) },
      generate: { aiExplanation: 'I counted only the Viva for each student.', explanation: ['Always include Viva.', 'Leave out Exam.'], columns: calls[1]?.components, results: [{ student, components: ['Viva'],
        scores: [16, 9], selected: [calls[1]?.components[1]?.id], final: 45 }] },
    }
    await route.fulfill({ json: responses[input.action] })
  })
  await page.route('**/api/faculty/courses', route => route.fulfill({ json: {
    teacherName: 'Teacher', courses: [{ id: 'paper', delivery_id: 'delivery', course_code: 'CS101',
      title: 'Computing', semester: 1, academic_year: '2026-27' },
      { id: 'other', delivery_id: 'other', course_code: 'CS102', title: 'Databases', semester: 1, academic_year: '2026-27' }],
  } }))
  await page.route('**/api/attendance/period/teacher-schedule*', route => route.fulfill({ json: {} }))
  await page.goto('/dashboard/teacher')
  const click = name => page.getByRole('button', { name }).click()
  await click('Internal Assessments')
  await click('Manage components for CS101')
  await click('Add component')
  await page.getByLabel('Component name').last().fill('Viva')
  await page.getByLabel('Type', { exact: true }).last().fill('Viva')
  await page.getByLabel('Maximum').last().fill('10')
  await click('Apply changes')
  await expect(page.getByRole('cell', { name: 'REG42', exact: true })).toBeVisible()
  await page.getByLabel('Viva for =Student').fill('9')
  await page.getByLabel('Exam for =Student').fill('16')
  await click('Databases')
  await expect(page.getByRole('dialog', { name: 'Unsaved changes' })).toBeVisible()
  await click('Stay')
  await click('Weekly Timetable')
  await click('Stay')
  await expect(page.getByLabel('Viva for =Student')).toHaveValue('9')
  expect(calls.map(call => call.action)).toEqual(['load', 'batch'])
  expect(calls[1].marks).toEqual([])
  await click('Save marks')
  await click('Final Marksheet')
  await expect(page.getByText('Selection rules')).toHaveCount(0)
  await page.getByLabel('Instructions for AI').fill('Take one')
  await click('Generate final marks')
  await expect(page.getByRole('alert')).toContainText('Should I include Exam or Viva?')
  await expect(page.getByText('Download Excel')).toHaveCount(0)
  const prompt = 'Take only Viva.'
  await page.getByLabel('Instructions for AI').fill(prompt)
  await click('Generate final marks')
  await expect(page.getByText('45', { exact: true })).toBeVisible()
  await expect(page.getByText('AI needs clarification')).toHaveCount(0)
  const interpretation = page.getByLabel('AI interpretation')
  await expect(interpretation.getByRole('heading', { name: 'AI explanation' })).toBeVisible()
  await expect(interpretation).toContainText('I counted only the Viva for each student.')
  await expect(interpretation.getByRole('heading', { name: 'Verified selection rules' })).toBeVisible()
  await expect(interpretation).toContainText('Leave out Exam.')
  expect(calls.map(call => call.action)).toEqual(['load', 'batch', 'batch', 'generate'])
  const viva = calls[1].components[1].id
  expect(calls[2].marks).toEqual([{ student_id: 's1', component_id: 'a', marks_obtained: 16 },
    { student_id: 's1', component_id: viva, marks_obtained: 9 }])
  expect(calls[3]).toEqual({ action: 'generate', prompt })
  const pending = page.waitForEvent('download')
  await click('Download Excel')
  const download = await pending
  expect(download.suggestedFilename()).toBe('CS101-internal-marks.xlsx')
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile(await download.path())
  const sheet = workbook.worksheets[0]
  expect(sheet.getRow(1).values.slice(1)).toEqual(['Sl. No.', 'Name', 'Register number', 'Exam', 'Viva', 'Total / 50'])
  expect(sheet.getRow(2).values.slice(1)).toEqual([1, '=Student', 'REG42', 16, 9, 45])
  expect(sheet.getCell('D2').border?.top).toBeUndefined()
  for (const side of ['top', 'right', 'bottom', 'left']) {
    expect(sheet.getCell('E2').border[side].color.argb).toBe('FF008568')
  }
  await page.getByLabel('Instructions for AI').fill('Take only Exam')
  await expect(page.getByLabel('AI interpretation')).toHaveCount(0)
  await expect(page.getByText('Download Excel')).toHaveCount(0)
  await page.getByRole('button', { name: 'Marks', exact: true }).click()
  await click('Manage components for CS101')
  await page.getByLabel('Component name').first().fill('Midterm')
  await click('Delete Viva')
  await click('Remove component')
  await click('Apply changes')
  const midterm = page.getByLabel('Midterm for =Student')
  await expect(midterm).toHaveValue('16')
  await midterm.click()
  await midterm.fill('')
  await expect(page.getByRole('button', { name: 'Save marks' })).toBeEnabled()
  await click('Weekly Timetable')
  await click('Save and leave')
  await expect(page.getByRole('region', { name: 'Internal assessment', exact: true })).toHaveCount(0)
  expect(calls[4].components[0].name).toBe('Midterm')
  expect(calls[4].components[1]).toEqual({ id: viva, revision: 1, deleted: true })
  expect(calls[4].marks).toEqual([])
  expect(calls[5].components).toEqual([calls[4].components[0]])
  expect(calls[5].marks).toEqual([{ student_id: 's1', component_id: 'a', marks_obtained: null }])
  await click('Internal Assessments')
  await expect(page.getByLabel('Midterm for =Student')).toHaveValue('')
  expect(calls.filter(c => c.action === 'load')).toHaveLength(1)
  await click('Reload marks')
  await page.getByLabel('Exam for =Student').fill('10')
  await click('Weekly Timetable')
  await click('Discard and leave')
  await expect(page.getByRole('region', { name: 'Internal assessment', exact: true })).toHaveCount(0)
  expect(calls.map(c => c.action)).toEqual(['load', 'batch', 'batch', 'generate', 'batch', 'batch', 'load'])
})

test('component retries and saves leave mark drafts independent', async ({ page }) => {
  const writes = []
  await page.route('**/api/faculty/courses', route => route.fulfill({ json: {
    teacherName: 'Teacher', courses: [{ id: 'paper', delivery_id: 'delivery', course_code: 'CS101',
      title: 'Computing', semester: 1, academic_year: '2026-27' }],
  } }))
  await page.route('**/api/attendance/period/teacher-schedule*', route => route.fulfill({ json: {} }))
  await page.route('**/api/assessments/paper/delivery', route => {
    const input = route.request().postDataJSON()
    if (input.action === 'load') return route.fulfill({ json: {
      aiEnabled: true, components: [{ name: 'Exam', type: 'Exam', id: 'a', maximum_marks: 20, revision: 0 }],
      students: [{ id: 's1', full_name: 'Anita', department: 'English', cap_application_number: 'REG11' }],
      marks: [{ student_id: 's1', component_id: 'a', marks_obtained: 17 }],
    } })
    writes.push(input)
    return route.fulfill(writes.length === 1
      ? { status: 409, json: { message: 'The mark book changed.' } }
      : { json: { revisions: { a: 1 } } })
  })
  await page.goto('/dashboard/teacher')
  const click = name => page.getByRole('button', { name }).click()
  await click('Internal Assessments')
  await click('Computing')
  await page.getByLabel('Exam for Anita').fill('18')
  await click('Manage components for CS101')
  await page.getByLabel('Component name').fill('Midterm')
  await page.getByLabel('Maximum').fill('16')
  await click('Apply changes')
  const alert = page.getByRole('dialog').getByRole('alert')
  await expect(alert).toContainText('A saved mark exceeds')
  expect(writes).toHaveLength(0)
  await page.getByLabel('Maximum').fill('20')
  await click('Apply changes')
  await expect(alert).toContainText('The mark book changed')
  await expect(page.getByLabel('Component name')).toHaveValue('Midterm')
  await click('Apply changes')
  await expect(page.getByLabel('Midterm for Anita')).toHaveValue('18')
  await click('Discard edits')
  await expect(page.getByLabel('Midterm for Anita')).toHaveValue('17')
  await expect(page.getByRole('button', { name: 'Save marks' })).toBeDisabled()
  expect(writes.map(write => write.marks)).toEqual([[], []])
})

test('focus entry, whole numbers, tab-scoped drafts and mark book cache', async ({ page }) => {
  test.setTimeout(60000)
  await page.setViewportSize({ width: 360, height: 720 })
  const loads = []
  const courses = ['Computing', 'Networks'].map((title, i) => ({
    title, id: 'paper' + i, delivery_id: 'delivery' + i, course_code: 'CS10' + i, semester: 1, academic_year: '2026-27',
  }))
  await page.route('**/api/faculty/courses', route => route.fulfill({ json: { teacherName: 'Teacher', courses } }))
  await page.route('**/api/attendance/period/teacher-schedule*', route => route.fulfill({ json: {} }))
  await page.route('**/api/assessments/**', route => {
    loads.push(route.request().postDataJSON().action)
    return route.fulfill({ json: {
      aiEnabled: true, teacherId: 'teacher-1',
      components: [{ name: 'Exam', type: 'Exam', id: 'a', maximum_marks: 20, revision: 0 }],
      students: ['Asha','Ben'].map((full_name, i) => ({ id: 's' + i, full_name, department: 'IT', cap_application_number: 'REG' + i })),
      marks: [{ student_id: 's1', component_id: 'a', marks_obtained: 17 }],
    } })
  })
  const click = name => page.getByRole('button', { name }).click()
  const open = async () => {
    await page.goto('/dashboard/teacher')
    await click('Internal Assessments')
    await click('Computing')
    await click('Final Marksheet')
  }
  const box = page.getByLabel('Instructions for AI')
  await open()
  const tabs = page.getByRole('navigation').getByRole('button')
  expect(new Set(await tabs.evaluateAll(els => els.map(el => el.offsetTop))).size).toBe(1)
  await box.fill('Always include Exam.')
  expect(await page.evaluate(() => Object.values(localStorage).includes('Always include Exam.'))).toBe(false)
  expect(await page.evaluate(() => Object.values(sessionStorage).includes('Always include Exam.'))).toBe(true)
  await page.getByLabel('Switch paper').selectOption('delivery1')
  await click('Final Marksheet')
  await expect(box).toHaveValue('')
  await page.getByLabel('Switch paper').selectOption('delivery0')
  await click('Final Marksheet')
  await expect(box).toHaveValue('Always include Exam.')
  expect(loads).toEqual(['load', 'load'])
  await open()
  await expect(box).toHaveValue('Always include Exam.')
  await page.getByRole('button', { name: 'Marks', exact: true }).click()
  await click('Manage components for CS100')
  await page.getByLabel('Maximum').fill('2.5')
  await expect(page.getByLabel('Maximum')).toHaveValue('20')
  await click('Close settings')
  const first = page.getByLabel('Exam for Asha')
  await first.fill('2.5')
  await expect(first).toHaveValue('')
  await first.fill('12')
  await first.press('Enter')
  const second = page.getByLabel('Exam for Ben')
  await expect(second).toBeFocused()
  expect(await second.evaluate(el => el.value.substring(el.selectionStart, el.selectionEnd))).toBe('17')
  await click('Focus on Exam')
  const dialog = page.getByRole('dialog', { name: 'Focus on Exam' })
  await expect(dialog.getByRole('columnheader')).toHaveCount(2)
  await expect(dialog.getByLabel('Exam for Asha')).toHaveValue('12')
  await dialog.getByLabel('Exam for Asha').press('Enter')
  await expect(dialog.getByLabel('Exam for Ben')).toBeFocused()
  await page.keyboard.type('19')
  await click('Done')
  await expect(second).toHaveValue('19')
  await expect(page.getByRole('button', { name: 'Reload marks' })).toBeDisabled()
  expect(loads).toEqual(['load', 'load', 'load'])
})

test('assessment drafts stay with the teacher and tab, and disabled AI leaves mark entry available', async ({ context, page }) => {
  let teacherId = 'first', aiEnabled = true
  const courses = [{ title:'Computing', id:'paper', delivery_id:'delivery', course_code:'CS100', semester:1, academic_year:'2026-27' }]
  await context.route('**/api/faculty/courses', route => route.fulfill({ json:{ teacherName:'Teacher', courses } }))
  await context.route('**/api/attendance/period/teacher-schedule*', route => route.fulfill({ json:{} }))
  await context.route('**/api/assessments/**', route => route.fulfill({ json:{
    teacherId, aiEnabled, components:[{ id:'a', name:'Exam', type:'Exam', maximum_marks:20, revision:0 }],
    students:[{ id:'s1', full_name:'Asha', department:'IT', cap_application_number:'REG1' }], marks:[],
  } }))
  const open = async tab => {
    await tab.goto('/dashboard/teacher')
    for (const name of ['Internal Assessments','Computing','Final Marksheet']) {
      await tab.getByRole('button',{ name }).click()
    }
    return tab.getByLabel('Instructions for AI')
  }
  await (await open(page)).fill('Include Exam.')
  teacherId = 'second'
  await expect(await open(page)).toHaveValue('')
  teacherId = 'first'
  await page.close()
  const fresh = await context.newPage()
  await expect(await open(fresh)).toHaveValue('')
  aiEnabled = false
  await expect(await open(fresh)).toBeDisabled()
  await expect(fresh.getByText(/AI generation is disabled/)).toBeVisible()
  await expect(fresh.getByRole('button',{ name:'Generate final marks' })).toBeDisabled()
  await fresh.getByRole('button',{ name:'Marks', exact:true }).click()
  await expect(fresh.getByLabel('Exam for Asha')).toBeEditable()
})

test('conducted maximum is local to the teacher and column, only converted scores are saved', async ({ page }, info) => {
  test.setTimeout(60000)
  await page.setViewportSize({ width: 375, height: 812 })
  const courses = [{ title: 'Computing', id: 'paper', delivery_id: 'term', course_code: 'IT101', semester: 3, academic_year: '2026-27' }]
  const components = ['Exam', 'Viva'].map(name => ({ id: name, name, type: name, maximum_marks: 10, revision: 0 }))
  const students = ['Asha', 'Ben'].map(full_name => ({ id: full_name, full_name, department: 'IT', cap_application_number: full_name }))
  const writes = []
  let teacherId = 'teacher-1'
  let marks = [{ student_id: 'Ben', component_id: 'Exam', marks_obtained: 6 }]
  await page.route('**/api/faculty/courses', route => route.fulfill({ json: { teacherName: 'Teacher', courses } }))
  await page.route('**/api/attendance/period/teacher-schedule*', route => route.fulfill({ json: {} }))
  await page.route('**/api/assessments/**', route => {
    const input = route.request().postDataJSON()
    if (input.action === 'load') return route.fulfill({ json: { aiEnabled: true, teacherId, components, students, marks } })
    writes.push(input)
    for (const mark of input.marks) {
      marks = marks.filter(m => m.component_id !== mark.component_id || m.student_id !== mark.student_id)
      if (mark.marks_obtained !== null) marks.push(mark)
    }
    return route.fulfill({ json: { revisions: { Exam: 0, Viva: 0 } } })
  })
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const open = async () => {
    await page.goto('/dashboard/teacher')
    await click('Internal Assessments')
    await page.getByRole('button', { name: /Computing/ }).first().click()
  }
  const scale = page.getByLabel('Scale marks for Exam')
  const maximum = page.getByLabel('Conducted maximum for Exam')
  const entry = page.getByLabel('Exam for Asha')
  await open()
  await expect(scale).not.toBeChecked()
  await scale.click()
  await expect(maximum).toBeFocused()
  await expect(scale).toBeChecked()
  await expect(scale).toHaveText('On')
  await page.screenshot({ path: info.outputPath('scale-bar.png'), fullPage: true })
  await maximum.fill('0')
  await expect(entry).toBeDisabled()
  await maximum.fill('20')
  await expect(page.getByLabel('Exam for Ben')).toHaveValue('12')
  await entry.fill('21')
  await click('Save marks')
  await expect(page.getByRole('alert')).toContainText('0 to 20')
  await entry.fill('17')
  await expect(scale).toBeDisabled()
  const tip = page.getByRole('tooltip')
  await scale.hover({ force: true })
  await expect(tip).toContainText('Save or discard your edits')
  const bounds = await tip.boundingBox()
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(375)
  await page.mouse.move(0, 0)
  await expect(tip).toBeHidden()
  await expect(page.getByText('→ 8.5 / 10')).toBeVisible()
  await click('Focus on Viva')
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Scale marks for Viva').click()
  await dialog.getByLabel('Conducted maximum for Viva').fill('3')
  await dialog.getByLabel('Viva for Asha').fill('2')
  await dialog.getByLabel('Scale marks for Viva').hover({ force: true })
  await expect(dialog.getByRole('tooltip')).toContainText('unsaved marks')
  await page.mouse.move(0, 0)
  await expect(dialog.getByText('→ 6.67 / 10')).toBeVisible()
  await page.screenshot({ path: info.outputPath('scale.png') })
  await click('Done')
  expect(writes).toHaveLength(0)
  await click('Save marks')
  await expect(page.getByText('Marks saved.')).toBeVisible()
  expect(writes[0].marks).toEqual([
    { component_id: 'Exam', student_id: 'Asha', marks_obtained: 8.5, scaled: true },
    { component_id: 'Viva', student_id: 'Asha', marks_obtained: 6.67, scaled: true },
  ])
  await open()
  await expect(maximum).toHaveValue('20')
  await expect(entry).toHaveValue('17')
  await expect(page.getByLabel('Viva for Asha')).toHaveValue('2')
  await scale.click()
  await expect(entry).toHaveValue('8.5')
  await page.getByLabel('Exam for Ben').fill('0')
  await click('Save marks')
  await expect(page.getByText('Marks saved.')).toBeVisible()
  expect(writes[1].marks).toEqual([{ component_id: 'Exam', student_id: 'Ben', marks_obtained: 0 }])
  await open()
  await expect(scale).not.toBeChecked()
  await scale.click()
  await expect(maximum).toHaveValue('20')
  await entry.fill('')
  await click('Save marks')
  await expect(page.getByText('Marks saved.')).toBeVisible()
  expect(writes[2].marks[0].marks_obtained).toBeNull()
  teacherId = 'teacher-2'
  await open()
  await expect(scale).not.toBeChecked()
})
