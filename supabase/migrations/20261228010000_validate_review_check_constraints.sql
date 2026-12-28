-- Owner-run forward-only migration: validate the 3 NOT VALID check constraints
-- introduced by review_integrity.sql.
-- Pre-flight (run read-only first in production Supabase SQL Editor):
--   SELECT 'campus_settings.review_credit_range' AS check_name, count(*) AS violations
--     FROM public.campus_settings WHERE NOT (min_credits >= 0 AND max_credits >= min_credits)
--   UNION ALL
--   SELECT 'faculty.review_teacher_department', count(*)
--     FROM public.faculty WHERE NOT (role <> 'teacher' OR department_id IS NOT NULL)
--   UNION ALL
--   SELECT 'period_attendance_sessions.review_attendance_totals', count(*)
--     FROM public.period_attendance_sessions
--     WHERE NOT (total_students >= 0 AND present_count >= 0 AND absent_count >= 0 AND present_count + absent_count = total_students);
-- Only apply this migration once all 3 counts are 0.
-- VALIDATE CONSTRAINT takes SHARE UPDATE EXCLUSIVE (does not block normal reads/writes).
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = to_regclass('public.campus_settings') AND conname = 'review_credit_range'
  ) THEN
    RAISE EXCEPTION 'Missing constraint public.campus_settings.review_credit_range';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = to_regclass('public.faculty') AND conname = 'review_teacher_department'
  ) THEN
    RAISE EXCEPTION 'Missing constraint public.faculty.review_teacher_department';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = to_regclass('public.period_attendance_sessions') AND conname = 'review_attendance_totals'
  ) THEN
    RAISE EXCEPTION 'Missing constraint public.period_attendance_sessions.review_attendance_totals';
  END IF;
END $$;

ALTER TABLE public.campus_settings VALIDATE CONSTRAINT review_credit_range;
ALTER TABLE public.faculty VALIDATE CONSTRAINT review_teacher_department;
ALTER TABLE public.period_attendance_sessions VALIDATE CONSTRAINT review_attendance_totals;

COMMIT;
