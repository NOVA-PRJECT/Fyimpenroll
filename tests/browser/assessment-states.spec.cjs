const { test, expect } = require('@playwright/test')

for (const [theme, width] of [['light', 1280], ['dark', 375], ['light', 360], ['dark', 1024]]) {
  test(`assessment empty states, validation and recovery at ${width} in ${theme} mode`, async ({ page }, info) => {
    test.setTimeout(60000)
    await page.setViewportSize({ width, height: 850 })
    const click = name => page.getByRole('button', { name }).click()
    const capture = async name => {
      await page.screenshot({ path: info.outputPath(name + '.png'), fullPage: true })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    }
    const courses = ['Database Management Systems', 'Operating Systems'].map((title, i) => ({
      title, id: 'course' + i, delivery_id: 'term' + i, course_code: 'CS10' + i,
      semester: 3, academic_year: '2026-27', enrolled_count: i ? 0 : 3,
    }))
    const components = ['Internal exam', 'Assignment 1', 'Seminar', 'Viva'].map((name, i) => ({
      id: String(i), name, type: i ? 'Activity' : 'Exam', maximum_marks: i ? 10 : 20, revision: 0,
    }))
    const students = ['Anita Thomas', 'Rahul Kumar', 'Sara Joseph'].map((full_name, i) => ({
      id: 's' + i, full_name, cap_application_number: '240032' + i, department: 'Computing',
    }))
    let attempts = 0
    await page.route('**/api/attendance/period/teacher-schedule*', route => route.fulfill({ json: {} }))
    await page.route('**/api/faculty/courses', route => route.fulfill({ json: { teacherName: 'Teacher', courses } }))
    await page.route('**/api/assessments/**', route => {
      const { action } = route.request().postDataJSON()
      if (action === 'generate') return route.fulfill({ status: 400, json: { message: 'Missing marks', missing: ['0'] } })
      if (route.request().url().endsWith('term1')) return route.fulfill({ json: { components: [], students: [], marks: [] } })
      if (action === 'batch' || !attempts++) return route.fulfill({ status: 500, json: {} })
      return route.fulfill({ json: { components, students, marks: [{ student_id: 's1', component_id: '0', marks_obtained: 16 }] } })
    })
    await page.goto('/dashboard/teacher')
    await page.evaluate(mode => document.documentElement.dataset.theme = mode, theme)
    await click('Internal Assessments')
    await expect(page.getByText('Select a paper to get started')).toBeVisible()
    await capture('choose')
    await click('Operating Systems')
    await expect(page.getByText('No components yet')).toBeVisible()
    await expect(page.getByText('No students enrolled')).toBeVisible()
    await click('Final Marksheet')
    await expect(page.getByLabel('Instructions for Gemini')).toBeVisible()
    if (width < 820) await page.getByLabel('Switch paper').selectOption('term0')
    else await click('Database Management Systems')
    await click('Retry')
    await expect(page.getByRole('cell', { name: 'Anita Thomas' })).toBeVisible()
    await capture('marks')
    const first = await page.getByLabel('Internal exam for Anita Thomas').boundingBox()
    const scroller = await page.getByRole('region', { name: 'Student marks' }).boundingBox()
    expect(first.x + first.width).toBeLessThanOrEqual(scroller.x + scroller.width)
    await click('Manage components for CS100')
    await capture('settings')
    await page.getByLabel('Component name').first().fill('Assignment 1')
    await click('Apply changes')
    await expect(page.getByRole('alert')).toContainText('already used')
    await click('Close settings')
    await click('Discard')
    await click('Final Marksheet')
    await expect(page.getByRole('button', { name: 'Generate final marks' })).toBeDisabled()
    await page.getByLabel('Instructions for Gemini').fill('Include the internal exam.')
    await capture('prompt')
    await click('Generate final marks')
    await click('Review missing marks')
    await expect(page.getByText('Rahul Kumar')).toHaveCount(0)
    await expect(page.getByRole('columnheader', { name: /Seminar/ })).toHaveCount(0)
    await page.getByLabel('Find a student').fill('2400320')
    await expect(page.getByText('Sara Joseph')).toHaveCount(0)
    const mark = page.getByLabel('Internal exam for Anita Thomas')
    await mark.fill('21')
    await expect(mark).toHaveAttribute('aria-invalid', 'true')
    await click('Save all changes')
    await expect(page.getByRole('alert')).toContainText('Anita Thomas')
    await capture('error')
    await mark.fill('20')
    await click('Final Marksheet')
    await expect(page.getByLabel('Instructions for Gemini')).toHaveValue('Include the internal exam.')
    await expect(page.getByRole('button', { name: 'Generate final marks' })).toBeDisabled()
    await click('Return to marks')
    await click('Save all changes')
    await expect(page.getByRole('alert')).toContainText('Your edits are still here')
    await expect(mark).toHaveValue('20')
  })
}

test('failed assignment list can be refreshed and distinguishes an empty list', async ({ page }) => {
  let attempts = 0
  await page.route('**/api/attendance/period/teacher-schedule*', route => route.fulfill({ json: {} }))
  await page.route('**/api/faculty/courses', route => route.fulfill(attempts++
    ? { json: { courses: [] } } : { status: 500, json: {} }))
  await page.goto('/dashboard/teacher')
  await page.getByRole('button', { name: 'Internal Assessments' }).click()
  await expect(page.getByRole('alert')).toContainText('Could not load your assigned papers')
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByText('No assigned papers yet')).toBeVisible()
})
