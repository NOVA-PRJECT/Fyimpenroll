BEGIN;
SET LOCAL lock_timeout = '10s';
SELECT pg_advisory_xact_lock(76102622134917::bigint);
DO $$
DECLARE
  definition text := pg_get_functiondef('public.save_assessment_book(uuid,uuid,uuid,jsonb)'::regprocedure);
  course_lock text := 'perform public.lock_assessment_course(p_course);';
BEGIN
  IF array_length(string_to_array(definition, course_lock), 1) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'Expected exactly one assessment course lock';
  END IF;
  EXECUTE replace(definition, course_lock, 'perform pg_advisory_xact_lock(76102622134917::bigint);');
END $$;
DROP FUNCTION public.lock_assessment_course(uuid) RESTRICT;
COMMIT;
