-- Owner-run migration: run this complete file once in the Supabase SQL Editor as postgres
-- BEFORE deploying the backend/frontend release that defaults PAST_REGISTRATIONS_ENABLED=true.
-- Allows narrow, one-time historical backfill rows (term_version = -1) in public.student_registrations
-- strictly through public.submit_past_student_registration(...).
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';
SELECT pg_advisory_xact_lock(76102622134917::bigint);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = to_regclass('public.student_registrations')
      AND attname = 'academic_year'
      AND atttypid = 'integer'::regtype
      AND NOT attisdropped
  ) THEN
    RAISE EXCEPTION 'Apply 20261222162000_academic_year_integer.sql before past registration backfill migration';
  END IF;
END $$;

-- 1. Narrowly permit term_version = -1 INSERTs on student_registrations ONLY when triggered
-- inside public.submit_past_student_registration via transaction-local GUC flag.
-- All live writes and all UPDATEs on concluded/historical rows remain strictly blocked.
CREATE OR REPLACE FUNCTION public.guard_term_record()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  host uuid;
  version integer;
  kind text;
BEGIN
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;

  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'timetable_entries'
    AND public.is_deleted_auth_user_nullification(to_jsonb(OLD), to_jsonb(NEW), ARRAY['teacher_id', 'generated_by']) THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'teacher_course_assignments'
    AND public.is_deleted_auth_user_nullification(to_jsonb(OLD), to_jsonb(NEW), ARRAY['teacher_id', 'assigned_by']) THEN
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'student_registrations'
    AND TG_OP = 'INSERT'
    AND NEW.term_version = -1
    AND current_setting('fyimp.allow_past_reg_backfill', true) = '1' THEN
    IF NEW.semester IS NULL OR NEW.semester < 1 OR NEW.semester > 9 THEN
      RAISE EXCEPTION 'Past semester must be between 1 and 9' USING ERRCODE = 'P4090';
    END IF;
    IF NEW.academic_year IS NULL OR NEW.academic_year < 2024 OR NEW.academic_year > 2100 THEN
      RAISE EXCEPTION 'Past academic year is out of valid range' USING ERRCODE = 'P4090';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.students
      WHERE id = NEW.student_id
        AND campus_id = NEW.campus_id
        AND current_semester BETWEEN 2 AND 10
        AND NEW.semester < current_semester
    ) THEN
      RAISE EXCEPTION 'Past registration requires a previous semester for this student' USING ERRCODE = 'P4090';
    END IF;
    RETURN NEW;
  END IF;

  host := NEW.campus_id;
  IF TG_TABLE_NAME = 'timetable_entries' AND host IS NULL THEN
    SELECT campus_id INTO host FROM public.departments WHERE id = NEW.department_id;
  END IF;
  SELECT term_version INTO version FROM public.campus_settings WHERE campus_id = host;
  IF TG_TABLE_NAME = 'system_logs' THEN
    kind := NEW.log_type;
    IF kind NOT IN ('allocation_run', 'timetable_job') THEN RETURN NEW; END IF;
  END IF;
  IF version IS NULL THEN RAISE EXCEPTION 'Campus term is unavailable' USING ERRCODE = 'P4090'; END IF;
  IF NEW.academic_year IS DISTINCT FROM (SELECT academic_year FROM public.campus_settings WHERE campus_id = host) THEN
    RAISE EXCEPTION 'Academic year changed; reload the portal' USING ERRCODE = 'P4090';
  END IF;
  IF TG_OP = 'INSERT' THEN NEW.term_version := version;
  ELSIF OLD.term_version IS DISTINCT FROM version THEN
    RAISE EXCEPTION 'Concluded-term records cannot be changed' USING ERRCODE = 'P4090';
  ELSIF NEW.term_version IS DISTINCT FROM OLD.term_version THEN
    RAISE EXCEPTION 'Term identity is immutable' USING ERRCODE = 'P4090';
  END IF;
  IF TG_TABLE_NAME = 'student_registrations' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.students
      WHERE id = NEW.student_id
        AND campus_id = NEW.campus_id
        AND current_semester = NEW.semester
        AND current_semester BETWEEN 1 AND 10
    ) THEN
      RAISE EXCEPTION 'Registration requires the student active semester' USING ERRCODE = 'P4090';
    END IF;
  END IF;
  RETURN NEW;
END $fn$;

REVOKE ALL ON FUNCTION public.guard_term_record() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_term_record() TO service_role;

