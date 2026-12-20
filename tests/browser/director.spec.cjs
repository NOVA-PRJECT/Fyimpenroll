const { test, expect } = require('@playwright/test')

for (const [width, theme] of [[320, 'light'], [390, 'dark'], [768, 'light'], [1024, 'dark'], [1440, 'light']]) {
  test('director dashboard at ' + width + ' in ' + theme, async ({ page }, info) => {
    test.setTimeout(60000)
    await page.setViewportSize({ width, height: width < 400 ? 660 : 840 })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const mock = (url, json) => page.route('**/api/' + url, route => route.fulfill({ json }))
    await mock('director/settings', {
      directorName: 'Director of Academic Programmes', campusId: 'campus',
      campusName: 'University Centre for Science, Technology and Management Studies',
      settings: { deadline: '2099-01-10T13:00:00Z', last_promoted_at: null, term_version: 1 },
    })
    await mock('director/attendance-settings', { settings: { center_latitude: 12, center_longitude: 75, radius_meters: 150 } })
    await mock('admin/campus/graduation-candidates', { candidates: [
      { id: 'one', full_name: 'Example Student', cap_application_number: 'REG123456789', departments: { name: 'Computer Science and Information Technology' } },
    ] })
    await mock('allocation/status*', { run: width === 390 ? { status: 'completed', fully_allocated: 15 } : null })
    await mock('timetable/constraints*', { campusId: 'campus', rules: [] })
    await mock('timetable/job-status*', { status: 'idle' })
    const dept = { id: 'dept', name: 'Computer Science and Information Technology', code: 'CS' }
    const entry = { id: 'slot', courseId: 'one', courseCode: 'CS101', courseName: 'Introduction to software development',
      teacherId: 'teacher', departmentId: dept.id, departmentName: dept.name, departmentCode: dept.code, day: 1, period: 1,
      startTime: '09:00', endTime: '10:00', isLabBlock: false, status: 'draft' }
    await mock('timetable/entries*', { entries: width === 320 ? [] : [entry], conflicts: [], departments: [dept],
      manualDraft: width !== 320, manualMode: 'follow_rules' })
    const click = name => page.getByRole('button', { name }).click()
    const check = async name => {
      expect(errors).toEqual([])
      if (width === 320 || width === 390 || width === 1440) {
        await page.screenshot({ path: info.outputPath(name + '.png'), fullPage: true })
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth), name).toBeLessThanOrEqual(width)
      const overflow = await page.locator('button:visible,input:visible,select:visible,a:visible').evaluateAll(nodes =>
        nodes.filter(el => el.getBoundingClientRect().right > window.innerWidth + 1 || el.getBoundingClientRect().left < -1)
          .map(el => el.textContent || el.id))
      expect(overflow, name).toEqual([])
    }
    const tab = async name => {
      if (width <= 900) await click('Open dashboard menu')
      await page.getByRole('navigation').getByRole('button', { name }).click()
    }
    await page.goto('/dashboard/director')
    await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme)
    await expect(page.getByLabel('Registration deadline (IST)')).toBeVisible()
    await check('registration')
    await click('+7 days')
    await click('Discard deadline edit')
    await expect(page.getByLabel('Registration deadline (IST)')).toHaveValue(/2099/)
    await click('Close Registration Immediately')
    await check('confirm')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await tab('Semester Promotion')
    await click('Promote All Students')
    await check('promotion')
    await click('Continue')
    await check('final-review')
    await tab('Graduation Deletion')
    await page.getByLabel('Select Example Student').check()
    await click('Review selected accounts')
    await check('graduation')
    await tab('Course Allocation')
    await expect(page.getByRole('button', { name: /Run Course Allocation|Allocation Completed/ })).toBeVisible()
    await check('allocation')
    if (width !== 390) {
      await click('Run Course Allocation')
      await expect(page.getByRole('dialog')).toBeVisible()
      await check('allocation-confirm')
      await click('Cancel')
    }
    await tab('Campus Sign-In')
    await expect(page.getByLabel('Campus centre latitude')).toBeVisible()
    await check('attendance')
    await tab('Timetable Generator')
    await check('generator')
    if (width !== 320) {
      await mock('director/settings', { settings: { deadline: null } })
      await mock('timetable/manual?*', {
        entries: [entry], courses: [{ ...entry, courseTitle: entry.courseName, enrolledDepartmentIds: [], theoryHours: 1, practicalHours: 0 }],
        departments: [dept], parallelGroups: [], mode: 'follow_rules', reason: '', published: false, saved: false,
        report: { blockingViolations: [], violations: [], warnings: [], remaining: [], unscheduledPeriods: 0 },
      })
    }
    await page.getByRole('link', { name: /Open timetable generator/i }).click()
    await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme)
    await expect(page.getByRole('button', { name: /Scheduling Rules/ })).toBeEnabled()
    await check('timetable')
    if (width !== 320) {
      await click('Open manual editor')
      await expect(page.getByText('Timetable review', { exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Close editor' })).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth), 'manual editor').toBeLessThanOrEqual(width)
      await click('Close editor')
      await click('Export Excel')
      await expect(page.getByText('Select Export Scope')).toBeVisible()
      await check('export')
      await click('Cancel')
    }
    await click('Scheduling Rules')
    await expect(page.getByRole('dialog')).toBeVisible()
    await check('rules')
    await click('Add availability rule')
    await check('availability')
    await click('Add category rule')
    await check('category')
  })
}

test('director can retry unavailable data and dismiss a confirmation in landscape', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 320 })
  let settings = 0
  let graduation = 0
  await page.route('**/api/director/settings', route => route.fulfill(settings++
    ? { json: { settings: { deadline: '2099-01-10T13:00:00Z', term_version: 1 } } }
    : { status: 500, json: {} }))
  await page.route('**/api/admin/campus/graduation-candidates', route => route.fulfill(graduation++
    ? { json: { candidates: [] } }
    : { status: 500, json: { message: 'List unavailable' } }))
  await page.goto('/dashboard/director')
  const click = name => page.getByRole('button', { name }).click()
  await expect(page.getByRole('alert')).toContainText('Campus settings')
  await expect(page.getByLabel('Registration deadline (IST)')).toBeHidden()
  await click('Try again')
  await click('Close Registration Immediately')
  await click('Cancel')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await click('Open dashboard menu')
  await click('Graduation Deletion')
  await expect(page.getByRole('alert')).toContainText('List unavailable')
  await expect(page.getByText(/No semester-11 students/)).toHaveCount(0)
  await click('Refresh list')
  await expect(page.getByText(/No semester-11 students/)).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})
