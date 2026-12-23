-- Owner-run migration: run this complete file once in the Supabase SQL Editor as postgres
-- AFTER 20261222162000_academic_year_integer.sql and 20261223000000_past_registration_backfill.sql.
-- Non-destructive CREATE OR REPLACE FUNCTION updates only (no tables, rows, or indexes dropped).
-- Reduces Disk IO, dirty-buffer/WAL churn, autovacuum triggers, and global advisory-lock contention.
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
    RAISE EXCEPTION 'Apply 20261222162000_academic_year_integer.sql before 20261223010000_reduce_disk_io.sql';
  END IF;
  IF to_regprocedure('public.submit_past_student_registration(uuid,integer,text,jsonb,text)') IS NULL THEN
    RAISE EXCEPTION 'Apply 20261223000000_past_registration_backfill.sql before 20261223010000_reduce_disk_io.sql';
  END IF;
  IF to_regclass('public.review_jobs') IS NULL OR to_regclass('public.review_worker_state') IS NULL THEN
    RAISE EXCEPTION 'Apply review_operations.sql before 20261223010000_reduce_disk_io.sql';
  END IF;
END $$;

-- 1. Avoid firing system_logs' statement-level global write lock trigger when no active timetable job exists.
CREATE OR REPLACE FUNCTION public.recover_expired_timetable_workers()
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  affected integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.system_logs
    WHERE log_type = 'timetable_job' AND status IN ('queued', 'running')
  ) THEN
    RETURN 0;
  END IF;

  UPDATE public.system_logs l
  SET status = 'failed',
      error_message = 'Legacy worker lease expired',
      completed_at = clock_timestamp(),
      updated_at = clock_timestamp()
  WHERE log_type = 'timetable_job'
    AND status IN ('queued', 'running')
    AND updated_at <= clock_timestamp() - (coalesce((metadata->>'lease_seconds')::int, 600) * interval '1 second')
    AND NOT EXISTS (
      SELECT 1 FROM public.review_jobs q
      WHERE q.id = l.id AND q.status IN ('queued', 'running')
    );

  GET DIAGNOSTICS affected = ROW_COUNT;
  RETURN affected;
END $fn$;

-- 2. Stop unconditional review_worker_state dead-tuple/WAL churn and skip idle reconciliation UPDATEs.
CREATE OR REPLACE FUNCTION public.claim_review_job()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  j public.review_jobs;
  token uuid := gen_random_uuid();
