const { test, expect } = require('@playwright/test')

for (const [width, theme] of [[320, 'light'], [390, 'dark'], [768, 'light'], [1440, 'light']]) {
  test('student dashboard at ' + width + ' in ' + theme, async ({ page }, info) => {
    test.setTimeout(60000)
    await page.setViewportSize({ width, height: 812 })
    const errors = []
    page.on('pageerror', error => { errors.push(error.message); console.error(error.message) })
    const mock = (url, json) => page.route('**/api/' + url, route => route.fulfill({ json }))
    const course = { slotNumber: 1, id: 'one', courseCode: 'KU03DSCCSE202', title: 'Object Oriented Programming',
      credits: 4, category: 'DSC', departmentName: 'Computer Science and Information Technology', status: 'Confirmed', isConfirmed: true }
    await mock('student/dashboard-summary', {
      studentInfo: { id: 's1', full_name: 'Anita Thomas', department_name: 'Computer Science',
        campus_name: 'University Campus', current_semester: 3, academic_year_joined: '2025-26' },
      hasSubmission: true, hasRegistration: true, allocationCompleted: true, enrolledCourses: [course], totalRegisteredCredits: 4,
      registrationWindow: { isOpen: true, deadline: '2099-01-10T13:00:00Z', academicYear: '2026-27', minCredits: 16, maxCredits: 24 },
    })
    await mock('timetable/entries*', { entries: [{ ...course, day: 1, period: 1, courseName: course.title }] })
    await mock('attendance/campus/status/s1', { campus: { name: 'University Campus', radius_meters: 150,
      morning_cutoff: '09:30', midday_split: '12:30', evening_cutoff: '15:30', day_end: '18:00' },
      morning: { state: 'pending' }, evening: { state: 'pending' }, can_sign_in: false })
    await mock('credit-ledger/me*', { totalCredits: 4, byDepartment: [], categories: [], registeredCourses: [] })
    await page.goto('/dashboard/student')
    await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme)
    const button = name => page.getByRole('button', { name, exact: true })
    const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await expect(page.getByRole('heading', { name: 'Anita Thomas' })).toBeVisible()
    await fits()
    if (width > 768) {
      await expect(button('Overview')).toBeVisible()
      await expect(button('Student account')).toBeHidden()
      return
    }
    const nav = page.getByRole('navigation', { name: 'Student Navigation' })
    await expect(nav.getByRole('button')).toHaveCount(5)
    await page.screenshot({ path: info.outputPath('home.png') })
    await button('Student account').click()
    await expect(button('Log out')).toBeVisible()
    await page.keyboard.press('Escape')
    await button('Registration updates').click()
    await fits()
    for (const label of ['Courses', 'Schedule', 'Sign in', 'Credits', 'Home']) {
      const tab = nav.getByRole('button', { name: label, exact: true })
      await tab.click()
      await expect(tab).toHaveAttribute('aria-current', 'page')
      if (label === 'Courses') await expect(page.getByText(course.title)).toBeVisible()
      if (label === 'Schedule') {
        await button('Mon').click()
        await expect(page.getByText('1 of 6 periods booked')).toBeVisible()
      }
      if (label === 'Sign in') await expect(button('Refresh status')).toBeVisible()
      if (label === 'Credits') await expect(page.getByRole('heading', { name: /Registered-Credit Ledger/ })).toBeVisible()
      await fits()
      await page.screenshot({ path: info.outputPath(label + '.png') })
    }
    expect(errors).toEqual([])
  })
}
