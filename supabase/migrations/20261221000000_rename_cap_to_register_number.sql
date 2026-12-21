-- Forward migration: rename students.cap_application_number to students.register_number,
-- enforce case-insensitive uniqueness, update term RPC references, and extend readiness.
-- Safe on both existing installations (with cap_application_number) and fresh installs.
-- No unconditional CHECK constraint is added because Semester 1 students still hold CAP numbers
-- and Sem 1 -> Sem 2 promotion temporarily carries that value until the student updates it.
BEGIN;
SET LOCAL lock_timeout = '10s';
SELECT pg_advisory_xact_lock(76102622134917::bigint);

DO $$
DECLARE
  has_cap boolean;
  has_reg boolean;
  fn_def text;
BEGIN
  LOCK TABLE public.students IN ACCESS EXCLUSIVE MODE;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'students' AND column_name = 'cap_application_number'
  ) INTO has_cap;
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'students' AND column_name = 'register_number'
  ) INTO has_reg;

  IF has_cap AND has_reg THEN
    RAISE EXCEPTION 'Both cap_application_number and register_number exist on public.students; inspect before migrating';
  END IF;

  IF has_cap AND NOT has_reg THEN
    ALTER TABLE public.students RENAME COLUMN cap_application_number TO register_number;
  ELSIF NOT has_reg THEN
    RAISE EXCEPTION 'Neither cap_application_number nor register_number exists on public.students';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.students'::regclass AND conname = 'students_cap_application_number_key'
  ) AND NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.students'::regclass AND conname = 'students_register_number_key'
  ) THEN
    ALTER TABLE public.students RENAME CONSTRAINT students_cap_application_number_key TO students_register_number_key;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.students
    GROUP BY lower(register_number)
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Case-insensitive duplicate register_number values exist; resolve before adding unique index';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'students_register_number_lower_key'
  ) THEN
    CREATE UNIQUE INDEX students_register_number_lower_key ON public.students (lower(register_number));
  END IF;

  -- Preserve existing lock instrumentation (review_global_lock) when updating term RPC.
  IF to_regprocedure('public.run_current_term_operation(uuid,integer,text,jsonb)') IS NOT NULL THEN
    SELECT pg_get_functiondef('public.run_current_term_operation(uuid,integer,text,jsonb)'::regprocedure) INTO fn_def;
    IF position('cap_application_number' IN fn_def) > 0 THEN
      fn_def := replace(fn_def, 'cap_application_number', 'register_number');
      EXECUTE fn_def;
    END IF;
  END IF;

  -- Upgrade production_readiness() on full/upgraded databases while preserving assessment checks.
  IF to_regprocedure('public.application_schema_compatibility()') IS NOT NULL
     AND to_regprocedure('public.production_readiness_lifecycle()') IS NOT NULL
     AND to_regclass('public.assessment_components') IS NOT NULL
     AND to_regclass('public.assessment_marks') IS NOT NULL THEN
    EXECUTE $readiness$
      CREATE OR REPLACE FUNCTION public.production_readiness() RETURNS jsonb
      LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $fn$
        WITH capability AS (
          SELECT public.application_schema_compatibility() AS base,
            coalesce(
              has_table_privilege('service_role', to_regclass('public.assessment_components'), 'SELECT')
              AND has_table_privilege('service_role', to_regclass('public.assessment_marks'), 'SELECT')
              AND EXISTS (SELECT FROM pg_attribute
                WHERE attrelid = to_regclass('public.assessment_components')
                  AND attname = 'revision' AND attnotnull AND NOT attisdropped AND atttypid = 'integer'::regtype)
              AND EXISTS (SELECT FROM pg_trigger
                WHERE tgrelid = to_regclass('public.assessment_marks')
                  AND tgname = 'assessment_mark_limit' AND tgenabled IN ('O','A')
                  AND tgfoid = to_regprocedure('public.check_assessment_mark()'))
              AND has_function_privilege('service_role',
                to_regprocedure('public.save_assessment_book(uuid,uuid,uuid,jsonb)'), 'EXECUTE')
              AND to_regprocedure('public.write_assessment(uuid,uuid,uuid,jsonb)') IS NULL,
              false
            ) AS assessment_ok,
            coalesce(
              EXISTS (SELECT FROM pg_attribute
                WHERE attrelid = to_regclass('public.students')
                  AND attname = 'register_number' AND attnotnull AND NOT attisdropped AND atttypid = 'text'::regtype)
              AND NOT EXISTS (SELECT FROM pg_attribute
                WHERE attrelid = to_regclass('public.students')
                  AND attname = 'cap_application_number' AND NOT attisdropped)
              AND EXISTS (SELECT FROM pg_constraint
                WHERE conrelid = to_regclass('public.students')
                  AND conname = 'students_register_number_key' AND contype = 'u')
              AND EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                WHERE n.nspname = 'public' AND c.relname = 'students_register_number_lower_key' AND c.relkind = 'i')
              AND position('cap_application_number' IN pg_get_functiondef(
                'public.run_current_term_operation(uuid,integer,text,jsonb)'::regprocedure)) = 0,
              false
            ) AS register_ok
        )
        SELECT jsonb_build_object(
          'ready', (public.production_readiness_lifecycle()->>'ready')::boolean
            AND (base->>'compatible')::boolean AND assessment_ok AND register_ok,
          'schema', base || jsonb_build_object(
            'compatible', (base->>'compatible')::boolean AND assessment_ok AND register_ok,
            'assessmentVersion', CASE WHEN assessment_ok THEN 1 ELSE 0 END,
            'registerNumberVersion', CASE WHEN register_ok THEN 1 ELSE 0 END,
            'missing', (base->'missing')
              || CASE WHEN assessment_ok THEN '[]'::jsonb ELSE '["assessment_book_v1"]'::jsonb END
              || CASE WHEN register_ok THEN '[]'::jsonb ELSE '["register_number_v1"]'::jsonb END
          )
        ) FROM capability;
      $fn$;
    $readiness$;
    EXECUTE 'REVOKE ALL ON FUNCTION public.production_readiness() FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.production_readiness() TO service_role';

    IF (public.production_readiness() #>> '{schema,registerNumberVersion}') IS DISTINCT FROM '1' THEN
      RAISE EXCEPTION 'Register number capability check failed after migration';
    END IF;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