BEGIN
  -- One shared expensive-job slot across every worker/API instance.
  PERFORM pg_advisory_xact_lock(76102622134917::bigint);
  PERFORM pg_advisory_xact_lock(76102622134918::bigint);

  -- Write worker heartbeat at most once every 120 seconds instead of every idle poll.
  IF NOT EXISTS (
    SELECT 1 FROM public.review_worker_state
    WHERE id = true AND last_seen > clock_timestamp() - interval '120 seconds'
  ) THEN
    INSERT INTO public.review_worker_state (id, last_seen)
    VALUES (true, clock_timestamp())
    ON CONFLICT (id) DO UPDATE
      SET last_seen = clock_timestamp()
      WHERE public.review_worker_state.last_seen <= clock_timestamp() - interval '120 seconds';
  END IF;

  -- Skip reconciliation UPDATEs (and system_logs' global write lock trigger) when the queue is empty.
  IF NOT EXISTS (
    SELECT 1 FROM public.review_jobs
    WHERE status IN ('queued', 'running')
  ) THEN
    RETURN NULL;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.review_jobs
    WHERE status = 'running' AND lease_until > clock_timestamp()
  ) THEN
    RETURN NULL;
  END IF;

  UPDATE public.review_jobs q
  SET status = 'completed', updated_at = clock_timestamp()
  FROM public.system_logs l
  WHERE q.id = l.id AND q.status IN ('queued', 'running') AND l.status = 'completed';

  UPDATE public.review_jobs
  SET status = 'failed', error = 'Worker retry limit reached', updated_at = clock_timestamp()
  WHERE status = 'running' AND lease_until <= clock_timestamp() AND attempts >= 3;

  UPDATE public.system_logs l
  SET status = 'failed', error_message = q.error, updated_at = clock_timestamp(), completed_at = clock_timestamp()
  FROM public.review_jobs q
  WHERE q.id = l.id AND q.status = 'failed' AND l.status IN ('queued', 'running');

  SELECT * INTO j
  FROM public.review_jobs
  WHERE status = 'queued' OR (status = 'running' AND lease_until <= clock_timestamp())
  ORDER BY created_at, id
  LIMIT 1
  FOR UPDATE SKIP LOCKED;

  IF NOT FOUND THEN RETURN NULL; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.campus_settings
    WHERE campus_id = j.campus_id AND term_version = j.term_version AND academic_year = j.academic_year
  ) OR NOT EXISTS (
    SELECT 1 FROM public.faculty
    WHERE id = j.actor_id AND role = 'campus_director' AND campus_id = j.campus_id
  ) THEN
    UPDATE public.review_jobs SET status = 'failed', error = 'Authority or term changed', updated_at = clock_timestamp() WHERE id = j.id;
    UPDATE public.system_logs SET status = 'failed', error_message = 'Authority or term changed', completed_at = clock_timestamp(), updated_at = clock_timestamp() WHERE id = j.id;
    RETURN NULL;
  END IF;

  UPDATE public.review_jobs
  SET status = 'running',
      fence = token,
      attempts = attempts + 1,
      lease_until = clock_timestamp() + interval '90 seconds',
      updated_at = clock_timestamp()
  WHERE id = j.id
  RETURNING * INTO j;

  UPDATE public.system_logs
  SET status = 'running',
      started_at = clock_timestamp(),
      updated_at = clock_timestamp(),
      completed_at = NULL,
      error_message = NULL,
      metadata = metadata || jsonb_build_object('fencing_token', token, 'lease_seconds', 600)
  WHERE id = j.id;

  RETURN to_jsonb(j);
END $fn$;

-- 3. Match worker health window (300s) to the 120s heartbeat cadence and 120s max idle poll.
CREATE OR REPLACE FUNCTION public.review_worker_health()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
  SELECT EXISTS (
    SELECT 1 FROM public.review_worker_state
    WHERE last_seen > clock_timestamp() - interval '300 seconds'
  );
$fn$;

-- 4. Skip campus_settings lookup for non-worker system_logs rows (e.g. audit_event)
-- and fetch term_version + academic_year in a single lookup instead of two.
-- Preserves all past-registration backfill and deleted-auth-user guards from 20261223000000_past_registration_backfill.sql.
CREATE OR REPLACE FUNCTION public.guard_term_record()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  host uuid;
  version integer;
  current_year integer;
  kind text;
BEGIN
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;

  IF TG_TABLE_NAME = 'system_logs' THEN
    kind := NEW.log_type;
    IF kind NOT IN ('allocation_run', 'timetable_job') THEN RETURN NEW; END IF;
  END IF;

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

  SELECT term_version, academic_year
    INTO version, current_year
  FROM public.campus_settings
  WHERE campus_id = host;

  IF version IS NULL THEN RAISE EXCEPTION 'Campus term is unavailable' USING ERRCODE = 'P4090'; END IF;
  IF NEW.academic_year IS DISTINCT FROM current_year THEN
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

REVOKE ALL ON FUNCTION public.recover_expired_timetable_workers() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recover_expired_timetable_workers() TO service_role;
REVOKE ALL ON FUNCTION public.claim_review_job() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_review_job() TO service_role;
REVOKE ALL ON FUNCTION public.review_worker_health() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_worker_health() TO service_role;
REVOKE ALL ON FUNCTION public.guard_term_record() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_term_record() TO service_role;

COMMIT;