-- 1b. Skip allocation-completion check strictly for historical backfill INSERTs (term_version = -1)
-- created by submit_past_student_registration (deferred trigger fires after GUC reset at COMMIT).
-- guard_term_record() already prevents any other path from inserting term_version = -1.
CREATE OR REPLACE FUNCTION public.guard_enrollment_allocation_completion()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $fn$
BEGIN
  IF TG_OP = 'INSERT'
    AND NEW.term_version = -1
    AND NEW.allocation_metadata->>'source' = 'student_past_registration_backfill' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND ROW(NEW.slot_1_course_id, NEW.slot_2_course_id, NEW.slot_3_course_id, NEW.slot_4_course_id,
    NEW.slot_5_course_id, NEW.slot_6_course_id, NEW.slot_7_course_id, NEW.slot_8_course_id) IS NOT DISTINCT FROM
    ROW(OLD.slot_1_course_id, OLD.slot_2_course_id, OLD.slot_3_course_id, OLD.slot_4_course_id,
    OLD.slot_5_course_id, OLD.slot_6_course_id, OLD.slot_7_course_id, OLD.slot_8_course_id) THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(ARRAY[
      NEW.slot_1_course_id, NEW.slot_2_course_id, NEW.slot_3_course_id,
      NEW.slot_4_course_id, NEW.slot_5_course_id, NEW.slot_6_course_id,
      NEW.slot_7_course_id, NEW.slot_8_course_id
    ]) cid WHERE cid IS NOT NULL
  ) AND NOT EXISTS (
    SELECT 1 FROM public.system_logs
    WHERE log_type = 'allocation_run'
      AND status = 'completed'
      AND campus_id = NEW.campus_id
      AND academic_year = NEW.academic_year
      AND semester = NEW.semester
      AND term_version = NEW.term_version
  ) THEN
    RAISE EXCEPTION 'Course enrollment requires a completed allocation for this campus, term, year and semester' USING ERRCODE = 'P4090';
  END IF;
  RETURN NEW;
END $fn$;

REVOKE ALL ON FUNCTION public.guard_enrollment_allocation_completion() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_enrollment_allocation_completion() TO service_role;

