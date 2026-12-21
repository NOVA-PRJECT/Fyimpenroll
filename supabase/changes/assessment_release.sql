-- Apply once after the November review release and both assessment migrations.
-- Pause assessment writes during the cutover. A failed check rolls back the change.
BEGIN;
SET LOCAL lock_timeout = '10s';
SELECT pg_advisory_xact_lock(76102622134917::bigint);

DO $$
BEGIN
  IF to_regprocedure('public.application_schema_compatibility()') IS NULL
     OR to_regprocedure('public.save_assessment_book(uuid,uuid,uuid,jsonb)') IS NULL
     OR to_regclass('public.assessment_components') IS NULL
     OR to_regclass('public.assessment_marks') IS NULL THEN
    RAISE EXCEPTION 'Install the review release and both assessment migrations first';
  END IF;
END $$;

-- Invalidate all open editors, including snapshots taken before a legacy save.
-- RESTRICT also stops an accidental replay before any revision can be changed.
DROP FUNCTION public.write_assessment(uuid,uuid,uuid,jsonb) RESTRICT;
UPDATE public.assessment_components SET revision = revision + 1;

CREATE OR REPLACE FUNCTION public.production_readiness() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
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
      ) AS installed
  )
  SELECT jsonb_build_object(
    'ready', (public.production_readiness_lifecycle()->>'ready')::boolean
      AND (base->>'compatible')::boolean AND installed,
    'schema', base || jsonb_build_object(
      'compatible', (base->>'compatible')::boolean AND installed,
      'assessmentVersion', CASE WHEN installed THEN 1 ELSE 0 END,
      'missing', (base->'missing') || CASE WHEN installed THEN '[]'::jsonb ELSE '["assessment_book_v1"]'::jsonb END
    )
  ) FROM capability;
$$;
REVOKE ALL ON FUNCTION public.production_readiness() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.production_readiness() TO service_role;

DO $$
BEGIN
  IF (public.production_readiness() #>> '{schema,assessmentVersion}') IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'Assessment capability check failed. Check the mark trigger, revisions and service grants';
  END IF;
END $$;
NOTIFY pgrst, 'reload schema';
COMMIT;
