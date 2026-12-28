-- Owner-run forward-only migration: run once in the Supabase SQL Editor as postgres
-- AFTER 20261223010000_reduce_disk_io.sql, 20261227000000_campus_semester_parity.sql,
-- 20261227010000_flip_parity_on_promotion.sql, and 20261227020000_course_min_enrollment.sql.
-- Non-destructive:
-- 1. Verifies December 2026 schema prerequisites exist before updating readiness.
-- 2. Re-applies least-privilege execute grants on public.run_current_term_operation
--    (omitted in 20261227000000_campus_semester_parity.sql; applied migration left untouched).
-- 3. Updates public.application_schema_compatibility() and public.production_readiness()
--    to release '2026-12-release' and require December columns, constraints, routine bodies,
--    and least-privilege grants while preserving all existing checks.
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';
SELECT pg_advisory_xact_lock(76102622134917::bigint);

DO $$
BEGIN
  IF to_regprocedure('public.production_readiness_lifecycle()') IS NULL THEN
    RAISE EXCEPTION 'Apply review_readiness.sql before 20261228000000_release_readiness_2026_12.sql';
  END IF;
  IF to_regprocedure('public.submit_past_student_registration(uuid,integer,text,jsonb,text)') IS NULL THEN
    RAISE EXCEPTION 'Apply 20261223000000_past_registration_backfill.sql before 20261228000000_release_readiness_2026_12.sql';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = to_regclass('public.campus_settings')
      AND attname = 'semester_parity'
      AND atttypid = 'text'::regtype
      AND attnotnull
      AND NOT attisdropped
  ) THEN
    RAISE EXCEPTION 'Apply 20261227000000_campus_semester_parity.sql before 20261228000000_release_readiness_2026_12.sql';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = to_regclass('public.campus_settings')
      AND conname = 'campus_settings_semester_parity_check'
  ) THEN
    RAISE EXCEPTION 'Missing campus_settings_semester_parity_check; apply 20261227000000_campus_semester_parity.sql first';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = to_regclass('public.courses')
      AND attname = 'enforce_min_enrollment'
      AND atttypid = 'boolean'::regtype
      AND attnotnull
      AND NOT attisdropped
  ) THEN
    RAISE EXCEPTION 'Apply 20261227020000_course_min_enrollment.sql before 20261228000000_release_readiness_2026_12.sql';
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.run_current_term_operation(uuid, integer, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.run_current_term_operation(uuid, integer, text, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.application_schema_compatibility()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  WITH signatures(name) AS (VALUES
    ('public.timetable_manual_context(uuid,integer,integer,uuid,integer)'),
    ('public.commit_manual_timetable(uuid,integer,integer,uuid,integer,text,jsonb,boolean)'),
    ('public.display_enrollment_counts(jsonb)'),
    ('public.display_period_status(jsonb,date)'),
    ('public.atomic_submit_period_attendance(uuid,date,uuid,uuid[],uuid[],uuid,integer)'),
    ('public.atomic_copy_practical_attendance(uuid,uuid,date,uuid,integer)'),
    ('public.attendance_delivery_roster(uuid)'),
    ('public.assert_attendance_actor(uuid,uuid)'),
    ('public.enqueue_review_job(text,uuid,uuid,integer,integer,integer,jsonb)'),
    ('public.claim_review_job()'),
    ('public.renew_review_job(uuid,uuid)'),
    ('public.finish_review_job(uuid,uuid,text)'),
    ('public.cancel_review_job(uuid,uuid)'),
    ('public.claim_auth_cleanup()'),
    ('public.finish_auth_cleanup(uuid,uuid,text)'),
    ('public.retry_auth_cleanup(uuid,uuid)'),
    ('public.review_delete_accounts(text,uuid,uuid)'),
    ('public.finalize_research_cohort(uuid,integer,integer,uuid,integer,uuid,uuid)'),
    ('public.manual_dependency_vector(uuid,integer,integer,integer)'),
    ('public.review_worker_health()'),
    ('public.submit_past_student_registration(uuid,integer,text,jsonb,text)'),
    ('public.run_current_term_operation(uuid,integer,text,jsonb)'),
    ('public.promote_campus_students_atomic(uuid,uuid,integer)'),
    ('public.update_hod_course_guarded(uuid,uuid,jsonb)'),
    ('public.apply_course_allocation(uuid,uuid,integer,smallint,jsonb,jsonb,jsonb,uuid)')
  ),
  missing AS (SELECT coalesce(jsonb_agg(name), '[]'::jsonb) names FROM signatures WHERE to_regprocedure(name) IS NULL)
  SELECT jsonb_build_object(
    'version', 1,
    'release', '2026-12-release',
    'missing', names,
    'compatible', names = '[]'::jsonb
      AND to_regclass('public.review_jobs') IS NOT NULL
      AND to_regclass('public.auth_cleanup_tasks') IS NOT NULL
      AND to_regclass('public.cohort_schedule_outcomes') IS NOT NULL
      AND to_regclass('public.schedule_dependency_revisions') IS NOT NULL
      AND to_regclass('public.review_worker_state') IS NOT NULL
      AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.student_registrations'::regclass AND tgname = 'enrollment_after_allocation')
      AND EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.period_attendance_sessions'::regclass AND conname = 'review_attendance_totals')
      AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.period_attendance_sessions'::regclass AND tgname = 'review_audit')
  ) FROM missing;
$function$;

CREATE OR REPLACE FUNCTION public.production_readiness()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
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
      ) AS register_ok,
      coalesce(
        (SELECT count(*) = 11 FROM pg_attribute a
          JOIN pg_class c ON c.oid = a.attrelid
          JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND NOT a.attisdropped AND a.atttypid = 'integer'::regtype
            AND (c.relname, a.attname) IN (
              ('assessment_components', 'academic_year'),
              ('campus_settings', 'academic_year'),
              ('cohort_schedule_outcomes', 'academic_year'),
              ('registration_preferences', 'academic_year'),
              ('review_jobs', 'academic_year'),
              ('student_registrations', 'academic_year'),
              ('students', 'academic_year_joined'),
              ('system_logs', 'academic_year'),
              ('teacher_course_assignments', 'academic_year'),
              ('timetable_conflicts', 'academic_year'),
              ('timetable_entries', 'academic_year')
            ))
        AND NOT EXISTS (
          SELECT 1 FROM (VALUES
            ('public.apply_course_allocation(uuid,uuid,text,smallint,jsonb,jsonb,jsonb,uuid)'),
            ('public.atomic_replace_timetable_draft(uuid,text,integer,jsonb,uuid,uuid)'),
            ('public.attendance_student_course_counts(uuid[],uuid,text,integer)'),
            ('public.claim_allocation_run(uuid,text,smallint,uuid,integer,uuid)'),
            ('public.claim_timetable_generation_job(uuid,text,smallint,uuid,integer,uuid)'),
            ('public.commit_manual_timetable(uuid,text,integer,uuid,integer,text,jsonb,boolean)'),
            ('public.course_enrollment_counts(uuid[],text,integer)'),
            ('public.enqueue_review_job(text,uuid,uuid,integer,text,integer,jsonb)'),
            ('public.execute_manual_course_allocation(uuid,uuid,smallint,text,text,uuid,uuid,text,text)'),
            ('public.execute_student_course_change(uuid,uuid,smallint,text,text,uuid,text)'),
            ('public.finalize_research_cohort(uuid,text,integer,uuid,integer,uuid,uuid)'),
            ('public.manual_dependency_vector(uuid,text,integer,integer)'),
            ('public.publish_timetable_cohort(uuid,text,integer)'),
            ('public.submit_student_registration(uuid,uuid,smallint,text,text,jsonb,jsonb,jsonb,numeric,timestamp with time zone)'),
            ('public.timetable_manual_context(uuid,text,integer,uuid,integer)')
          ) AS legacy(sig)
          WHERE to_regprocedure(legacy.sig) IS NOT NULL
        ),
        false
      ) AS academic_year_ok,
      coalesce(
        to_regprocedure('public.claim_review_job()') IS NOT NULL
        AND position('120 seconds' IN pg_get_functiondef('public.claim_review_job()'::regprocedure)) > 0
        AND to_regprocedure('public.review_worker_health()') IS NOT NULL
        AND position('300 seconds' IN pg_get_functiondef('public.review_worker_health()'::regprocedure)) > 0
        AND to_regprocedure('public.guard_term_record()') IS NOT NULL
        AND position('allow_past_reg_backfill' IN pg_get_functiondef('public.guard_term_record()'::regprocedure)) > 0
        AND position('audit_event' IN pg_get_functiondef('public.guard_term_record()'::regprocedure)) = 0
        AND position('allocation_run' IN pg_get_functiondef('public.guard_term_record()'::regprocedure)) > 0,
        false
      ) AS disk_io_ok,
      coalesce(
        EXISTS (SELECT FROM pg_attribute
          WHERE attrelid = to_regclass('public.campus_settings')
            AND attname = 'semester_parity' AND attnotnull AND NOT attisdropped AND atttypid = 'text'::regtype)
        AND EXISTS (SELECT FROM pg_constraint
          WHERE conrelid = to_regclass('public.campus_settings')
            AND conname = 'campus_settings_semester_parity_check')
        AND to_regprocedure('public.run_current_term_operation(uuid,integer,text,jsonb)') IS NOT NULL
        AND position('semester_parity' IN pg_get_functiondef(
          'public.run_current_term_operation(uuid,integer,text,jsonb)'::regprocedure)) > 0
        AND has_function_privilege('service_role',
          to_regprocedure('public.run_current_term_operation(uuid,integer,text,jsonb)'), 'EXECUTE')
        AND NOT has_function_privilege('anon',
          to_regprocedure('public.run_current_term_operation(uuid,integer,text,jsonb)'), 'EXECUTE')
        AND NOT has_function_privilege('authenticated',
          to_regprocedure('public.run_current_term_operation(uuid,integer,text,jsonb)'), 'EXECUTE'),
        false
      ) AS parity_ok,
      coalesce(
        to_regprocedure('public.promote_campus_students_atomic(uuid,uuid,integer)') IS NOT NULL
        AND position('semester_parity' IN pg_get_functiondef(
          'public.promote_campus_students_atomic(uuid,uuid,integer)'::regprocedure)) > 0
        AND position('previous_semester_parity' IN pg_get_functiondef(
          'public.promote_campus_students_atomic(uuid,uuid,integer)'::regprocedure)) > 0
        AND has_function_privilege('service_role',
          to_regprocedure('public.promote_campus_students_atomic(uuid,uuid,integer)'), 'EXECUTE')
        AND NOT has_function_privilege('anon',
          to_regprocedure('public.promote_campus_students_atomic(uuid,uuid,integer)'), 'EXECUTE')
        AND NOT has_function_privilege('authenticated',
          to_regprocedure('public.promote_campus_students_atomic(uuid,uuid,integer)'), 'EXECUTE'),
        false
      ) AS parity_promotion_ok,
      coalesce(
        EXISTS (SELECT FROM pg_attribute
          WHERE attrelid = to_regclass('public.courses')
            AND attname = 'enforce_min_enrollment' AND attnotnull AND NOT attisdropped AND atttypid = 'boolean'::regtype)
        AND to_regprocedure('public.update_hod_course_guarded(uuid,uuid,jsonb)') IS NOT NULL
        AND position('enforce_min_enrollment' IN pg_get_functiondef(
          'public.update_hod_course_guarded(uuid,uuid,jsonb)'::regprocedure)) > 0
        AND to_regprocedure('public.apply_course_allocation(uuid,uuid,integer,smallint,jsonb,jsonb,jsonb,uuid)') IS NOT NULL
        AND position('below_min_enrollment' IN pg_get_functiondef(
          'public.apply_course_allocation(uuid,uuid,integer,smallint,jsonb,jsonb,jsonb,uuid)'::regprocedure)) > 0
        AND has_function_privilege('service_role',
          to_regprocedure('public.update_hod_course_guarded(uuid,uuid,jsonb)'), 'EXECUTE')
        AND NOT has_function_privilege('anon',
          to_regprocedure('public.update_hod_course_guarded(uuid,uuid,jsonb)'), 'EXECUTE')
        AND NOT has_function_privilege('authenticated',
          to_regprocedure('public.update_hod_course_guarded(uuid,uuid,jsonb)'), 'EXECUTE')
        AND has_function_privilege('service_role',
          to_regprocedure('public.apply_course_allocation(uuid,uuid,integer,smallint,jsonb,jsonb,jsonb,uuid)'), 'EXECUTE')
        AND NOT has_function_privilege('anon',
          to_regprocedure('public.apply_course_allocation(uuid,uuid,integer,smallint,jsonb,jsonb,jsonb,uuid)'), 'EXECUTE')
        AND NOT has_function_privilege('authenticated',
          to_regprocedure('public.apply_course_allocation(uuid,uuid,integer,smallint,jsonb,jsonb,jsonb,uuid)'), 'EXECUTE'),
        false
      ) AS min_enrollment_ok
  )
  SELECT jsonb_build_object(
    'ready', (public.production_readiness_lifecycle()->>'ready')::boolean
      AND (base->>'compatible')::boolean AND assessment_ok AND register_ok AND academic_year_ok
      AND disk_io_ok AND parity_ok AND parity_promotion_ok AND min_enrollment_ok,
    'schema', base || jsonb_build_object(
      'compatible', (base->>'compatible')::boolean AND assessment_ok AND register_ok AND academic_year_ok
        AND disk_io_ok AND parity_ok AND parity_promotion_ok AND min_enrollment_ok,
      'assessmentVersion', CASE WHEN assessment_ok THEN 1 ELSE 0 END,
      'registerNumberVersion', CASE WHEN register_ok THEN 1 ELSE 0 END,
      'academicYearVersion', CASE WHEN academic_year_ok THEN 1 ELSE 0 END,
      'diskIoVersion', CASE WHEN disk_io_ok THEN 1 ELSE 0 END,
      'semesterParityVersion', CASE WHEN parity_ok THEN 1 ELSE 0 END,
      'parityPromotionVersion', CASE WHEN parity_promotion_ok THEN 1 ELSE 0 END,
      'minEnrollmentVersion', CASE WHEN min_enrollment_ok THEN 1 ELSE 0 END,
      'decemberReleaseVersion', CASE WHEN disk_io_ok AND parity_ok AND parity_promotion_ok AND min_enrollment_ok THEN 1 ELSE 0 END,
      'missing', (base->'missing')
        || CASE WHEN assessment_ok THEN '[]'::jsonb ELSE '["assessment_book_v1"]'::jsonb END
        || CASE WHEN register_ok THEN '[]'::jsonb ELSE '["register_number_v1"]'::jsonb END
        || CASE WHEN academic_year_ok THEN '[]'::jsonb ELSE '["academic_year_int_v1"]'::jsonb END
        || CASE WHEN disk_io_ok THEN '[]'::jsonb ELSE '["disk_io_v1"]'::jsonb END
        || CASE WHEN parity_ok THEN '[]'::jsonb ELSE '["semester_parity_v1"]'::jsonb END
        || CASE WHEN parity_promotion_ok THEN '[]'::jsonb ELSE '["parity_promotion_v1"]'::jsonb END
        || CASE WHEN min_enrollment_ok THEN '[]'::jsonb ELSE '["min_enrollment_v1"]'::jsonb END
    )
  ) FROM capability;
$function$;

REVOKE ALL ON FUNCTION public.application_schema_compatibility() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.application_schema_compatibility() TO service_role;
REVOKE ALL ON FUNCTION public.production_readiness() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.production_readiness() TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
