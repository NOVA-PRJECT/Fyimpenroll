const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { PGlite } = require('@electric-sql/pglite')
const { uuid_ossp } = require('@electric-sql/pglite/contrib/uuid_ossp')
const { pgcrypto } = require('@electric-sql/pglite/contrib/pgcrypto')
const { openFinalDatabase, bootstrapSources, fixture } = require('./helpers/final-database.cjs')

const root = path.resolve(__dirname, '..')
const decMigrations = [
  '20261223010000_reduce_disk_io.sql',
  '20261227000000_campus_semester_parity.sql',
  '20261227010000_flip_parity_on_promotion.sql',
  '20261227020000_course_min_enrollment.sql',
  '20261228000000_release_readiness_2026_12.sql',
  '20261228010000_validate_review_check_constraints.sql',
]

async function catalogSignature(db) {
  const cols = (await db.query(`
    SELECT c.relname, a.attname, format_type(a.atttypid, a.atttypmod) AS col_type, a.attnotnull
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
    ORDER BY c.relname, a.attname
  `)).rows
  const checks = (await db.query(`
    SELECT c.relname, con.conname, con.convalidated
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND con.contype = 'c'
    ORDER BY c.relname, con.conname
  `)).rows
  const routines = (await db.query(`
    SELECT p.oid::regprocedure::text AS sig, p.prosecdef,
      has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
      has_function_privilege('service_role', p.oid, 'EXECUTE') AS svc_exec
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prokind = 'f'
    ORDER BY sig
  `)).rows
  return { cols, checks, routines }
}

test('SQL manifest script passes against bootstrap.psql and supabase/migrations', () => {
  const output = execFileSync(process.execPath, [path.join(root, 'scripts/check-sql-manifest.cjs')], {
    encoding: 'utf8',
  })
  assert.match(output, /SQL manifest valid/)
})

test('fresh install and upgrade from pre-December snapshot produce identical schema and ready 2026-12-release', async () => {
  const fresh = await openFinalDatabase()
  const preDec = await openFinalDatabase({ omitFeatures: decMigrations })
  try {
    // Omitting December readiness must report the old 2026-11-review label without decemberReleaseVersion.
    const preReady = (await preDec.query('SELECT public.production_readiness() AS r')).rows[0].r
    assert.equal(preReady.schema.release, '2026-11-review')
    assert.equal(preReady.schema.decemberReleaseVersion, undefined)

    // Upgrade pre-December snapshot sequentially through all December migrations.
    for (const name of decMigrations) {
      await preDec.exec(fs.readFileSync(path.join(root, 'supabase/migrations', name), 'utf8'))
    }

    const freshReady = (await fresh.query('SELECT public.production_readiness() AS r')).rows[0].r
    const upgradedReady = (await preDec.query('SELECT public.production_readiness() AS r')).rows[0].r
    for (const ready of [freshReady, upgradedReady]) {
      assert.equal(ready.ready, true)
      assert.equal(ready.schema.compatible, true)
      assert.equal(ready.schema.release, '2026-12-release')
      assert.equal(ready.schema.version, 1)
      assert.equal(ready.schema.assessmentVersion, 1)
      assert.equal(ready.schema.registerNumberVersion, 1)
      assert.equal(ready.schema.academicYearVersion, 1)
      assert.equal(ready.schema.diskIoVersion, 1)
      assert.equal(ready.schema.semesterParityVersion, 1)
      assert.equal(ready.schema.parityPromotionVersion, 1)
      assert.equal(ready.schema.minEnrollmentVersion, 1)
      assert.equal(ready.schema.decemberReleaseVersion, 1)
      assert.deepEqual(ready.schema.missing, [])
    }

    assert.deepEqual(await catalogSignature(preDec), await catalogSignature(fresh))

    // Zero unvalidated CHECK constraints may remain after 20261228010000.
    const unvalidatedChecks = (await fresh.query(`
      SELECT c.relname, con.conname
      FROM pg_constraint con
      JOIN pg_class c ON c.oid = con.conrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND con.contype = 'c' AND NOT con.convalidated
      ORDER BY c.relname, con.conname
    `)).rows
    assert.deepEqual(unvalidatedChecks, [])

    // Behavioral check: update_campus_settings persists semester_parity and promotion flips it once.
    const f = await fixture(fresh, 701)
    const setRes = (await fresh.query(
      "SELECT public.run_current_term_operation($1, 0, 'update_campus_settings', $2::jsonb) AS r",
      [f.campus, JSON.stringify({ p_actor_id: f.director, semester_parity: 'even' })],
    )).rows[0].r
    assert.equal(setRes[0].semester_parity, 'even')

    const promoRes = (await fresh.query(
      'SELECT public.promote_campus_students_atomic($1, $2, 0) AS r',
      [f.campus, f.director],
    )).rows[0].r
    assert.equal(promoRes.semester_parity, 'odd')

    const storedParity = (await fresh.query(
      'SELECT semester_parity, term_version FROM public.campus_settings WHERE campus_id = $1',
      [f.campus],
    )).rows[0]
    assert.equal(storedParity.semester_parity, 'odd')
    assert.equal(storedParity.term_version, 1)

    const auditMeta = (await fresh.query(
      "SELECT metadata FROM public.system_logs WHERE event_type = 'student_promoted' AND campus_id = $1 ORDER BY created_at DESC LIMIT 1",
      [f.campus],
    )).rows[0].metadata
    assert.equal(auditMeta.previous_semester_parity, 'even')
    assert.equal(auditMeta.semester_parity, 'odd')
  } finally {
    await fresh.close()
    await preDec.close()
  }
})