-- 2. Atomic, one-time historical backfill RPC for past semesters (term_version = -1).
CREATE OR REPLACE FUNCTION public.submit_past_student_registration(
  p_student_id uuid,
  p_semester integer,
  p_pathway_id text,
  p_slot_courses jsonb,
  p_note text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  v_student record;
  v_campus_year integer;
  v_academic_year integer;
  v_pathway_id text := trim(coalesce(p_pathway_id, ''));
  v_note text := trim(coalesce(p_note, ''));
  v_slot_ids uuid[] := ARRAY[NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL]::uuid[];
  v_seen_courses uuid[] := ARRAY[]::uuid[];
  v_selections jsonb := '[]'::jsonb;
  v_total_credits integer := 0;
  v_key text;
  v_val text;
  v_slot_num integer;
  v_course_id uuid;
  v_course record;
  v_metadata jsonb;
  v_reg_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(76102622134917::bigint);

  IF p_student_id IS NULL THEN
    RAISE EXCEPTION 'Student ID is required' USING ERRCODE = '22023';
  END IF;
  IF p_semester IS NULL OR p_semester < 1 OR p_semester > 9 THEN
    RAISE EXCEPTION 'Select a valid previous semester (1-9)' USING ERRCODE = '22023';
  END IF;
  IF v_pathway_id = '' OR length(v_pathway_id) > 128 THEN
    RAISE EXCEPTION 'A valid pathway is required' USING ERRCODE = '22023';
  END IF;
  IF p_slot_courses IS NULL OR jsonb_typeof(p_slot_courses) <> 'object' THEN
    RAISE EXCEPTION 'Selected courses must be a JSON object' USING ERRCODE = '22023';
  END IF;
  IF length(v_note) > 500 THEN
    RAISE EXCEPTION 'Note must be 500 characters or fewer' USING ERRCODE = '22023';
  END IF;

  SELECT id, campus_id, department_id, current_semester, academic_year_joined
    INTO v_student
  FROM public.students
  WHERE id = p_student_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Student profile not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_student.current_semester IS NULL OR v_student.current_semester < 2 OR v_student.current_semester > 10 THEN
    RAISE EXCEPTION 'Past semester registration is not applicable for this semester' USING ERRCODE = 'P4090';
  END IF;
  IF p_semester >= v_student.current_semester THEN
    RAISE EXCEPTION 'Only previous semesters can be recorded here' USING ERRCODE = 'P4090';
  END IF;

  -- One-time lock: refuse if ANY registration row (live or historical) exists for this semester.
  IF EXISTS (
    SELECT 1 FROM public.student_registrations
    WHERE student_id = p_student_id AND semester = p_semester
  ) THEN
    RAISE EXCEPTION 'Semester % has already been recorded for this student', p_semester USING ERRCODE = 'P4091';
  END IF;

  SELECT academic_year INTO v_campus_year
  FROM public.campus_settings
  WHERE campus_id = v_student.campus_id;

  IF v_campus_year IS NULL THEN
    RAISE EXCEPTION 'Campus academic year is not configured' USING ERRCODE = 'P4090';
  END IF;

  -- Infer historical academic year (two semesters per academic year: odd + even).
  IF v_student.academic_year_joined IS NOT NULL AND v_student.academic_year_joined >= 2024 THEN
    v_academic_year := v_student.academic_year_joined + ((p_semester - 1) / 2);
  ELSE
    v_academic_year := v_campus_year - ((v_student.current_semester - p_semester + 1) / 2);
  END IF;
  v_academic_year := GREATEST(2024, LEAST(v_campus_year, v_academic_year));

  FOR v_key, v_val IN SELECT key, value FROM jsonb_each_text(p_slot_courses) ORDER BY key LOOP
    IF v_key !~ '^slot_[1-8]$' THEN
      RAISE EXCEPTION 'Invalid slot key: %', v_key USING ERRCODE = '22023';
    END IF;
    v_slot_num := substring(v_key FROM 6)::integer;
    BEGIN
      v_course_id := v_val::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'Invalid course ID for slot %', v_slot_num USING ERRCODE = '22023';
    END;

    IF v_course_id = ANY(v_seen_courses) THEN
      RAISE EXCEPTION 'The same course cannot be selected in multiple slots' USING ERRCODE = '22023';
    END IF;

    SELECT id, course_code, title, credits, category, academic_level
      INTO v_course
    FROM public.courses
    WHERE id = v_course_id AND semester = p_semester;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Selected course for Paper % was not found for Semester %', v_slot_num, p_semester USING ERRCODE = '22023';
    END IF;

    v_seen_courses := array_append(v_seen_courses, v_course_id);
    v_slot_ids[v_slot_num] := v_course_id;
    v_total_credits := v_total_credits + coalesce(v_course.credits, 0);
    v_selections := v_selections || jsonb_build_array(jsonb_build_object(
      'slot', v_slot_num,
      'course_id', v_course.id,
      'course_code', v_course.course_code,
      'title', v_course.title,
      'credits', coalesce(v_course.credits, 0),
      'category', v_course.category,
      'academic_level', v_course.academic_level
    ));
  END LOOP;

  IF jsonb_array_length(v_selections) = 0 AND v_note = '' THEN
    RAISE EXCEPTION 'Select at least one paper or add a note explaining why' USING ERRCODE = '22023';
  END IF;

  v_metadata := jsonb_build_object(
    'source', 'student_past_registration_backfill',
    'submitted_at_ist', to_char(now() AT TIME ZONE 'Asia/Kolkata', 'DD/MM/YYYY, HH24:MI:SS') || ' IST'
  ) || CASE WHEN v_note <> '' THEN jsonb_build_object('note', v_note) ELSE '{}'::jsonb END;

  PERFORM set_config('fyimp.allow_past_reg_backfill', '1', true);

  INSERT INTO public.student_registrations (
    id, student_id, campus_id, semester, academic_year, term_version, pathway_id,
    total_credits, selections, allocation_metadata, submitted_at,
    slot_1_course_id, slot_2_course_id, slot_3_course_id, slot_4_course_id,
    slot_5_course_id, slot_6_course_id, slot_7_course_id, slot_8_course_id
  )
  VALUES (
    gen_random_uuid(), p_student_id, v_student.campus_id, p_semester, v_academic_year, -1, v_pathway_id,
    v_total_credits, v_selections, v_metadata, now(),
    v_slot_ids[1], v_slot_ids[2], v_slot_ids[3], v_slot_ids[4],
    v_slot_ids[5], v_slot_ids[6], v_slot_ids[7], v_slot_ids[8]
  )
  RETURNING id INTO v_reg_id;

  PERFORM set_config('fyimp.allow_past_reg_backfill', '', true);

  RETURN jsonb_build_object(
    'id', v_reg_id,
    'semester', p_semester,
    'academic_year', v_academic_year,
    'term_version', -1,
    'total_credits', v_total_credits,
    'course_count', jsonb_array_length(v_selections)
  );
END $fn$;

REVOKE ALL ON FUNCTION public.submit_past_student_registration(uuid, integer, text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_past_student_registration(uuid, integer, text, jsonb, text) TO service_role;

COMMIT;
