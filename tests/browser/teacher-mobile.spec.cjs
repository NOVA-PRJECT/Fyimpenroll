const { test, expect } = require('@playwright/test')

test('teacher schedule, attendance, weekly timetable and roster fit a small phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  const course = { id: 'paper', delivery_id: 'delivery', course_code: 'CS101',
    title: 'Introduction to Computer Science and Applications', semester: 1, academic_year: '2026-27' }
  const students = [{ id: 's1', full_name: 'Anita Thomas', department: 'Computer Science' }]
  const period = { timetable_slot_id: 'slot', day_of_week: 1, period_number: 1, course_title: course.title,
    course_code: course.course_code, course_semester: 1, start_time: '09:00', end_time: '10:00', total_enrolled: 1 }
  const mock = (url, json) => page.route('**/api/' + url, route => route.fulfill({ json }))
  await mock('faculty/courses', { teacherName: 'Teacher', courses: [course] })
  await mock('attendance/period/teacher-schedule*', { periods: [period], weeklySchedule: [period] })
  await mock('attendance/period/slot-marks*', { students })
  await mock('faculty/attendance*', { course, students, total_students: 1, department_breakdown: { Computing: 1 } })
  await page.goto('/dashboard/teacher')
  const fits = async () => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
    expect(await page.locator('button:visible, select:visible, input:visible').evaluateAll(nodes =>
      nodes.filter(el => el.getBoundingClientRect().right > 321 || el.getBoundingClientRect().left < -1)
        .map(el => el.textContent || el.outerHTML.slice(0, 100)))).toEqual([])
  }
  const click = name => page.getByRole('button', { name }).click()
  await expect(page.getByText(course.title)).toBeVisible()
  await fits()
  await click('Mark Attendance Now')
  await expect(page.getByText('Anita Thomas')).toBeVisible()
  await fits()
  await click('Close')
  await click('Weekly Timetable')
  await expect(page.getByText('Monday', { exact: true }).filter({ visible: true })).toBeVisible()
  await expect(page.getByText('Saturday', { exact: true }).filter({ visible: true })).toBeVisible()
  await fits()
  await click(/^Mon$/)
  await expect(page.getByText(course.title).filter({ visible: true })).toBeVisible()
  await fits()
  await click('Class Rosters')
  await page.getByText('Select an Assigned Paper', { exact: false }).first().click()
  await page.getByText(course.title).click()
  await expect(page.getByText('Anita Thomas')).toBeVisible()
  await fits()
  await click('Download Attendance Sheet')
  await expect(page.getByText('Export Attendance Sheet (PDF)')).toBeVisible()
  await fits()
})