test('readiness fails when any December capability, grant, constraint, or routine body is missing', async () => {
  const db = await openFinalDatabase()
  const ready = async () => (await db.query('SELECT public.production_readiness() AS r')).rows[0].r
  try {
    assert.equal((await ready()).ready, true)

    const mutations = [
      ['ALTER TABLE public.campus_settings DROP COLUMN semester_parity', 'semester_parity_v1'],
      ['ALTER TABLE public.campus_settings DROP CONSTRAINT campus_settings_semester_parity_check', 'semester_parity_v1'],
      ['REVOKE EXECUTE ON FUNCTION public.run_current_term_operation(uuid,integer,text,jsonb) FROM service_role', 'semester_parity_v1'],
      ['GRANT EXECUTE ON FUNCTION public.run_current_term_operation(uuid,integer,text,jsonb) TO anon', 'semester_parity_v1'],
      ['ALTER TABLE public.courses DROP COLUMN enforce_min_enrollment', 'min_enrollment_v1'],
      ['REVOKE EXECUTE ON FUNCTION public.update_hod_course_guarded(uuid,uuid,jsonb) FROM service_role', 'min_enrollment_v1'],
      ['GRANT EXECUTE ON FUNCTION public.apply_course_allocation(uuid,uuid,integer,smallint,jsonb,jsonb,jsonb,uuid) TO authenticated', 'min_enrollment_v1'],
      ["CREATE OR REPLACE FUNCTION public.promote_campus_students_atomic(p_campus_id uuid, p_director_id uuid, p_expected_term integer) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$", 'parity_promotion_v1'],
      ["CREATE OR REPLACE FUNCTION public.claim_review_job() RETURNS jsonb LANGUAGE sql AS $$ SELECT NULL::jsonb $$", 'disk_io_v1'],
      ["CREATE OR REPLACE FUNCTION public.update_hod_course_guarded(p_id uuid, p_department_id uuid, p_patch jsonb) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$", 'min_enrollment_v1'],
    ]

    for (const [sql, expectedMissing] of mutations) {
      await db.exec(`BEGIN; ${sql};`)
      try {
        const status = await ready()
        assert.equal(status.ready, false, sql)
        assert.equal(status.schema.compatible, false, sql)
        assert.equal(status.schema.decemberReleaseVersion, 0, sql)
        assert.ok(status.schema.missing.includes(expectedMissing), `${sql} -> ${JSON.stringify(status.schema.missing)}`)
      } finally {
        await db.exec('ROLLBACK;')
      }
    }
  } finally {
    await db.close()
  }
})

test('20261228000000 readiness migration fails loudly if prerequisite December migrations were skipped', async () => {
  const readinessSql = fs.readFileSync(
    path.join(root, 'supabase/migrations/20261228000000_release_readiness_2026_12.sql'),
    'utf8',
  )
  for (const skipped of ['20261227000000_campus_semester_parity.sql', '20261227020000_course_min_enrollment.sql']) {
    const sources = bootstrapSources().filter(
      (file) => path.basename(file) !== skipped
        && path.basename(file) !== '20261228000000_release_readiness_2026_12.sql'
        && path.basename(file) !== '20261228010000_validate_review_check_constraints.sql',
    )
    const db = new PGlite({ extensions: { 'uuid-ossp': uuid_ossp, pgcrypto } })
    try {
      await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY);')
      for (const file of sources) {
        if (path.basename(file) === '20261227010000_flip_parity_on_promotion.sql' && skipped === '20261227000000_campus_semester_parity.sql') continue
        await db.exec(fs.readFileSync(file, 'utf8'))
      }
      await assert.rejects(db.exec(readinessSql))
      await db.exec('ROLLBACK;')
    } finally {
      await db.close()
    }
  }
})
