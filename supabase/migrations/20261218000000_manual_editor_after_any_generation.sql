-- Allow opening the manual timetable editor after any timetable generation run
-- (including clean completed solver drafts) and read-only review on published timetables,
-- while still requiring at least one generation job for unpublished drafts, no queued/running
-- jobs, matching director/term authority, and a closed registration deadline.
BEGIN;
SET LOCAL lock_timeout = '10s';
SELECT pg_advisory_xact_lock(76102622134917::bigint);

DO $$
BEGIN
  IF to_regprocedure('public.timetable_manual_context(uuid,text,integer,uuid,integer)') IS NOT NULL THEN
    IF to_regprocedure('public.manual_dependency_vector(uuid,text,integer,integer)') IS NOT NULL THEN
      CREATE OR REPLACE FUNCTION public.timetable_manual_context(
        p_campus_id uuid,
        p_academic_year text,
        p_semester integer,
        p_actor_id uuid,
        p_expected_term integer
      ) RETURNS jsonb
      LANGUAGE plpgsql
      STABLE
      SECURITY INVOKER
      SET search_path = pg_catalog, public, pg_temp
      AS $fn$
      DECLARE
        job public.system_logs;
        version integer;
        deadline timestamptz;
        year text;
        published boolean;
        revision text;
        entries jsonb;
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM public.faculty WHERE id = p_actor_id AND role = 'campus_director' AND campus_id = p_campus_id) THEN
          RAISE EXCEPTION 'Campus director affiliation required' USING ERRCODE = 'P4030';
        END IF;
        SELECT s.term_version, s.deadline, s.academic_year INTO version, deadline, year
        FROM public.campus_settings s WHERE campus_id = p_campus_id;
        IF version IS NULL OR p_expected_term IS DISTINCT FROM version OR p_academic_year IS DISTINCT FROM year THEN
          RAISE EXCEPTION 'Campus term changed; reload the portal' USING ERRCODE = 'P4090';
        END IF;
        IF p_semester IS NULL OR p_semester NOT BETWEEN 1 AND 10 THEN
          RAISE EXCEPTION 'Invalid semester';
        END IF;
        SELECT EXISTS (
          SELECT 1 FROM public.current_timetable_entries e
          LEFT JOIN public.departments d ON d.id = e.department_id
          WHERE coalesce(e.campus_id, d.campus_id) = p_campus_id
            AND e.academic_year = p_academic_year
            AND e.semester = p_semester
            AND e.status = 'published'
        ) INTO published;
        SELECT * INTO job FROM public.current_system_logs
        WHERE log_type = 'timetable_job' AND campus_id = p_campus_id
          AND academic_year = p_academic_year AND semester = p_semester
        ORDER BY created_at DESC, id DESC LIMIT 1;
        IF NOT published AND job.id IS NULL THEN
          RAISE EXCEPTION 'Run timetable generation before using the manual fallback';
        END IF;
        IF (job.id IS NOT NULL AND job.status IN ('queued', 'running')) OR EXISTS (
          SELECT 1 FROM public.current_system_logs
          WHERE campus_id = p_campus_id AND academic_year = p_academic_year AND semester = p_semester
            AND log_type IN ('allocation_run', 'timetable_job') AND status IN ('queued', 'running')
        ) THEN
          RAISE EXCEPTION 'Wait for active allocation and timetable jobs to finish' USING ERRCODE = 'P4090';
        END IF;
        IF NOT published AND (deadline IS NULL OR deadline > clock_timestamp()) THEN
          RAISE EXCEPTION 'Close student registrations before manual scheduling';
        END IF;
        SELECT coalesce(jsonb_agg(to_jsonb(e) || jsonb_build_object('time_slots', to_jsonb(t)) ORDER BY e.id), '[]'::jsonb)
        INTO entries
        FROM public.current_timetable_entries e
        JOIN public.time_slots t ON t.id = e.time_slot_id
        WHERE e.campus_id = p_campus_id AND e.academic_year = p_academic_year AND e.semester = p_semester;
        SELECT md5(jsonb_build_object(
          'job', coalesce(to_jsonb(job), '{}'::jsonb),
          'dependencies', public.manual_dependency_vector(p_campus_id, p_academic_year, p_semester, p_expected_term)
        )::text) INTO revision;
        RETURN jsonb_build_object(
          'job', coalesce(to_jsonb(job), '{}'::jsonb),
          'entries', entries,
          'published', published,
          'revision', revision
        );
      END $fn$;
    ELSE
      CREATE OR REPLACE FUNCTION public.timetable_manual_context(
        p_campus_id uuid,
        p_academic_year text,
        p_semester integer,
        p_actor_id uuid,
        p_expected_term integer
      ) RETURNS jsonb
      LANGUAGE plpgsql
      SECURITY INVOKER
      SET search_path = pg_catalog, public, pg_temp
      AS $fn$
      DECLARE
        job public.system_logs;
        version integer;
        deadline timestamptz;
        year text;
        published boolean;
        revision text;
        entries jsonb;
      BEGIN
        PERFORM pg_advisory_xact_lock(76102622134917::bigint);
        IF NOT EXISTS (SELECT 1 FROM public.faculty WHERE id = p_actor_id AND role = 'campus_director' AND campus_id = p_campus_id) THEN
          RAISE EXCEPTION 'Campus director affiliation required' USING ERRCODE = 'P4030';
        END IF;
        SELECT s.term_version, s.deadline, s.academic_year INTO version, deadline, year
        FROM public.campus_settings s WHERE campus_id = p_campus_id;
        IF version IS NULL OR p_expected_term IS DISTINCT FROM version OR p_academic_year IS DISTINCT FROM year THEN
          RAISE EXCEPTION 'Campus term changed; reload the portal' USING ERRCODE = 'P4090';
        END IF;
        IF p_semester IS NULL OR p_semester NOT BETWEEN 1 AND 10 THEN
          RAISE EXCEPTION 'Invalid semester';
        END IF;
        SELECT EXISTS (
          SELECT 1 FROM public.current_timetable_entries e
          LEFT JOIN public.departments d ON d.id = e.department_id
          WHERE coalesce(e.campus_id, d.campus_id) = p_campus_id
            AND e.academic_year = p_academic_year
            AND e.semester = p_semester
            AND e.status = 'published'
        ) INTO published;
        SELECT * INTO job FROM public.current_system_logs
        WHERE log_type = 'timetable_job' AND campus_id = p_campus_id
          AND academic_year = p_academic_year AND semester = p_semester
        ORDER BY created_at DESC, id DESC LIMIT 1;
        IF NOT published AND job.id IS NULL THEN
          RAISE EXCEPTION 'Run timetable generation before using the manual fallback';
        END IF;
        IF (job.id IS NOT NULL AND job.status IN ('queued', 'running')) OR EXISTS (
          SELECT 1 FROM public.current_system_logs
          WHERE campus_id = p_campus_id AND academic_year = p_academic_year AND semester = p_semester
            AND log_type IN ('allocation_run', 'timetable_job') AND status IN ('queued', 'running')
        ) THEN
          RAISE EXCEPTION 'Wait for active allocation and timetable jobs to finish' USING ERRCODE = 'P4090';
        END IF;
        IF NOT published AND (deadline IS NULL OR deadline > clock_timestamp()) THEN
          RAISE EXCEPTION 'Close student registrations before manual scheduling';
        END IF;
        SELECT coalesce(jsonb_agg(to_jsonb(e) || jsonb_build_object('time_slots', to_jsonb(t)) ORDER BY e.id), '[]'::jsonb)
        INTO entries
        FROM public.current_timetable_entries e
        JOIN public.time_slots t ON t.id = e.time_slot_id
        WHERE e.campus_id = p_campus_id AND e.academic_year = p_academic_year AND e.semester = p_semester;
        SELECT md5(jsonb_build_object(
          'job', coalesce(to_jsonb(job), '{}'::jsonb),
          'entries', entries,
          'registrations', (SELECT md5(string_agg(r::text, ',' ORDER BY r.id)) FROM public.current_student_registrations r WHERE r.campus_id = p_campus_id AND r.academic_year = p_academic_year AND r.semester = p_semester),
          'students', (SELECT md5(string_agg(ROW(s.id, s.department_id, s.current_semester)::text, ',' ORDER BY s.id)) FROM public.students s WHERE s.campus_id = p_campus_id),
          'courses', (SELECT md5(string_agg(c::text, ',' ORDER BY c.id)) FROM public.courses c WHERE c.semester = p_semester),
          'assignments', (SELECT md5(string_agg(a::text, ',' ORDER BY a.id)) FROM public.current_teacher_course_assignments a WHERE a.academic_year = p_academic_year),
          'occupancy', (SELECT md5(string_agg(e::text, ',' ORDER BY e.id)) FROM public.current_timetable_entries e WHERE e.academic_year = p_academic_year),
          'slots', (SELECT md5(string_agg(t::text, ',' ORDER BY t.id)) FROM public.time_slots t),
          'departments', (SELECT md5(string_agg(d::text, ',' ORDER BY d.id)) FROM public.departments d),
          'faculty', (SELECT md5(string_agg(ROW(f.id, f.role, f.department_id, f.campus_id)::text, ',' ORDER BY f.id)) FROM public.faculty f),
          'settings', (SELECT md5(string_agg(s::text, ',' ORDER BY s.campus_id)) FROM public.campus_settings s),
          'allocation', (SELECT md5(string_agg(l::text, ',' ORDER BY l.id)) FROM public.current_system_logs l WHERE l.log_type = 'allocation_run' AND l.campus_id = p_campus_id AND l.semester = p_semester)
        )::text) INTO revision;
        RETURN jsonb_build_object(
          'job', coalesce(to_jsonb(job), '{}'::jsonb),
          'entries', entries,
          'published', published,
          'revision', revision
        );
      END $fn$;
    END IF;

    REVOKE ALL ON FUNCTION public.timetable_manual_context(uuid, text, integer, uuid, integer) FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.timetable_manual_context(uuid, text, integer, uuid, integer) TO service_role;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
