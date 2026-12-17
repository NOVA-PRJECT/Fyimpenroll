-- Enable safe auth.users deletions from Supabase Auth while preserving historical academic,
-- scheduling, attendance, and teaching assignment records.
-- Live/fresh compatible: updates admins/faculty to ON DELETE CASCADE, timetable_entries(generated_by)
-- and teacher_course_assignments(teacher_id) to ON DELETE SET NULL, and allows concluded-term /
-- finalized-cohort triggers to clear user references only when the referenced auth.users row is gone.
BEGIN;
SET LOCAL lock_timeout = '10s';
SELECT pg_advisory_xact_lock(76102622134917::bigint);

CREATE OR REPLACE FUNCTION public.is_deleted_auth_user_nullification(
  p_old jsonb,
  p_new jsonb,
  p_cols text[]
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  col text;
  old_uid uuid;
  saw_change boolean := false;
BEGIN
  IF (p_new - p_cols) IS DISTINCT FROM (p_old - p_cols) THEN
    RETURN false;
  END IF;

  FOREACH col IN ARRAY p_cols LOOP
    IF (p_new -> col) IS DISTINCT FROM (p_old -> col) THEN
      IF (p_new ->> col) IS NOT NULL THEN
        RETURN false;
      END IF;
      old_uid := (p_old ->> col)::uuid;
      IF old_uid IS NULL OR EXISTS (SELECT 1 FROM auth.users u WHERE u.id = old_uid) THEN
        RETURN false;
      END IF;
      saw_change := true;
    END IF;
  END LOOP;

  RETURN saw_change;
END $$;

-- 1. Account profile tables cascade when an auth.users account is removed.
ALTER TABLE public.admins DROP CONSTRAINT IF EXISTS admins_id_fkey;
ALTER TABLE public.admins
  ADD CONSTRAINT admins_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public.faculty DROP CONSTRAINT IF EXISTS faculty_id_fkey;
ALTER TABLE public.faculty
  ADD CONSTRAINT faculty_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- 2. Historical schedule attribution clears instead of blocking deletion.
ALTER TABLE public.timetable_entries DROP CONSTRAINT IF EXISTS timetable_entries_generated_by_fkey;
ALTER TABLE public.timetable_entries
  ADD CONSTRAINT timetable_entries_generated_by_fkey FOREIGN KEY (generated_by) REFERENCES auth.users(id) ON DELETE SET NULL;

-- 3. Preserve teacher_course_assignments history when a teacher's Auth account is deleted,
-- while continuing to reject null teacher_id on inserts or ordinary updates.
CREATE OR REPLACE FUNCTION public.guard_assignment_teacher_presence()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.teacher_id IS NULL THEN
    IF TG_OP = 'INSERT'
      OR OLD.teacher_id IS NULL
      OR EXISTS (SELECT 1 FROM auth.users u WHERE u.id = OLD.teacher_id)
    THEN
      RAISE EXCEPTION 'null value in column "teacher_id" of relation "teacher_course_assignments" violates not-null constraint'
        USING ERRCODE = '23502';
    END IF;
  END IF;
  RETURN NEW;
END $$;

ALTER TABLE public.teacher_course_assignments ALTER COLUMN teacher_id DROP NOT NULL;
ALTER TABLE public.teacher_course_assignments DROP CONSTRAINT IF EXISTS teacher_course_assignments_teacher_id_fkey;
ALTER TABLE public.teacher_course_assignments
  ADD CONSTRAINT teacher_course_assignments_teacher_id_fkey FOREIGN KEY (teacher_id) REFERENCES auth.users(id) ON DELETE SET NULL;

DROP TRIGGER IF EXISTS a_guard_assignment_teacher_presence ON public.teacher_course_assignments;
CREATE TRIGGER a_guard_assignment_teacher_presence
  BEFORE INSERT OR UPDATE OF teacher_id ON public.teacher_course_assignments
  FOR EACH ROW EXECUTE FUNCTION public.guard_assignment_teacher_presence();

-- 4. Guard legacy audit tables if present in older/fresh schemas (absent in live DB).
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = to_regclass('public.graduation_operations')
      AND conname = 'graduation_operations_initiated_by_fkey'
      AND contype = 'f'
  ) THEN
    ALTER TABLE public.graduation_operations ALTER COLUMN initiated_by DROP NOT NULL;
    ALTER TABLE public.graduation_operations DROP CONSTRAINT graduation_operations_initiated_by_fkey;
    ALTER TABLE public.graduation_operations
      ADD CONSTRAINT graduation_operations_initiated_by_fkey FOREIGN KEY (initiated_by) REFERENCES auth.users(id) ON DELETE SET NULL;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = to_regclass('public.period_unlock_requests')
      AND conname = 'period_unlock_requests_unlocked_by_fkey'
      AND contype = 'f'
  ) THEN
    ALTER TABLE public.period_unlock_requests ALTER COLUMN unlocked_by DROP NOT NULL;
    ALTER TABLE public.period_unlock_requests DROP CONSTRAINT period_unlock_requests_unlocked_by_fkey;
    ALTER TABLE public.period_unlock_requests
      ADD CONSTRAINT period_unlock_requests_unlocked_by_fkey FOREIGN KEY (unlocked_by) REFERENCES auth.users(id) ON DELETE SET NULL;
  END IF;
