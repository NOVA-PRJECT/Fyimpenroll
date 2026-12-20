const { test, expect } = require('@playwright/test')
const fs = require('node:fs/promises')

test('teacher creates a component, saves marks, configures groups and downloads the verified sheet', async ({ page }) => {
  const student = { id: 's1', full_name: '=Student', department: 'English' }
  const calls = []
  page.on('pageerror', error => { throw error })
  await page.route('**/api/assessments/paper/delivery', async route => {
    const input = route.request().postDataJSON()
    calls.push(input)
    const responses = {
      load: { components: [{ name: 'Exam', type: 'Exam', id: 'a', maximum_marks: 20 }],
        students: [student], marks: [{ student_id: 's1', component_id: 'a', marks_obtained: 17 }] },
      create: { component: { ...input, id: 'b' } },
      save: { saved: 1 },
      generate: { results: [{ student, components: ['Exam', 'Viva'], final: 41.67 }] },
    }
    await route.fulfill({ json: responses[input.action] })
  })
  await page.route('**/api/faculty/courses', route => route.fulfill({ json: {
    teacherName: 'Teacher', courses: [{ id: 'paper', delivery_id: 'delivery', course_code: 'CS101',
      title: 'Computing', semester: 1, academic_year: '2026-27' }],
  } }))
  await page.route('**/api/attendance/period/teacher-schedule*', route => route.fulfill({ json: {} }))
  await page.goto('/dashboard/teacher')
  const click = name => page.getByRole('button', { name }).click()
  await click('Internal Assessments')
  await click('Open assessments')
  await page.getByLabel('Component name').fill('Viva')
  await page.getByLabel('Type', { exact: true }).fill('Viva')
  await page.getByLabel('Maximum').fill('10')
  await click('Add component')
  await expect(page.getByLabel('Enter marks for')).toHaveValue('b')
  await page.getByLabel('Mark for =Student').fill('8')
  await click('Weekly Timetable')
  await click('Internal Assessments')
  await expect(page.getByLabel('Mark for =Student')).toHaveValue('8')
  await click('Save marks')
  await click('Choose selection rules')
  await page.getByLabel(/What counts/).selectOption('mandatory')
  await page.getByLabel('Exam / 20').check()
  await page.getByLabel('Viva / 10').check()
  await click('Generate marks')
  await expect(page.getByText('41.67')).toBeVisible()
  expect(calls[2]).toEqual({ action: 'save', component_id: 'b', marks: [{ student_id: 's1', marks_obtained: 8 }] })
  expect(calls[3].groups).toEqual([{ mode: 'mandatory', ids: ['a', 'b'], count: 2 }])
  const pending = page.waitForEvent('download')
  await click('Download CSV')
  const download = await pending
  expect(download.suggestedFilename()).toBe('CS101-internal-marks.csv')
  expect(await fs.readFile(await download.path(), 'utf8')).toContain(`"'=Student","English","Exam • Viva","41.67"`)
})
