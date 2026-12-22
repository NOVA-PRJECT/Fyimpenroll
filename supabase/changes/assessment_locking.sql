-- Optional owner-run rollout after assessment_release.sql. Run the multi-session
-- CI suite first. A rollback script restores the exclusive lock without data loss.
BEGIN;
SET LOCAL lock_timeout = '10s';
SELECT pg_advisory_xact_lock(76102622134917::bigint);

CREATE FUNCTION public.lock_assessment_course(p_course uuid) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  started timestamptz := clock_timestamp();
  waited double precision;
BEGIN
  -- Lifecycle, roster and assignment writers still hold the exclusive bigint lock.
  -- Different course IDs share it. All deliveries of a course share a mark book.
  PERFORM pg_advisory_xact_lock_shared(76102622134917::bigint);
  -- The two-integer key space is separate. A hash collision only adds serialization.
  PERFORM pg_advisory_xact_lock(76102622, hashtext(p_course::text));
  waited := extract(epoch FROM clock_timestamp() - started) * 1000;
  IF waited >= 5 OR random() < 0.01 THEN
    INSERT INTO public.review_lock_samples(operation, wait_ms, transaction_elapsed_ms)
    VALUES ('save_assessment_book', waited, extract(epoch FROM clock_timestamp() - transaction_timestamp()) * 1000);
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.lock_assessment_course(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lock_assessment_course(uuid) TO service_role;

DO $$
DECLARE
  definition text := pg_get_functiondef('public.save_assessment_book(uuid,uuid,uuid,jsonb)'::regprocedure);
  old_lock text := 'perform pg_advisory_xact_lock(76102622134917::bigint);';
BEGIN
  IF to_regprocedure('public.write_assessment(uuid,uuid,uuid,jsonb)') IS NOT NULL
     OR (public.production_readiness() #>> '{schema,assessmentVersion}') IS DISTINCT FROM '1'
     OR array_length(string_to_array(definition, old_lock), 1) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'Expected the released batch assessment writer with one global lock';
  END IF;
  EXECUTE replace(definition, old_lock, 'perform public.lock_assessment_course(p_course);');
END $$;
COMMIT;