END $$;

-- 5. Allow FK ON DELETE SET NULL updates on concluded-term / finalized rows strictly when
-- the previous user UUID has already been deleted from auth.users.
DO $$
DECLARE
  fn_def text;
BEGIN
  IF to_regprocedure('public.guard_term_record()') IS NOT NULL THEN
    CREATE OR REPLACE FUNCTION public.guard_term_record()
    RETURNS trigger
    LANGUAGE plpgsql
    SET search_path = pg_catalog, public, pg_temp
    AS $fn$
    DECLARE host uuid; version integer; kind text;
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
        IF NOT EXISTS (SELECT 1 FROM public.students WHERE id = NEW.student_id AND campus_id = NEW.campus_id AND current_semester = NEW.semester AND current_semester BETWEEN 1 AND 10) THEN
          RAISE EXCEPTION 'Registration requires the student active semester' USING ERRCODE = 'P4090';
        END IF;
      END IF;
      RETURN NEW;
    END $fn$;
  END IF;

  IF to_regprocedure('public.guard_research_finalization()') IS NOT NULL THEN
    CREATE OR REPLACE FUNCTION public.guard_research_finalization()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY INVOKER
    SET search_path = pg_catalog, public, pg_temp
    AS $fn$
    DECLARE row_data jsonb; cid uuid; yr text; sem integer; term integer;
    BEGIN
      IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'timetable_entries'
        AND public.is_deleted_auth_user_nullification(to_jsonb(OLD), to_jsonb(NEW), ARRAY['teacher_id', 'generated_by']) THEN
        RETURN NEW;
      END IF;
      IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'teacher_course_assignments'
        AND public.is_deleted_auth_user_nullification(to_jsonb(OLD), to_jsonb(NEW), ARRAY['teacher_id', 'assigned_by']) THEN
        RETURN NEW;
      END IF;

      row_data := CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
      cid := (row_data ->> 'campus_id')::uuid;
      yr := row_data ->> 'academic_year';
      sem := (row_data ->> 'semester')::int;
      term := (row_data ->> 'term_version')::int;
      IF EXISTS (
        SELECT 1 FROM public.cohort_schedule_outcomes o
        JOIN public.campus_settings s ON s.campus_id = o.campus_id AND s.term_version = o.term_version
        WHERE o.campus_id = cid AND o.academic_year = yr AND o.semester = sem AND (term IS NULL OR term = o.term_version)
      ) THEN
        IF TG_TABLE_NAME = 'system_logs' AND row_data ->> 'log_type' NOT IN ('allocation_run', 'timetable_job') THEN
          RETURN coalesce(NEW, OLD);
        END IF;
        RAISE EXCEPTION 'Research-only cohort scheduling is finalized' USING ERRCODE = 'P4090';
      END IF;
      RETURN coalesce(NEW, OLD);
    END $fn$;
  END IF;

  IF to_regprocedure('public.commit_manual_timetable(uuid,text,integer,uuid,integer,text,jsonb,boolean)') IS NOT NULL THEN
    SELECT pg_get_functiondef('public.commit_manual_timetable(uuid,text,integer,uuid,integer,text,jsonb,boolean)'::regprocedure) INTO fn_def;
    IF position('AND a.course_id = course.id' IN fn_def) > 0
       AND position('AND a.teacher_id IS NOT NULL' IN fn_def) = 0 THEN
      fn_def := replace(fn_def, 'AND a.course_id = course.id', 'AND a.course_id = course.id AND a.teacher_id IS NOT NULL');
      EXECUTE fn_def;
    ELSIF position('AND a.course_id=course.id' IN fn_def) > 0
       AND position('a.teacher_id IS NOT NULL' IN fn_def) = 0 THEN
      fn_def := replace(fn_def, 'AND a.course_id=course.id', 'AND a.course_id=course.id AND a.teacher_id IS NOT NULL');
      EXECUTE fn_def;
    END IF;
  END IF;
END $$;

REVOKE ALL ON FUNCTION
  public.is_deleted_auth_user_nullification(jsonb, jsonb, text[]),
  public.guard_assignment_teacher_presence()
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.is_deleted_auth_user_nullification(jsonb, jsonb, text[]),
  public.guard_assignment_teacher_presence()
TO service_role;

DO $$
BEGIN
  IF to_regprocedure('public.guard_term_record()') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.guard_term_record() FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.guard_term_record() TO service_role;
  END IF;
  IF to_regprocedure('public.guard_research_finalization()') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.guard_research_finalization() FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.guard_research_finalization() TO service_role;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
