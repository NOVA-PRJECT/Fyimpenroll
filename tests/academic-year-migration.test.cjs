const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { PGlite } = require('@electric-sql/pglite')
const { uuid_ossp } = require('@electric-sql/pglite/contrib/uuid_ossp')
const { pgcrypto } = require('@electric-sql/pglite/contrib/pgcrypto')
const { AcademicYear, JoiningAcademicYear, currentIstYear, expectedRegisterYear, isValidRegisterNumber, StudentProvisioningSchema } = require('@fyimp/contracts')
const { bootstrapSources, uid } = require('./helpers/final-database.cjs')
const { readStudentCsv } = require('../frontend/src/core/student-csv.ts')

const migrationSql = fs.readFileSync(path.resolve(__dirname, '../supabase/migrations/20261222162000_academic_year_integer.sql'), 'utf8')

test('AcademicYear allows 2024..currentYear+1 and JoiningAcademicYear allows 2024..currentYear', () => {
  const y = currentIstYear()
  assert.equal(AcademicYear.parse(2024), 2024)
  assert.equal(AcademicYear.parse(y), y)
  assert.equal(AcademicYear.parse(y + 1), y + 1)
  assert.equal(AcademicYear.parse(String(y + 1)), y + 1)
  assert.equal(AcademicYear.safeParse(y + 2).success, false)
  assert.equal(AcademicYear.safeParse(2023).success, false)
  assert.equal(AcademicYear.safeParse('2026-27').success, false)
  assert.equal(AcademicYear.safeParse('').success, false)
  assert.equal(AcademicYear.safeParse(2026.5).success, false)
  assert.equal(AcademicYear.safeParse(true).success, false)

  assert.equal(JoiningAcademicYear.parse(2024), 2024)
  assert.equal(JoiningAcademicYear.parse(y), y)
  assert.equal(JoiningAcademicYear.safeParse(y + 1).success, false)
  assert.equal(StudentProvisioningSchema.safeParse({
    full_name: 'Student',
    register_number: `IT${String(y + 1).slice(2)}ICSR001`,
    email: 's@example.test',
    password: 'temp-password',
    current_semester: 1,
    academic_year_joined: y + 1,
  }).success, false)

  assert.equal(expectedRegisterYear(2025), '25')
  assert.equal(expectedRegisterYear('2025'), '25')
  assert.equal(expectedRegisterYear('2025-26'), null)
  assert.equal(isValidRegisterNumber('IT25ICSR024', 'IT', 2025), true)
  assert.equal(isValidRegisterNumber('IT26ICSR024', 'IT', 2025), false)
})

test('Student CSV rejects legacy YYYY-YY, pre-2024, and future joining years', async () => {
  const header = 'full_name,register_number,academic_year_joined,current_semester,email'
  const y = new Date().getFullYear()
  for (const badYear of ['2025-26', '2023', String(y + 1), 'abc', '26']) {
    const file = new File([`${header}\nStudent One,IT25ICSR001,${badYear},1,s1@example.test`], 'students.csv')
    await assert.rejects(readStudentCsv(file), /academic_year_joined/)
  }
})

test('academic_year integer migration upgrades YYYY-YY data idempotently and rejects bad data', async () => {
  const openPre = async () => {
    const db = new PGlite({ extensions: { 'uuid-ossp': uuid_ossp, pgcrypto } })
    await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY);')
    const allSources = bootstrapSources()
    const pivot = allSources.findIndex(f => path.basename(f) === '20261222162000_academic_year_integer.sql')
    const sources = allSources.slice(0, pivot)
    for (const file of sources) await db.exec(fs.readFileSync(file, 'utf8'))
    return db
  }
  const seed = async db => {
    const campus = uid(1), dept = uid(2), director = uid(3), hod = uid(4), teacher = uid(5), student = uid(6), course = uid(7)
    await db.exec(`BEGIN;
      INSERT INTO public.campuses(id,name,code) VALUES('${campus}','Upgrade','UP1');
      UPDATE public.campus_settings SET academic_year='2026-27',min_credits=0,max_credits=40 WHERE campus_id='${campus}';
      INSERT INTO public.departments(id,name,code,campus_id) VALUES('${dept}','CS','CS','${campus}');
      INSERT INTO auth.users(id) VALUES('${director}'),('${hod}'),('${teacher}'),('${student}');
      INSERT INTO public.faculty(id,full_name,email,role,campus_id,department_id) VALUES
        ('${director}','Dir','d@test.invalid','campus_director','${campus}',NULL),
        ('${hod}','Hod','h@test.invalid','hod','${campus}','${dept}'),
        ('${teacher}','T','t@test.invalid','teacher','${campus}','${dept}');
      INSERT INTO public.students(id,full_name,register_number,current_semester,academic_year_joined,department_id,campus_id)
        VALUES('${student}','S','CS25TEST001',1,'2025-26','${dept}','${campus}');
      INSERT INTO public.courses(id,course_code,title,department_id,semester,credits,category,theory_hours_per_week,practical_hours_per_week)
        VALUES('${course}','CS101','Alg','${dept}',1,4,'DSC',3,0);
      INSERT INTO public.system_logs(id,log_type,campus_id,academic_year,semester,status,user_id,metadata)
        VALUES('${uid(8)}','allocation_run','${campus}','2026-27',1,'completed','${director}','{}');
      INSERT INTO public.student_registrations(student_id,campus_id,academic_year,semester,pathway_id,slot_1_course_id,total_credits)
        VALUES('${student}','${campus}','2026-27',1,'path','${course}',4);
      COMMIT;`)
    return { campus }
  }

  const db = await openPre()
  try {
    const { campus } = await seed(db)
    await db.exec(migrationSql)
    await db.exec(migrationSql) // repeatability
    const ready = (await db.query('SELECT public.production_readiness() AS r')).rows[0].r
    assert.equal(ready.ready, true)
    assert.equal(ready.schema.academicYearVersion, 1)
    assert.strictEqual((await db.query('SELECT academic_year FROM public.campus_settings WHERE campus_id=$1', [campus])).rows[0].academic_year, 2026)
    assert.strictEqual((await db.query('SELECT academic_year_joined FROM public.students')).rows[0].academic_year_joined, 2025)
    assert.strictEqual((await db.query('SELECT academic_year FROM public.student_registrations')).rows[0].academic_year, 2026)
  } finally { await db.close() }

  const bad = await openPre()
  try {
    await seed(bad)
    await bad.exec("UPDATE public.students SET academic_year_joined='2023-24'")
    await assert.rejects(bad.exec(migrationSql))
    await bad.exec('ROLLBACK;')
    assert.equal((await bad.query("SELECT format_type(atttypid,atttypmod) t FROM pg_attribute WHERE attrelid='public.students'::regclass AND attname='academic_year_joined'")).rows[0].t, 'text')
  } finally { await bad.close() }
})
