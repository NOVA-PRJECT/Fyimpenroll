const { test, expect } = require('@playwright/test')

for (const setup of [true, false]) {
  test('student photo crop during ' + (setup ? 'setup' : 'replacement'), async ({ page }, info) => {
    test.setTimeout(60000)
    await page.setViewportSize({ width: 360, height: 740 })
    const status = { eligible: true, required: setup, completed: !setup, photoUrl: '/current.png' }
    let uploaded
    await page.route('**/api/student/profile-photo', route => {
      if (route.request().method() === 'POST') {
        const raw = route.request().postDataBuffer()
        uploaded = raw.subarray(raw.indexOf(Buffer.from([137, 80, 78, 71])), raw.lastIndexOf('IEND') + 8)
        Object.assign(status, { required: false, completed: true, photoUrl: '/saved.png' })
      }
      return route.fulfill({ json: status })
    })
    await page.route('**/api/student/dashboard-summary', route => route.fulfill({ json: {
      studentInfo: { id: 's1', full_name: 'Test Student', current_semester: 3 }, profile_photo: status,
    } }))
    const source = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 400
      canvas.height = 240
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#0b3863'
      ctx.fillRect(0, 0, 400, 240)
      ctx.fillStyle = 'gold'
      ctx.beginPath()
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? 55 : 118
        ctx.lineTo(200 + Math.sin(i * Math.PI / 5) * r, 120 - Math.cos(i * Math.PI / 5) * r)
      }
      ctx.fill()
      return canvas.toDataURL().split(',')[1]
    })
    const buffer = Buffer.from(source, 'base64')
    await page.route('**/current.png', route => route.fulfill({ contentType: 'image/png', body: buffer }))
    await page.route('**/saved.png', route => route.fulfill({ contentType: 'image/png', body: uploaded }))
    await page.goto(setup ? '/profile-photo' : '/dashboard/student')
    const click = name => page.getByRole('button', { name, exact: true }).click()
    if (!setup) {
      await click('Student account')
      await click('Manage profile photo')
      await click('Crop current photo')
      await click('Fit whole photo')
      await click('Cancel edit')
      expect(uploaded).toBeUndefined()
    }
    await page.locator('input[type=file]').setInputFiles({ name: 'star.png', mimeType: 'image/png', buffer })
    const canvas = page.locator('canvas[tabindex]')
    const preview = () => canvas.evaluate(el => el.toDataURL().split(',')[1])
    await expect(page.getByRole('slider')).toBeEnabled()
    const original = await preview()
    await canvas.scrollIntoViewIfNeeded()
    const box = await canvas.boundingBox()
    expect(box.width).toBeCloseTo(box.height, 0)
    await expect(page.getByLabel('Circular profile preview')).toBeVisible()
    const touch = await page.context().newCDPSession(page)
    const fingers = radius => [-1, 1].map((sign, id) => ({
      id, x: box.x + box.width / 2 + sign * radius, y: box.y + box.height / 2,
    }))
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(30) })
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(60) })
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect.poll(async () => Number(await page.getByRole('slider').inputValue())).toBeGreaterThan(1.9)
    await click('Reset')
    await expect.poll(async () => (await preview()) === original).toBe(true)
    await canvas.press('ArrowRight')
    await expect.poll(async () => (await preview()) !== original).toBe(true)
    await click('Reset')
    await expect.poll(async () => (await preview()) === original).toBe(true)
    await click('Fit whole photo')
    await expect.poll(async () => (await preview()) !== original).toBe(true)
    await page.screenshot({ path: info.outputPath('crop.png') })
    const expected = await preview()
    await click(setup ? 'Save and Continue' : 'Save crop')
    await expect(page.getByRole('button', { name: 'Student account' })).toBeVisible()
    await expect.poll(() => uploaded?.length || 0).toBeGreaterThan(0)
    expect(uploaded.equals(Buffer.from(expected, 'base64'))).toBe(true)
    const avatar = page.locator('button[aria-label="Student account"] img')
    await expect(avatar).toHaveAttribute('src', '/saved.png')
    await expect(avatar).toHaveCSS('object-fit', 'contain')
    await click('Student account')
    await click('Manage profile photo')
    const managed = page.getByRole('img', { name: 'Student profile photo' })
    await expect(managed).toHaveAttribute('src', '/saved.png')
    const checkFrame = async image => {
      await expect(image).toHaveCSS('object-fit', 'contain')
      await expect(image).toHaveCSS('object-position', '50% 50%')
      await expect.poll(() => image.evaluate(el => el.naturalWidth === 768 && el.clientWidth === el.clientHeight)).toBe(true)
    }
    await checkFrame(avatar)
    await checkFrame(managed)
    if (setup) return

    const course = { id: 'paper', delivery_id: 'delivery', course_code: 'CS101', title: 'Introduction to Computing',
      semester: 1, academic_year: '2026-27' }
    const students = [{ id: 's1', full_name: 'Test Student', department: 'Computing', photoUrl: status.photoUrl }]
    const mock = (path, json) => page.route('**/api/' + path, route => route.fulfill({ json }))
    await mock('faculty/courses', { teacherName: 'Teacher', courses: [course] })
    const period = { timetable_slot_id: 'slot', day_of_week: 1, period_number: 1, course_title: course.title,
      course_code: course.course_code, course_semester: 1, start_time: '09:00', end_time: '10:00', total_enrolled: 1 }
    await mock('attendance/period/teacher-schedule*', { periods: [period], weeklySchedule: [period] })
    await mock('attendance/period/slot-marks*', { students })
    await page.goto('/dashboard/teacher')
    await page.getByRole('button', { name: 'Mark Attendance Now' }).click()
    const roster = page.getByRole('img', { name: 'Test Student profile photo' })
    await checkFrame(roster)
    await roster.screenshot({ path: info.outputPath('roster.png') })
  })
}
