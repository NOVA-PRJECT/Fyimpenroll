-- Owner-run migration: run this complete file once in the Supabase SQL Editor as postgres
-- AFTER 20261227000000_campus_semester_parity.sql.
-- Non-destructive CREATE OR REPLACE FUNCTION update:
-- Flips campus_settings.semester_parity ('odd' <-> 'even') atomically alongside term_version
-- when students are promoted, records previous/new parity in the audit event, and returns it.
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';
SELECT pg_advisory_xact_lock(76102622134917::bigint);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = to_regclass('public.campus_settings')
      AND attname = 'semester_parity'
      AND NOT attisdropped
  ) THEN
    RAISE EXCEPTION 'Apply 20261227000000_campus_semester_parity.sql before 20261227010000_flip_parity_on_promotion.sql';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.promote_campus_students_atomic(
  p_campus_id uuid,
  p_director_id uuid,
  p_expected_term integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  settings public.campus_settings;
  promoted integer;
  prefs integer;
  marks integer;
  sessions integer;
  signins integer;
  boundary timestamptz := clock_timestamp();
  old_entries uuid[];
  next_parity text;
BEGIN
  PERFORM pg_advisory_xact_lock(76102622134917::bigint);
  IF NOT EXISTS (
    SELECT 1 FROM public.faculty
    WHERE id = p_director_id AND role = 'campus_director' AND campus_id = p_campus_id
  ) THEN
    RAISE EXCEPTION 'Campus director required' USING ERRCODE = 'P4030';
  END IF;
  SELECT * INTO STRICT settings FROM public.campus_settings WHERE campus_id = p_campus_id FOR UPDATE;
  IF p_expected_term IS DISTINCT FROM settings.term_version THEN
    RAISE EXCEPTION 'Campus term changed; reload before promotion' USING ERRCODE = 'P4090';
  END IF;
  IF settings.last_promoted_at > boundary - interval '90 days' THEN
    RAISE EXCEPTION 'Promotion is locked. A minimum of 90 days must pass before next promotion' USING ERRCODE = 'P4090';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.current_system_logs
    WHERE campus_id = p_campus_id AND log_type IN ('allocation_run', 'timetable_job') AND status IN ('queued', 'running')
  ) THEN
    RAISE EXCEPTION 'Finish or cancel active allocation and timetable workers before promotion' USING ERRCODE = 'P4090';
  END IF;
  SELECT coalesce(array_agg(id), ARRAY[]::uuid[]) INTO old_entries
  FROM public.current_timetable_entries
  WHERE coalesce(campus_id, (SELECT campus_id FROM public.departments WHERE id = department_id)) = p_campus_id;
  -- A host campus cannot purge shared attendance while visiting students still use that class.
  IF EXISTS (
    SELECT 1 FROM public.current_student_registrations r
    JOIN public.students st ON st.id = r.student_id
    JOIN public.current_timetable_entries e ON e.id = ANY(old_entries)
      AND e.academic_year = r.academic_year
      AND e.semester = r.semester
      AND e.course_id = ANY(ARRAY[r.slot_1_course_id, r.slot_2_course_id, r.slot_3_course_id, r.slot_4_course_id, r.slot_5_course_id, r.slot_6_course_id, r.slot_7_course_id, r.slot_8_course_id])
    WHERE r.campus_id <> p_campus_id AND st.current_semester = r.semester
  ) THEN
    RAISE EXCEPTION 'Shared classes still serve another active campus; coordinate term closure first' USING ERRCODE = 'P4090';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.current_student_registrations r
    JOIN public.current_timetable_entries e ON e.academic_year = r.academic_year
      AND e.semester = r.semester
      AND e.course_id = ANY(ARRAY[r.slot_1_course_id, r.slot_2_course_id, r.slot_3_course_id, r.slot_4_course_id, r.slot_5_course_id, r.slot_6_course_id, r.slot_7_course_id, r.slot_8_course_id])
    WHERE r.campus_id = p_campus_id
      AND coalesce(e.campus_id, (SELECT campus_id FROM public.departments WHERE id = e.department_id)) <> p_campus_id
  ) THEN
    RAISE EXCEPTION 'Students still attend another active campus class; coordinate term closure first' USING ERRCODE = 'P4090';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.registration_preferences p
    WHERE p.campus_id = p_campus_id AND NOT EXISTS (
      SELECT 1 FROM public.current_student_registrations r
      WHERE r.student_id = p.student_id AND r.semester = p.semester AND r.academic_year = p.academic_year
    )
  ) THEN
    RAISE EXCEPTION 'Resolve preference submissions without a retained registration before promotion' USING ERRCODE = 'P4090';
  END IF;
  DELETE FROM public.period_attendance a
  WHERE a.timetable_slot_id = ANY(old_entries)
    OR a.student_id IN (SELECT id FROM public.students WHERE campus_id = p_campus_id);
  GET DIAGNOSTICS marks = ROW_COUNT;
  DELETE FROM public.period_attendance_sessions WHERE timetable_slot_id = ANY(old_entries);
  GET DIAGNOSTICS sessions = ROW_COUNT;
  DELETE FROM public.registration_preferences WHERE campus_id = p_campus_id;
  GET DIAGNOSTICS prefs = ROW_COUNT;
  DELETE FROM public.campus_sign_ins WHERE campus_id = p_campus_id AND signed_in_at <= boundary;
  GET DIAGNOSTICS signins = ROW_COUNT;
  -- Conflict diagnostics have no campus identity. Preserve them rather than risk another campus's records.
  PERFORM set_config('app.promoting_campus', p_campus_id::text, true);
  UPDATE public.students SET current_semester = current_semester + 1
  WHERE campus_id = p_campus_id AND current_semester BETWEEN 1 AND 10;
  GET DIAGNOSTICS promoted = ROW_COUNT;
  PERFORM set_config('app.promoting_campus', '', true);
  next_parity := CASE WHEN settings.semester_parity = 'even' THEN 'odd' ELSE 'even' END;
  UPDATE public.campus_settings
  SET last_promoted_at = boundary,
      term_started_at = boundary,
      term_version = term_version + 1,
      semester_parity = next_parity,
      deadline = NULL
  WHERE campus_id = p_campus_id;
  INSERT INTO public.system_logs(log_type, status, campus_id, user_id, event_type, action, resource_type, resource_id, metadata)
  VALUES (
    'audit_event', 'success', p_campus_id, p_director_id, 'student_promoted',
    'Promoted students and cleared temporary term data', 'campus', p_campus_id,
    jsonb_build_object(
      'promoted_count', promoted,
      'previous_term', settings.term_version,
      'term_version', settings.term_version + 1,
      'previous_semester_parity', settings.semester_parity,
      'semester_parity', next_parity,
      'deleted_preferences', prefs,
      'deleted_attendance', marks,
      'deleted_sessions', sessions,
      'deleted_signins', signins
    )
  );
  RETURN jsonb_build_object(
    'success', true,
    'promoted_count', promoted,
    'term_version', settings.term_version + 1,
    'semester_parity', next_parity,
    'last_promoted_at', boundary,
    'deleted_preferences', prefs,
    'deleted_attendance', marks,
    'deleted_sessions', sessions,
    'deleted_signins', signins,
    'message', 'Students promoted. Active semester parity switched to ' || next_parity || '. Registration, timetable and teaching history preserved.'
  );
END $$;

REVOKE ALL ON FUNCTION public.promote_campus_students_atomic(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.promote_campus_students_atomic(uuid, uuid, integer) TO service_role;

COMMIT;
