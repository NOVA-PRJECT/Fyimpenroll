-- Owner-run migration: run this complete file once in the Supabase SQL Editor as postgres
-- AFTER 20261223010000_reduce_disk_io.sql.
-- Non-destructive: adds campus_settings.semester_parity ('odd' | 'even', default 'odd')
-- and extends run_current_term_operation('update_campus_settings') to update it.
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';
SELECT pg_advisory_xact_lock(76102622134917::bigint);

ALTER TABLE public.campus_settings
  ADD COLUMN IF NOT EXISTS semester_parity text NOT NULL DEFAULT 'odd';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = to_regclass('public.campus_settings')
      AND conname = 'campus_settings_semester_parity_check'
  ) THEN
    ALTER TABLE public.campus_settings
      ADD CONSTRAINT campus_settings_semester_parity_check
      CHECK (semester_parity IN ('odd', 'even'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.run_current_term_operation(
  p_campus_id uuid,
  p_expected_term integer,
  p_operation text,
  p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  version integer;
  p jsonb := p_payload;
  result jsonb;
BEGIN
  PERFORM public.review_global_lock('run_current_term_operation');
  SELECT term_version INTO version FROM public.campus_settings WHERE campus_id = p_campus_id;
  IF version IS NULL OR p_expected_term IS DISTINCT FROM version THEN
    RAISE EXCEPTION 'Campus term changed; reload the portal' USING ERRCODE = 'P4090';
  END IF;
  IF p ? 'p_campus_id' AND (p->>'p_campus_id')::uuid IS DISTINCT FROM p_campus_id THEN
    RAISE EXCEPTION 'Campus scope mismatch' USING ERRCODE = 'P4030';
  END IF;

  CASE p_operation
  WHEN 'update_campus_settings' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.faculty
      WHERE id = (p->>'p_actor_id')::uuid AND campus_id = p_campus_id AND role = 'campus_director'
    ) THEN
      RAISE EXCEPTION 'Campus director required' USING ERRCODE = 'P4030';
    END IF;
    IF p ? 'semester_parity' AND (p->>'semester_parity' IS NULL OR p->>'semester_parity' NOT IN ('odd', 'even')) THEN
      RAISE EXCEPTION 'semester_parity must be odd or even' USING ERRCODE = '22023';
    END IF;
    UPDATE public.campus_settings SET
      deadline = CASE WHEN p ? 'deadline' THEN (p->>'deadline')::timestamptz ELSE deadline END,
      min_credits = CASE WHEN p ? 'min_credits' THEN (p->>'min_credits')::integer ELSE min_credits END,
      max_credits = CASE WHEN p ? 'max_credits' THEN (p->>'max_credits')::integer ELSE max_credits END,
      academic_year = CASE WHEN p ? 'academic_year' THEN (p->>'academic_year')::integer ELSE academic_year END,
      semester_parity = CASE WHEN p ? 'semester_parity' THEN p->>'semester_parity' ELSE semester_parity END
    WHERE campus_id = p_campus_id
    RETURNING to_jsonb(campus_settings) INTO result;
    result := jsonb_build_array(result);
  WHEN 'insert_student' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.faculty
      WHERE id = (p->>'p_actor_id')::uuid AND campus_id = p_campus_id AND department_id = (p->>'department_id')::uuid AND role = 'hod'
    ) OR (p->>'current_semester')::int NOT BETWEEN 1 AND 10 THEN
      RAISE EXCEPTION 'HOD affiliation and an active student semester are required' USING ERRCODE = 'P4030';
    END IF;
    INSERT INTO public.students(id, full_name, register_number, current_semester, academic_year_joined, department_id, campus_id, must_change_password)
    VALUES ((p->>'id')::uuid, p->>'full_name', p->>'register_number', (p->>'current_semester')::int, (p->>'academic_year_joined')::integer, (p->>'department_id')::uuid, p_campus_id, true)
    RETURNING to_jsonb(students) INTO result;
  WHEN 'update_student' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.faculty
      WHERE id = (p->>'p_actor_id')::uuid AND campus_id = p_campus_id AND department_id = (p->>'department_id')::uuid AND role = 'hod'
    ) THEN
      RAISE EXCEPTION 'HOD affiliation required' USING ERRCODE = 'P4030';
    END IF;
    UPDATE public.students SET
      full_name = p->>'full_name',
      current_semester = (p->>'current_semester')::int,
      register_number = coalesce(p->>'register_number', register_number)
    WHERE id = (p->>'id')::uuid
      AND campus_id = p_campus_id
      AND department_id = (p->>'department_id')::uuid
      AND current_semester = (p->>'expected_semester')::int
    RETURNING to_jsonb(students) INTO result;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Student changed; reload the student list' USING ERRCODE = 'P4090';
    END IF;
  WHEN 'submit_student_registration' THEN
    result := public.submit_student_registration(
      (p->>'p_student_id')::uuid, p_campus_id, (p->>'p_semester')::smallint, (p->>'p_academic_year')::integer,
      p->>'p_pathway_id', p->'p_preferences', p->'p_allocation_metadata', p->'p_fixed_assignments',
      (p->>'p_total_credits')::numeric, coalesce((p->>'p_submitted_at')::timestamptz, now())
    );
  WHEN 'execute_student_course_change' THEN
    result := public.execute_student_course_change(
      (p->>'p_student_id')::uuid, p_campus_id, (p->>'p_semester')::smallint, (p->>'p_academic_year')::integer,
      p->>'p_slot_key', (p->>'p_new_course_id')::uuid, p->>'p_client_idempotency_key'
    );
  WHEN 'execute_manual_course_allocation' THEN
    result := public.execute_manual_course_allocation(
      (p->>'p_student_id')::uuid, p_campus_id, (p->>'p_semester')::smallint, (p->>'p_academic_year')::integer,
      p->>'p_slot_key', (p->>'p_course_id')::uuid, (p->>'p_actor_id')::uuid, p->>'p_actor_role',
      coalesce(p->>'p_allocated_by', 'hod_override')
    );
  WHEN 'claim_allocation_run' THEN
    result := to_jsonb(public.claim_allocation_run(
      p_campus_id, (p->>'p_academic_year')::integer, (p->>'p_semester')::smallint,
      (p->>'p_user_id')::uuid, coalesce((p->>'p_lease_seconds')::int, 300), (p->>'p_fencing_token')::uuid
    ));
  WHEN 'claim_timetable_generation_job' THEN
    result := public.claim_timetable_generation_job(
      p_campus_id, (p->>'p_academic_year')::integer, (p->>'p_semester')::smallint,
      (p->>'p_user_id')::uuid, coalesce((p->>'p_lease_seconds')::int, 600), (p->>'p_fencing_token')::uuid
    );
  WHEN 'publish_timetable_cohort' THEN
    result := public.publish_timetable_cohort(p_campus_id, (p->>'p_academic_year')::integer, (p->>'p_semester')::int);
  WHEN 'mutate_teacher_assignments' THEN
    result := public.mutate_teacher_assignments(
      (p->>'p_actor_id')::uuid, p->>'p_operation', coalesce(p->'p_items', '[]'::jsonb),
      (p->>'p_assignment_id')::uuid, (p->>'p_entry_id')::uuid, (p->>'p_teacher_id')::uuid
    );
  WHEN 'record_campus_sign_in' THEN
    INSERT INTO public.campus_sign_ins(student_id, campus_id, session_type, signed_in_at, location_accuracy_meters, status, source)
    VALUES ((p->>'student_id')::uuid, p_campus_id, p->>'session_type', (p->>'signed_in_at')::timestamptz, (p->>'location_accuracy_meters')::numeric, p->>'status', p->>'source')
    RETURNING to_jsonb(campus_sign_ins) INTO result;
  ELSE
    RAISE EXCEPTION 'Unsupported term operation' USING ERRCODE = '22023';
  END CASE;

  RETURN result;
END $function$;

COMMIT;
