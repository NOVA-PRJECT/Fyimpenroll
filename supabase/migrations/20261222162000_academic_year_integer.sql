-- Convert academic_year and academic_year_joined from text (e.g. '2026-27')
-- to single-year integer (e.g. 2026) with DB bounds 2024..2100.
-- Safe to re-run: checks column types before altering and drops legacy text overloads.
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';

CREATE OR REPLACE FUNCTION pg_temp.parse_academic_year_int(p_raw text)
RETURNS integer
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  trimmed text;
  start_year integer;
  end_short integer;
BEGIN
  IF p_raw IS NULL THEN RETURN NULL; END IF;
  trimmed := btrim(p_raw);
  IF trimmed ~ '^\d{4}$' THEN
    start_year := trimmed::integer;
  ELSIF trimmed ~ '^\d{4}-\d{2}$' THEN
    start_year := substring(trimmed, 1, 4)::integer;
    end_short := substring(trimmed, 6, 2)::integer;
    IF (start_year + 1) % 100 <> end_short THEN
      RAISE EXCEPTION 'Invalid non-consecutive academic year value: %', p_raw;
    END IF;
  ELSE
    RAISE EXCEPTION 'Invalid academic year value: %', p_raw;
  END IF;
  IF start_year < 2024 OR start_year > 2100 THEN
    RAISE EXCEPTION 'Academic year out of allowed range (2024-2100): %', p_raw;
  END IF;
  RETURN start_year;
END $$;

DO $$
DECLARE
  trig record;
  saved_triggers text[] := ARRAY[]::text[];
  trig_def text;
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND NOT a.attisdropped AND a.atttypid = 'text'::regtype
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
      )
  ) THEN
    DROP VIEW IF EXISTS public.current_student_registrations;
    DROP VIEW IF EXISTS public.current_system_logs;
    DROP VIEW IF EXISTS public.current_teacher_course_assignments;
    DROP VIEW IF EXISTS public.current_timetable_entries;

    -- Save and drop any triggers whose definition (UPDATE OF / WHEN) depends on these columns.
    FOR trig IN
      SELECT DISTINCT c.relname AS tbl, t.tgname, pg_get_triggerdef(t.oid) AS def
      FROM pg_depend d
      JOIN pg_trigger t ON t.oid = d.objid
      JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE d.classid = 'pg_trigger'::regclass
        AND d.refclassid = 'pg_class'::regclass
        AND n.nspname = 'public'
        AND NOT t.tgisinternal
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
        )
      ORDER BY c.relname, t.tgname
    LOOP
      saved_triggers := array_append(saved_triggers, trig.def);
      EXECUTE format('DROP TRIGGER %I ON public.%I', trig.tgname, trig.tbl);
    END LOOP;

    IF EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = 'public.assessment_components'::regclass AND attname = 'academic_year' AND NOT attisdropped AND atttypid = 'text'::regtype
    ) THEN
      ALTER TABLE public.assessment_components ALTER COLUMN academic_year TYPE integer USING pg_temp.parse_academic_year_int(academic_year);
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = 'public.campus_settings'::regclass AND attname = 'academic_year' AND NOT attisdropped AND atttypid = 'text'::regtype
    ) THEN
      ALTER TABLE public.campus_settings ALTER COLUMN academic_year TYPE integer USING pg_temp.parse_academic_year_int(academic_year);
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = 'public.cohort_schedule_outcomes'::regclass AND attname = 'academic_year' AND NOT attisdropped AND atttypid = 'text'::regtype
    ) THEN
      ALTER TABLE public.cohort_schedule_outcomes ALTER COLUMN academic_year TYPE integer USING pg_temp.parse_academic_year_int(academic_year);
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = 'public.registration_preferences'::regclass AND attname = 'academic_year' AND NOT attisdropped AND atttypid = 'text'::regtype
    ) THEN
      ALTER TABLE public.registration_preferences ALTER COLUMN academic_year TYPE integer USING pg_temp.parse_academic_year_int(academic_year);
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = 'public.review_jobs'::regclass AND attname = 'academic_year' AND NOT attisdropped AND atttypid = 'text'::regtype
    ) THEN
      ALTER TABLE public.review_jobs ALTER COLUMN academic_year TYPE integer USING pg_temp.parse_academic_year_int(academic_year);
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = 'public.student_registrations'::regclass AND attname = 'academic_year' AND NOT attisdropped AND atttypid = 'text'::regtype
    ) THEN
      ALTER TABLE public.student_registrations ALTER COLUMN academic_year TYPE integer USING pg_temp.parse_academic_year_int(academic_year);
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = 'public.students'::regclass AND attname = 'academic_year_joined' AND NOT attisdropped AND atttypid = 'text'::regtype
    ) THEN
      ALTER TABLE public.students ALTER COLUMN academic_year_joined TYPE integer USING pg_temp.parse_academic_year_int(academic_year_joined);
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = 'public.system_logs'::regclass AND attname = 'academic_year' AND NOT attisdropped AND atttypid = 'text'::regtype
    ) THEN
      ALTER TABLE public.system_logs ALTER COLUMN academic_year TYPE integer USING pg_temp.parse_academic_year_int(academic_year);
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = 'public.teacher_course_assignments'::regclass AND attname = 'academic_year' AND NOT attisdropped AND atttypid = 'text'::regtype
    ) THEN
      ALTER TABLE public.teacher_course_assignments ALTER COLUMN academic_year TYPE integer USING pg_temp.parse_academic_year_int(academic_year);
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = 'public.timetable_conflicts'::regclass AND attname = 'academic_year' AND NOT attisdropped AND atttypid = 'text'::regtype
    ) THEN
      ALTER TABLE public.timetable_conflicts ALTER COLUMN academic_year TYPE integer USING pg_temp.parse_academic_year_int(academic_year);
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = 'public.timetable_entries'::regclass AND attname = 'academic_year' AND NOT attisdropped AND atttypid = 'text'::regtype
    ) THEN
      ALTER TABLE public.timetable_entries ALTER COLUMN academic_year TYPE integer USING pg_temp.parse_academic_year_int(academic_year);
    END IF;

    FOREACH trig_def IN ARRAY saved_triggers LOOP
      EXECUTE trig_def;
    END LOOP;
  END IF;
END $$;

DO $$
DECLARE
  rec record;
  cname text;
BEGIN
  FOR rec IN SELECT * FROM (VALUES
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
  ) AS cols(tbl, col) LOOP
    cname := rec.tbl || '_' || rec.col || '_range_chk';
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conrelid = format('public.%I', rec.tbl)::regclass AND conname = cname
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (%I BETWEEN 2024 AND 2100)',
        rec.tbl, cname, rec.col
      );
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE VIEW public.current_student_registrations WITH (security_invoker=true) AS
  SELECT r.* FROM public.student_registrations r
  WHERE r.term_version = public.campus_term_version(r.campus_id)
    AND r.academic_year = (SELECT s.academic_year FROM public.campus_settings s WHERE s.campus_id = r.campus_id);

CREATE OR REPLACE VIEW public.current_timetable_entries WITH (security_invoker=true) AS
  SELECT r.* FROM public.timetable_entries r
  WHERE r.term_version = public.campus_term_version(coalesce(r.campus_id, (SELECT d.campus_id FROM public.departments d WHERE d.id = r.department_id)))
    AND r.academic_year = (SELECT s.academic_year FROM public.campus_settings s WHERE s.campus_id = coalesce(r.campus_id, (SELECT d.campus_id FROM public.departments d WHERE d.id = r.department_id)));

CREATE OR REPLACE VIEW public.current_teacher_course_assignments WITH (security_invoker=true) AS
  SELECT r.* FROM public.teacher_course_assignments r
  WHERE r.term_version = public.campus_term_version(r.campus_id)
    AND r.academic_year = (SELECT s.academic_year FROM public.campus_settings s WHERE s.campus_id = r.campus_id);

CREATE OR REPLACE VIEW public.current_system_logs WITH (security_invoker=true) AS
  SELECT r.* FROM public.system_logs r
  WHERE r.term_version = public.campus_term_version(r.campus_id)
    AND r.academic_year = (SELECT s.academic_year FROM public.campus_settings s WHERE s.campus_id = r.campus_id);

REVOKE ALL ON public.current_student_registrations, public.current_timetable_entries,
  public.current_teacher_course_assignments, public.current_system_logs
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.current_student_registrations, public.current_timetable_entries,
  public.current_teacher_course_assignments, public.current_system_logs
  TO service_role;
GRANT DELETE ON public.current_timetable_entries, public.current_teacher_course_assignments TO service_role;
GRANT UPDATE, DELETE ON public.current_system_logs TO service_role;

-- Drop legacy text-signature RPC overloads before installing integer signatures.
DROP FUNCTION IF EXISTS public.apply_course_allocation(uuid,uuid,text,smallint,jsonb,jsonb,jsonb,uuid);
DROP FUNCTION IF EXISTS public.atomic_replace_timetable_draft(uuid,text,integer,jsonb,uuid,uuid);
DROP FUNCTION IF EXISTS public.attendance_student_course_counts(uuid[],uuid,text,integer);
DROP FUNCTION IF EXISTS public.claim_allocation_run(uuid,text,smallint,uuid,integer,uuid);
DROP FUNCTION IF EXISTS public.claim_timetable_generation_job(uuid,text,smallint,uuid,integer,uuid);
DROP FUNCTION IF EXISTS public.commit_manual_timetable(uuid,text,integer,uuid,integer,text,jsonb,boolean);
DROP FUNCTION IF EXISTS public.course_enrollment_counts(uuid[],text,integer);
DROP FUNCTION IF EXISTS public.enqueue_review_job(text,uuid,uuid,integer,text,integer,jsonb);
DROP FUNCTION IF EXISTS public.execute_manual_course_allocation(uuid,uuid,smallint,text,text,uuid,uuid,text,text);
DROP FUNCTION IF EXISTS public.execute_student_course_change(uuid,uuid,smallint,text,text,uuid,text);
DROP FUNCTION IF EXISTS public.finalize_research_cohort(uuid,text,integer,uuid,integer,uuid,uuid);
DROP FUNCTION IF EXISTS public.manual_dependency_vector(uuid,text,integer,integer);
DROP FUNCTION IF EXISTS public.publish_timetable_cohort(uuid,text,integer);
DROP FUNCTION IF EXISTS public.submit_student_registration(uuid,uuid,smallint,text,text,jsonb,jsonb,jsonb,numeric,timestamp with time zone);
DROP FUNCTION IF EXISTS public.timetable_manual_context(uuid,text,integer,uuid,integer);

-- Recreate all 15 signature-changed RPCs and 8 body-updated functions.
CREATE OR REPLACE FUNCTION public.apply_course_allocation(p_run_id uuid, p_campus_id uuid, p_academic_year integer, p_semester smallint, p_allocations jsonb, p_unallocated jsonb DEFAULT '[]'::jsonb, p_summary jsonb DEFAULT '{}'::jsonb, p_fencing_token uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
    item RECORD;
    v_run_rec RECORD;
    v_published_count INT;
    v_student_id UUID;
    v_reg_id UUID;
    v_slot_key TEXT;
    v_course_id UUID;
    v_meta JSONB;
    v_sql TEXT;
    v_course_rec RECORD;
    v_existing_count INT;
    v_active_token UUID;
BEGIN
  PERFORM public.review_global_lock('apply_course_allocation');
    PERFORM pg_advisory_xact_lock(hashtext('timetable:' || p_campus_id::text || ':' || p_academic_year::text || ':' || p_semester::text));
    PERFORM pg_advisory_xact_lock(hashtext('allocation_claim_' || p_campus_id::text || '_' || p_academic_year::text || '_' || p_semester::text));
    IF p_allocations IS NULL OR jsonb_typeof(p_allocations) <> 'array' OR p_unallocated IS NULL OR jsonb_typeof(p_unallocated) <> 'array'
      OR p_summary IS NULL OR jsonb_typeof(p_summary) <> 'object' THEN RAISE EXCEPTION 'Invalid allocation payload'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_allocations) a GROUP BY a->>'student_id',a->>'slot_key' HAVING count(*)>1) THEN
      RAISE EXCEPTION 'Duplicate allocation for a student slot'; END IF;
    -- 1. Validate run exists, matches cohort, and is running
    SELECT * INTO v_run_rec
    FROM public.current_system_logs
    WHERE id = p_run_id
      AND log_type = 'allocation_run'
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Allocation run record % not found', p_run_id;
    END IF;

    IF v_run_rec.campus_id IS DISTINCT FROM p_campus_id OR
       v_run_rec.academic_year IS DISTINCT FROM p_academic_year OR
       v_run_rec.semester IS DISTINCT FROM p_semester THEN
        RAISE EXCEPTION 'Allocation run % does not match cohort (% / % / %)',
            p_run_id, p_campus_id, p_academic_year, p_semester;
    END IF;

    IF v_run_rec.status <> 'running' THEN
        RAISE EXCEPTION 'Allocation run % is not currently running (status: %)', p_run_id, v_run_rec.status;
    END IF;

    v_active_token := (v_run_rec.metadata->>'fencing_token')::uuid;
    IF p_fencing_token IS NULL OR v_active_token IS DISTINCT FROM p_fencing_token
       OR v_run_rec.started_at IS NULL OR v_run_rec.started_at <= now() - (COALESCE((v_run_rec.metadata->>'lease_seconds')::int,300) * interval '1 second') THEN
      RAISE EXCEPTION 'Missing, stale or expired allocation worker claim';
    END IF;

    -- 2. Verify cohort timetable is unpublished for THIS host campus (R15)
    SELECT count(*) INTO v_published_count
    FROM public.current_timetable_entries
    WHERE academic_year = p_academic_year
      AND semester = p_semester
      AND campus_id = p_campus_id
      AND status = 'published';

    IF v_published_count > 0 THEN
        RAISE EXCEPTION 'Timetable has already been published for this cohort. Allocation commit is locked.';
    END IF;

    -- Refuse older workers that omit fixed papers from their final payload.
    -- A requested paper must be committed or explicitly reported unresolved, never silently skipped.
    IF EXISTS (
      WITH wanted AS (
        SELECT p.student_id,'slot_'||coalesce(elements.preference_slot->>'slot',elements.ordinality::text) slot_key
        FROM public.registration_preferences p JOIN public.students s ON s.id=p.student_id
        CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(p.preferences)='array' THEN p.preferences ELSE '[]'::jsonb END)
          WITH ORDINALITY elements(preference_slot,ordinality)
        WHERE p.campus_id=p_campus_id AND p.academic_year=p_academic_year AND p.semester=p_semester AND s.current_semester=p_semester
        UNION ALL
        SELECT p.student_id,preference_entry.key FROM public.registration_preferences p JOIN public.students s ON s.id=p.student_id
        CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(p.preferences)='object' THEN p.preferences ELSE '{}'::jsonb END) preference_entry
        WHERE p.campus_id=p_campus_id AND p.academic_year=p_academic_year AND p.semester=p_semester AND s.current_semester=p_semester
          AND preference_entry.key ~ '^slot_[1-8]$'
      ) SELECT 1 FROM wanted w WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_allocations||p_unallocated) a
        WHERE (a->>'student_id')::uuid=w.student_id AND a->>'slot_key'=w.slot_key)
    ) THEN RAISE EXCEPTION 'Allocation payload omits a submitted paper; commit fixed papers with electives'; END IF;

    -- 3. Validate slot keys and student campus membership
    FOR item IN SELECT value FROM jsonb_array_elements(p_allocations)
    LOOP
        v_slot_key := item.value->>'slot_key';
        IF v_slot_key IS NULL OR v_slot_key NOT IN ('slot_1', 'slot_2', 'slot_3', 'slot_4', 'slot_5', 'slot_6', 'slot_7', 'slot_8') THEN
            RAISE EXCEPTION 'Invalid slot_key: % in allocations', v_slot_key;
        END IF;

        v_course_id := (item.value->>'course_id')::UUID;
        IF v_course_id IS NULL OR NOT EXISTS (SELECT 1 FROM courses WHERE id = v_course_id) THEN
            RAISE EXCEPTION 'Allocation must reference an existing course';
        END IF;

        v_student_id := (item.value->>'student_id')::UUID;
        IF NOT EXISTS (
            SELECT 1 FROM public.current_student_registrations
            WHERE student_id = v_student_id AND campus_id = p_campus_id AND academic_year = p_academic_year AND semester = p_semester
        ) THEN
            RAISE EXCEPTION 'Student % does not belong to campus %', v_student_id, p_campus_id;
        END IF;
    END LOOP;

    -- 4. Deterministically lock all courses involved in this allocation
    PERFORM id FROM courses
    WHERE id IN (
        SELECT DISTINCT (value->>'course_id')::UUID
        FROM jsonb_array_elements(p_allocations)
        WHERE (value->>'course_id') IS NOT NULL
    )
    ORDER BY id
    FOR UPDATE;

    -- 5. Enforce global capacity across ALL campuses
    FOR v_course_rec IN (
        SELECT
            c.id,
            c.course_code,
            c.title,
            COALESCE(c.seat_limit, 60) AS seat_limit,
            count(a.value) AS newly_allocated_count
        FROM jsonb_array_elements(p_allocations) a
        JOIN courses c ON c.id = (a.value->>'course_id')::UUID
        GROUP BY c.id, c.course_code, c.title, c.seat_limit
    )
    LOOP
        -- Count the resulting distinct enrollments, including fixed slots of students
        -- receiving other allocations; excluding all affected students undercounts seats.
        SELECT count(DISTINCT r.student_id) INTO v_existing_count FROM public.current_student_registrations r
        CROSS JOIN LATERAL (VALUES ('slot_1',r.slot_1_course_id),('slot_2',r.slot_2_course_id),('slot_3',r.slot_3_course_id),
          ('slot_4',r.slot_4_course_id),('slot_5',r.slot_5_course_id),('slot_6',r.slot_6_course_id),('slot_7',r.slot_7_course_id),('slot_8',r.slot_8_course_id)) old(slot_key,course_id)
        LEFT JOIN LATERAL (SELECT (a->>'course_id')::uuid course_id FROM jsonb_array_elements(p_allocations) a
          WHERE (a->>'student_id')::uuid=r.student_id AND a->>'slot_key'=old.slot_key) incoming ON true
        WHERE r.academic_year=p_academic_year AND r.semester=p_semester AND COALESCE(incoming.course_id,old.course_id)=v_course_rec.id;
        IF v_existing_count > v_course_rec.seat_limit THEN
          RAISE EXCEPTION 'Course % (%) exceeds global capacity: % resulting students > % limit',
            v_course_rec.course_code,v_course_rec.title,v_existing_count,v_course_rec.seat_limit;
        END IF;
    END LOOP;

    -- 6. Apply individual allocations atomically to student_registrations
    FOR item IN SELECT value FROM jsonb_array_elements(p_allocations)
    LOOP
        v_student_id := (item.value->>'student_id')::UUID;
        v_slot_key   := item.value->>'slot_key';
        v_course_id  := (item.value->>'course_id')::UUID;

        SELECT id, allocation_metadata INTO v_reg_id, v_meta
        FROM public.current_student_registrations
        WHERE student_id = v_student_id
          AND campus_id = p_campus_id
          AND academic_year = p_academic_year
          AND semester = p_semester;

        IF v_reg_id IS NOT NULL THEN
            v_meta := COALESCE(v_meta, '{}'::jsonb) || jsonb_build_object('registration_state','allocation_completed');
            v_meta := jsonb_set(
                v_meta,
                ARRAY[v_slot_key],
                COALESCE(item.value->'metadata','{}'::jsonb) || jsonb_build_object(
                    'course_id', v_course_id,
                    'allocated_by', COALESCE(item.value->'metadata'->>'allocated_by', item.value->>'allocated_by', 'elective_run'),
                    'run_id', p_run_id,
                    'allocated_at', now()
                ),
                true
            );

            v_sql := format(
                'UPDATE student_registrations SET %I = $1, allocation_metadata = $2 WHERE id = $3',
                v_slot_key || '_course_id'
            );
            EXECUTE v_sql USING v_course_id, v_meta, v_reg_id;
        END IF;
    END LOOP;

    -- Update the credit total from the resulting snapshot-backed enrollment.
    UPDATE student_registrations r SET total_credits=(
      SELECT COALESCE(sum(COALESCE((snapshot.value->>'credits')::numeric,c.credits)),0)
      FROM unnest(ARRAY[r.slot_1_course_id,r.slot_2_course_id,r.slot_3_course_id,r.slot_4_course_id,r.slot_5_course_id,r.slot_6_course_id,r.slot_7_course_id,r.slot_8_course_id]) selected(course_id)
      JOIN courses c ON c.id=selected.course_id LEFT JOIN LATERAL (
        SELECT value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.selections)='array' THEN r.selections ELSE '[]'::jsonb END)
        WHERE value->>'course_id'=c.id::text LIMIT 1) snapshot ON true)
      WHERE r.term_version=public.campus_term_version(r.campus_id) AND r.campus_id=p_campus_id AND r.academic_year=p_academic_year AND r.semester=p_semester
        AND r.student_id IN (SELECT (a->>'student_id')::uuid FROM jsonb_array_elements(p_allocations) a);
    -- 7. Mark allocation run completed in system_logs
    UPDATE system_logs
    SET status = 'completed',
        completed_at = now(),
        metadata = jsonb_build_object(
            'allocated_count', jsonb_array_length(p_allocations),
            'unallocated_count', jsonb_array_length(p_unallocated),
            'unallocated_students', p_unallocated,
            'summary', p_summary,
            'fencing_token', v_run_rec.metadata->>'fencing_token'
        ) || p_summary,
        updated_at = now()
    WHERE id = p_run_id;

    RETURN jsonb_build_object(
        'success', true,
        'run_id', p_run_id,
        'allocated_count', jsonb_array_length(p_allocations),
        'unallocated_count', jsonb_array_length(p_unallocated),
        'completed_at', now()
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.atomic_replace_timetable_draft(p_campus_id uuid, p_academic_year integer, p_semester integer, p_entries jsonb, p_job_id uuid, p_fencing_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_published_count INT;
    v_inserted_count INT := 0;
    v_entry JSONB;
BEGIN
  PERFORM public.review_global_lock('atomic_replace_timetable_draft');
    IF p_campus_id IS NULL THEN RAISE EXCEPTION 'An explicit campus is required'; END IF;
    -- Acquire transaction-level advisory lock on this cohort
    PERFORM pg_advisory_xact_lock(hashtext('timetable:' || COALESCE(p_campus_id::text, 'all') || ':' || p_academic_year::text || ':' || p_semester::text));

    -- Check if cohort is already published
    SELECT COUNT(*)
    INTO v_published_count
    FROM public.current_timetable_entries
    WHERE academic_year = p_academic_year
      AND semester = p_semester
      AND status = 'published'
      AND (
          campus_id = p_campus_id
          OR (campus_id IS NULL AND department_id IN (
              SELECT d.id FROM public.departments d WHERE d.campus_id = p_campus_id
          ))
      );

    IF v_published_count > 0 THEN
        RAISE EXCEPTION 'Cannot replace draft: cohort % Sem % for campus % is already published (R22)',
            p_academic_year, p_semester, COALESCE(p_campus_id::text, 'all');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.current_system_logs WHERE id = p_job_id AND log_type = 'timetable_job'
        AND status = 'running' AND campus_id = p_campus_id
        AND academic_year = p_academic_year AND semester = p_semester
        AND metadata->>'fencing_token' = p_fencing_token::text
        AND updated_at > now() - (COALESCE((metadata->>'lease_seconds')::int,600) * interval '1 second')
        FOR UPDATE
    ) THEN RAISE EXCEPTION 'Missing, stale or expired worker claim'; END IF;
    IF p_entries IS NULL OR jsonb_typeof(p_entries) <> 'array' OR jsonb_array_length(p_entries) = 0 THEN
        RAISE EXCEPTION 'A complete nonempty draft is required';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_entries) e
        WHERE (e->>'campus_id')::uuid IS DISTINCT FROM p_campus_id
        OR e->>'academic_year' IS DISTINCT FROM p_academic_year::text
        OR (e->>'semester')::int IS DISTINCT FROM p_semester) THEN
        RAISE EXCEPTION 'Draft entries do not match the claimed cohort';
    END IF;

    -- Atomically delete all existing draft entries for this cohort
    DELETE FROM public.current_timetable_entries
    WHERE academic_year = p_academic_year
      AND semester = p_semester
      AND status = 'draft'
      AND (
          campus_id = p_campus_id
          OR (campus_id IS NULL AND department_id IN (
              SELECT d.id FROM public.departments d WHERE d.campus_id = p_campus_id
          ))
      );

    -- Insert all new staged draft entries from JSONB array
    IF p_entries IS NOT NULL AND jsonb_array_length(p_entries) > 0 THEN
        INSERT INTO timetable_entries (
            academic_year,
            semester,
            course_id,
            department_id,
            campus_id,
            time_slot_id,
            session_type,
            is_lab_block,
            teacher_id,
            status
        )
        SELECT
            (e->>'academic_year')::integer,
            (e->>'semester')::int,
            (e->>'course_id')::uuid,
            (e->>'department_id')::uuid,
            (CASE WHEN e->>'campus_id' IS NOT NULL THEN (e->>'campus_id')::uuid ELSE NULL END),
            (e->>'time_slot_id')::uuid,
            (e->>'session_type')::text,
            COALESCE((e->>'is_lab_block')::boolean, false),
            (CASE WHEN e->>'teacher_id' IS NOT NULL THEN (e->>'teacher_id')::uuid ELSE NULL END),
            'draft'
        FROM jsonb_array_elements(p_entries) AS e;

        GET DIAGNOSTICS v_inserted_count = ROW_COUNT;
    END IF;

    UPDATE system_logs SET status = 'completed', progress = 100, completed_at = now(), updated_at = now(),
        metadata = metadata || jsonb_build_object('draft_hash', (
            SELECT md5(string_agg(e::text, ',' ORDER BY e.id)) FROM public.current_timetable_entries e
            WHERE e.campus_id = p_campus_id AND e.academic_year = p_academic_year
            AND e.semester = p_semester AND e.status = 'draft'
        )) WHERE id = p_job_id;
    RETURN jsonb_build_object(
        'success', true,
        'inserted_count', v_inserted_count,
        'academic_year', p_academic_year,
        'semester', p_semester,
        'campus_id', p_campus_id
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.attendance_student_course_counts(p_student_ids uuid[], p_campus_id uuid, p_academic_year integer, p_semester integer)
 RETURNS TABLE(student_id uuid, course_id uuid, conducted bigint, present bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT a.student_id, a.course_id,
    count(DISTINCT (a.timetable_slot_id,a.attendance_date)) FILTER (WHERE a.status IN ('present','absent')),
    count(DISTINCT (a.timetable_slot_id,a.attendance_date)) FILTER (WHERE a.status = 'present')
  FROM period_attendance a JOIN timetable_entries e ON e.id = a.timetable_slot_id
  WHERE a.student_id = ANY(p_student_ids) AND e.campus_id = p_campus_id
    AND e.academic_year = p_academic_year AND e.semester = p_semester AND e.status = 'published'
  GROUP BY a.student_id,a.course_id;
$function$;

CREATE OR REPLACE FUNCTION public.claim_allocation_run(p_campus_id uuid, p_academic_year integer, p_semester smallint, p_user_id uuid, p_lease_seconds integer DEFAULT 300, p_fencing_token uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
    v_deadline TIMESTAMPTZ;
    v_published_count INT;
    v_completed_run_id UUID;
    v_active_run RECORD;
    v_run_id UUID;
    v_fencing_token UUID;
    v_meta JSONB;
BEGIN
  PERFORM public.review_global_lock('claim_allocation_run');
    IF p_campus_id IS NULL OR p_academic_year IS NULL OR p_academic_year NOT BETWEEN 2024 AND 2100 OR p_semester IS NULL OR p_semester NOT BETWEEN 1 AND 10
       OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 60 AND 1800 THEN RAISE EXCEPTION 'Invalid allocation cohort or lease'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('timetable:' || p_campus_id::text || ':' || p_academic_year::text || ':' || p_semester::text));
    -- R16: Acquire transactional advisory lock for this campus cohort
    PERFORM pg_advisory_xact_lock(
        hashtext('allocation_claim_' || p_campus_id::text || '_' || p_academic_year::text || '_' || p_semester::text)
    );

    -- A. Verify registration window is closed for this campus
    SELECT deadline INTO v_deadline
    FROM campus_settings
    WHERE campus_id = p_campus_id;

    IF v_deadline IS NULL OR now() < v_deadline THEN
        RAISE EXCEPTION 'Registration window is still open for this campus. Allocation can only be run after registration closes.';
    END IF;

    -- B. Verify cohort timetable is unpublished for THIS host campus (R15)
    SELECT count(*) INTO v_published_count
    FROM public.current_timetable_entries
    WHERE academic_year = p_academic_year
      AND semester = p_semester
      AND campus_id = p_campus_id
      AND status = 'published';

    IF v_published_count > 0 THEN
        RAISE EXCEPTION 'Timetable has already been published for this cohort. Allocation is locked.';
    END IF;

    -- C. Verify allocation has not already been completed for this cohort
    SELECT id INTO v_completed_run_id
    FROM public.current_system_logs
    WHERE log_type = 'allocation_run'
      AND campus_id = p_campus_id
      AND academic_year = p_academic_year
      AND semester = p_semester
      AND status = 'completed'
    LIMIT 1;

    IF v_completed_run_id IS NOT NULL THEN
        RAISE EXCEPTION 'Allocation has already been completed for Semester % (%). In production, allocation can only be executed once per semester per academic year.',
            p_semester, p_academic_year;
    END IF;

    -- D. Cleanup expired running claims beyond lease window (R16 recovery)
    UPDATE system_logs
    SET status = 'failed',
        error_message = 'Allocation run abandoned or lease expired',
        updated_at = now()
    WHERE log_type = 'allocation_run'
      AND campus_id = p_campus_id
      AND academic_year = p_academic_year
      AND semester = p_semester
      AND status = 'running'
      AND started_at <= now() - (COALESCE((metadata->>'lease_seconds')::int, 300) || ' seconds')::interval;

    -- E. Check active running claim within lease window (R16)
    SELECT id, metadata INTO v_active_run
    FROM public.current_system_logs
    WHERE log_type = 'allocation_run'
      AND campus_id = p_campus_id
      AND academic_year = p_academic_year
      AND semester = p_semester
      AND status = 'running'
    LIMIT 1;

    IF v_active_run.id IS NOT NULL THEN
        -- If caller supplies identical fencing token, return existing claim idempotently
        IF p_fencing_token IS NOT NULL AND (v_active_run.metadata->>'fencing_token')::UUID = p_fencing_token THEN
            RETURN v_active_run.id;
        END IF;
        RAISE EXCEPTION 'An allocation run is already in progress for this academic year and semester.';
    END IF;

    -- F. Generate fencing token and insert new running claim atomically
    v_run_id := gen_random_uuid();
    v_fencing_token := COALESCE(p_fencing_token, gen_random_uuid());
    v_meta := jsonb_build_object(
        'fencing_token', v_fencing_token,
        'lease_seconds', COALESCE(p_lease_seconds, 300)
    );

    INSERT INTO system_logs (
        id,
        log_type,
        campus_id,
        academic_year,
        semester,
        status,
        user_id,
        metadata,
        started_at,
        created_at,
        updated_at
    )
    VALUES (
        v_run_id,
        'allocation_run',
        p_campus_id,
        p_academic_year,
        p_semester,
        'running',
        p_user_id,
        v_meta,
        now(),
        now(),
        now()
    );

    RETURN v_run_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.claim_timetable_generation_job(p_campus_id uuid, p_academic_year integer, p_semester smallint, p_user_id uuid, p_lease_seconds integer DEFAULT 600, p_fencing_token uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
    v_deadline TIMESTAMPTZ;
    v_published_count INT;
    v_active_job RECORD;
    v_job_id UUID;
    v_fencing_token UUID;
    v_meta JSONB;
BEGIN
  PERFORM public.review_global_lock('claim_timetable_generation_job');
    IF p_campus_id IS NULL THEN RAISE EXCEPTION 'An explicit campus is required'; END IF;
    IF p_semester NOT BETWEEN 1 AND 10 OR p_academic_year IS NULL OR p_academic_year NOT BETWEEN 2024 AND 2100
      OR p_lease_seconds NOT BETWEEN 60 AND 1800 THEN RAISE EXCEPTION 'Invalid cohort or worker lease'; END IF;
    -- R16: Acquire transactional advisory lock for timetable generation on this campus cohort
    PERFORM pg_advisory_xact_lock(
        hashtext('timetable:' || COALESCE(p_campus_id::text, 'all') || ':' || p_academic_year || ':' || p_semester::text)
    );

    -- A. Verify registration window is closed
    IF p_campus_id IS NOT NULL THEN
        SELECT deadline INTO v_deadline
        FROM campus_settings
        WHERE campus_id = p_campus_id;

        IF v_deadline IS NULL OR now() < v_deadline THEN
            RAISE EXCEPTION 'Registration window is still open. Timetable generation requires closed registration.';
        END IF;
    END IF;

    -- B. Verify published schedule does not already exist for THIS campus (R15)
    SELECT count(*) INTO v_published_count
    FROM public.current_timetable_entries
    WHERE academic_year = p_academic_year
      AND semester = p_semester
      AND campus_id IS NOT DISTINCT FROM p_campus_id
      AND status = 'published';

    IF v_published_count > 0 THEN
        RAISE EXCEPTION 'A published timetable already exists for % Semester %. Published timetables are strictly immutable.',
            p_academic_year, p_semester;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.current_system_logs WHERE log_type = 'allocation_run' AND status = 'completed'
      AND campus_id = p_campus_id AND academic_year = p_academic_year AND semester = p_semester) THEN
      RAISE EXCEPTION 'A completed allocation is required before scheduling';
    END IF;

    -- C. Cleanup expired running jobs beyond lease window (R16 recovery)
    UPDATE system_logs
    SET status = 'failed',
        error_message = 'Previous worker lease expired due to inactivity or restart (F42/R16 recovery).',
        completed_at = now(),
        updated_at = now()
    WHERE log_type = 'timetable_job'
      AND campus_id IS NOT DISTINCT FROM p_campus_id
      AND academic_year = p_academic_year
      AND semester = p_semester
      AND status IN ('queued', 'running')
      AND updated_at <= now() - (COALESCE((metadata->>'lease_seconds')::int, 600) * interval '1 second');

    -- D. Check active running/queued job within lease window
    SELECT id, metadata, status INTO v_active_job
    FROM public.current_system_logs
    WHERE log_type = 'timetable_job'
      AND campus_id IS NOT DISTINCT FROM p_campus_id
      AND academic_year = p_academic_year
      AND semester = p_semester
      AND status IN ('queued', 'running')
    LIMIT 1;

    IF v_active_job.id IS NOT NULL THEN
        -- If caller supplies identical fencing token, return existing claim idempotently
        IF p_fencing_token IS NOT NULL AND (v_active_job.metadata->>'fencing_token')::UUID = p_fencing_token THEN
            RETURN jsonb_build_object(
                'success', true,
                'job_id', v_active_job.id,
                'fencing_token', p_fencing_token,
                'idempotent_replay', true
            );
        END IF;
        RAISE EXCEPTION 'A timetable generation job is currently running for this semester.';
    END IF;

    -- E. Generate fencing token and insert new running job claim atomically
    v_job_id := gen_random_uuid();
    v_fencing_token := COALESCE(p_fencing_token, gen_random_uuid());
    v_meta := jsonb_build_object(
        'fencing_token', v_fencing_token,
        'lease_seconds', COALESCE(p_lease_seconds, 600)
    );

    INSERT INTO system_logs (
        id,
        log_type,
        campus_id,
        academic_year,
        semester,
        status,
        user_id,
        metadata,
        started_at,
        created_at,
        updated_at
    )
    VALUES (
        v_job_id,
        'timetable_job',
        p_campus_id,
        p_academic_year,
        p_semester,
        'queued',
        p_user_id,
        v_meta,
        now(),
        now(),
        now()
    );

    RETURN jsonb_build_object(
        'success', true,
        'job_id', v_job_id,
        'fencing_token', v_fencing_token
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.commit_manual_timetable(p_campus_id uuid, p_academic_year integer, p_semester integer, p_actor_id uuid, p_expected_term integer, p_revision text, p_draft jsonb, p_publish boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE context jsonb; job_id uuid; mode text; entry jsonb; course public.courses; slot uuid; teacher uuid;
  saved integer; published_time timestamptz:=clock_timestamp(); previous_override text; result jsonb;
BEGIN
  PERFORM public.review_global_lock('commit_manual_timetable');
  context:=public.timetable_manual_context(p_campus_id,p_academic_year,p_semester,p_actor_id,p_expected_term);
  IF (context->>'published')::boolean THEN RAISE EXCEPTION 'Published timetables cannot be edited' USING ERRCODE='P4090'; END IF;
  IF p_revision IS DISTINCT FROM context->>'revision' THEN
    RAISE EXCEPTION 'Timetable or inputs changed; reload the manual editor' USING ERRCODE='P4090'; END IF;
  job_id:=(context->'job'->>'id')::uuid; mode:=p_draft->>'mode';
  IF mode IS NULL OR mode NOT IN ('follow_rules','allow_overrides') OR jsonb_typeof(p_draft->'entries') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid manual timetable'; END IF;
  IF mode='allow_overrides' AND coalesce(btrim(p_draft->>'reason'),'')='' THEN RAISE EXCEPTION 'An override reason is required'; END IF;
  IF jsonb_typeof(p_draft->'report'->'blockingViolations') IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_draft->'report'->'violations') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'A server validation report is required'; END IF;
  IF mode='follow_rules' AND jsonb_array_length(p_draft->'report'->'blockingViolations')>0 THEN RAISE EXCEPTION 'Resolve scheduling violations before saving'; END IF;
  IF p_publish THEN
    IF jsonb_array_length(p_draft->'entries')=0 THEN RAISE EXCEPTION 'An empty timetable cannot be published'; END IF;
    IF mode='follow_rules' AND jsonb_array_length(p_draft->'report'->'violations')>0 THEN RAISE EXCEPTION 'Complete the timetable before publication'; END IF;
    IF (p_draft->'entries') IS DISTINCT FROM (context->'job'->'metadata'->'manualDraft'->'entries')
      OR (p_draft->'rules') IS DISTINCT FROM (context->'job'->'metadata'->'manualDraft'->'rules')
      OR mode IS DISTINCT FROM (context->'job'->'metadata'->'manualDraft'->>'mode')
      OR p_draft->>'reason' IS DISTINCT FROM (context->'job'->'metadata'->'manualDraft'->>'reason') THEN
      RAISE EXCEPTION 'Save this manual draft before publishing' USING ERRCODE='P4090'; END IF;
  END IF;
  -- Validate identities even for saved previews; scheduling overrides never authorize arbitrary courses.
  FOR entry IN SELECT value FROM jsonb_array_elements(p_draft->'entries') LOOP
    SELECT * INTO course FROM public.courses WHERE id=(entry->>'courseId')::uuid AND semester=p_semester;
    IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.current_student_registrations r WHERE r.campus_id=p_campus_id
      AND r.academic_year=p_academic_year AND r.semester=p_semester AND course.id=ANY(ARRAY[r.slot_1_course_id,r.slot_2_course_id,
      r.slot_3_course_id,r.slot_4_course_id,r.slot_5_course_id,r.slot_6_course_id,r.slot_7_course_id,r.slot_8_course_id])) THEN
      RAISE EXCEPTION 'Course is outside this registered campus cohort' USING ERRCODE='P4030'; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.time_slots t WHERE t.day_of_week=(entry->>'day')::int AND t.period_number=(entry->>'period')::int
      AND t.day_of_week BETWEEN 1 AND 5 AND t.period_number BETWEEN 1 AND 6) THEN RAISE EXCEPTION 'Invalid timetable slot'; END IF;
  END LOOP;
  IF p_publish THEN
    previous_override:=current_setting('app.manual_timetable_override',true);
    PERFORM set_config('app.manual_timetable_override',CASE WHEN mode='allow_overrides' THEN 'on' ELSE 'off' END,true);
    DELETE FROM public.current_timetable_entries WHERE campus_id=p_campus_id AND academic_year=p_academic_year AND semester=p_semester AND status='draft';
    FOR entry IN SELECT value FROM jsonb_array_elements(p_draft->'entries') LOOP
      SELECT * INTO course FROM public.courses WHERE id=(entry->>'courseId')::uuid;
      SELECT id INTO slot FROM public.time_slots WHERE day_of_week=(entry->>'day')::int AND period_number=(entry->>'period')::int;
      -- Identical deterministic selection to the generation loader. Never accept a teacher from the client.
      SELECT a.teacher_id INTO teacher FROM public.current_teacher_course_assignments a WHERE a.campus_id=p_campus_id
        AND a.academic_year=p_academic_year AND a.semester=p_semester AND a.course_id=course.id AND a.teacher_id IS NOT NULL ORDER BY a.id DESC LIMIT 1;
      INSERT INTO public.timetable_entries(campus_id,academic_year,semester,course_id,department_id,time_slot_id,session_type,is_lab_block,teacher_id,status,generated_by)
        VALUES(p_campus_id,p_academic_year,p_semester,course.id,course.department_id,slot,entry->>'sessionType',(entry->>'isLabBlock')::boolean,teacher,'draft',p_actor_id);
    END LOOP;
    UPDATE public.timetable_entries SET status='published',published_at=published_time WHERE campus_id=p_campus_id
      AND academic_year=p_academic_year AND semester=p_semester AND term_version=p_expected_term AND status='draft';
    GET DIAGNOSTICS saved=ROW_COUNT;
    PERFORM set_config('app.manual_timetable_override',coalesce(previous_override,''),true);
    IF saved<>jsonb_array_length(p_draft->'entries') THEN RAISE EXCEPTION 'Incomplete publication; transaction rolled back'; END IF;
    p_draft:=p_draft||jsonb_build_object('publishedAt',published_time,'publishedBy',p_actor_id,'publishedCount',saved);
  END IF;
  UPDATE public.system_logs SET metadata=metadata||jsonb_build_object('manualDraft',p_draft),updated_at=clock_timestamp() WHERE id=job_id;
  INSERT INTO public.system_logs(log_type,status,campus_id,academic_year,semester,term_version,user_id,user_role,event_type,action,resource_type,resource_id,metadata)
    VALUES('audit_event','success',p_campus_id,p_academic_year,p_semester,p_expected_term,p_actor_id,'campus_director',
    CASE WHEN p_publish THEN 'manual_timetable_published' ELSE 'manual_timetable_saved' END,
    CASE WHEN p_publish THEN 'Published manual timetable' ELSE 'Saved manual timetable' END,'timetable',job_id,
    jsonb_build_object('mode',mode,'reason',p_draft->>'reason','previousRevision',p_revision,'draft',p_draft));
  result:=public.timetable_manual_context(p_campus_id,p_academic_year,p_semester,p_actor_id,p_expected_term);
  RETURN jsonb_build_object('success',true,'revision',result->>'revision','publishedCount',saved,'publishedAt',CASE WHEN p_publish THEN published_time END);
END $function$;

CREATE OR REPLACE FUNCTION public.course_enrollment_counts(p_course_ids uuid[], p_academic_year integer, p_semester integer)
 RETURNS TABLE(course_id uuid, enrolled bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT c.id, count(r.id)
  FROM public.courses c LEFT JOIN public.current_student_registrations r
    ON r.academic_year = p_academic_year AND r.semester = p_semester
    AND c.id = ANY(ARRAY[r.slot_1_course_id,r.slot_2_course_id,r.slot_3_course_id,r.slot_4_course_id,
      r.slot_5_course_id,r.slot_6_course_id,r.slot_7_course_id,r.slot_8_course_id])
  WHERE c.id = ANY(p_course_ids) GROUP BY c.id;
$function$;

CREATE OR REPLACE FUNCTION public.enqueue_review_job(p_kind text, p_campus uuid, p_actor uuid, p_term integer, p_year integer, p_semester integer, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE job uuid; claim jsonb; token uuid:=gen_random_uuid();
BEGIN
 PERFORM public.review_global_lock('enqueue_review_job');
 IF NOT EXISTS(SELECT 1 FROM public.faculty WHERE id=p_actor AND role='campus_director' AND campus_id=p_campus) THEN
 RAISE EXCEPTION 'Campus director required' USING ERRCODE='P4030'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.campus_settings WHERE campus_id=p_campus AND term_version=p_term AND academic_year=p_year) THEN
 RAISE EXCEPTION 'Campus term changed; reload' USING ERRCODE='P4090'; END IF;
 IF p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>2097152 THEN RAISE EXCEPTION 'Invalid job payload'; END IF;
 SELECT id INTO job FROM public.review_jobs WHERE kind=p_kind AND campus_id=p_campus AND academic_year=p_year AND semester=p_semester
 AND term_version=p_term AND status IN('queued','running');
 IF FOUND THEN RETURN jsonb_build_object('runId',job,'jobId',job,'status','queued'); END IF;
 IF p_kind='allocation' THEN
  job:=public.claim_allocation_run(p_campus,p_year,p_semester::smallint,p_actor,600,token);
 ELSIF p_kind='timetable' THEN
  claim:=public.claim_timetable_generation_job(p_campus,p_year,p_semester::smallint,p_actor,600,token); job:=(claim->>'job_id')::uuid;
 ELSE RAISE EXCEPTION 'Unsupported job kind'; END IF;
 INSERT INTO public.review_jobs(id,kind,campus_id,actor_id,academic_year,semester,term_version,payload,fence)
 VALUES(job,p_kind,p_campus,p_actor,p_year,p_semester,p_term,p_payload,token);
 UPDATE public.system_logs SET status='queued',updated_at=clock_timestamp() WHERE id=job;
 RETURN jsonb_build_object('runId',job,'jobId',job,'status','queued','success',true);
END $function$;

CREATE OR REPLACE FUNCTION public.execute_manual_course_allocation(p_student_id uuid, p_campus_id uuid, p_semester smallint, p_academic_year integer, p_slot_key text, p_course_id uuid, p_actor_id uuid, p_actor_role text, p_allocated_by text DEFAULT 'hod_override'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_student RECORD;
    v_target_course RECORD;
    v_reg public.student_registrations%ROWTYPE;
    v_prev_course_id UUID;
    v_meta JSONB;
    v_enrolled_count INT;
    v_core_credits NUMERIC := 0;
    v_add_credits NUMERIC := 0;
    v_total_credits NUMERIC := 0;
    v_slot_num INT;
    v_c_id UUID;
    v_c_credits NUMERIC;
    v_alloc_meta JSONB;
    v_reg_exists BOOLEAN;
BEGIN
  PERFORM public.review_global_lock('execute_manual_course_allocation');
    -- 1. Validate slot_key
    IF p_slot_key NOT IN ('slot_1', 'slot_2', 'slot_3', 'slot_4', 'slot_5', 'slot_6', 'slot_7', 'slot_8') THEN
        RAISE EXCEPTION 'Invalid slot_key: %', p_slot_key;
    END IF;

    -- 2. Validate student exists and active semester matches (R12)
    SELECT id, campus_id, department_id, current_semester INTO v_student
    FROM students
    WHERE id = p_student_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Student not found';
    END IF;

    IF v_student.current_semester <> p_semester THEN
        RAISE EXCEPTION 'Target semester % does not match student active semester %', p_semester, v_student.current_semester;
    END IF;

    -- 3. Fetch target course and verify semester match
    SELECT id, course_code, title, credits, department_id, semester, seat_limit, category, prerequisites INTO v_target_course
    FROM courses
    WHERE id = p_course_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Target course not found';
    END IF;

    IF v_target_course.semester <> p_semester THEN
        RAISE EXCEPTION 'Course % is for semester %, but student is active in semester %',
            v_target_course.course_code, v_target_course.semester, p_semester;
    END IF;

    -- 4. Lock existing registration row if present
    SELECT * INTO v_reg
    FROM public.current_student_registrations
    WHERE student_id = p_student_id
      AND semester = p_semester
      AND academic_year = p_academic_year
    FOR UPDATE;

    v_reg_exists := FOUND;

    IF v_reg_exists THEN
        v_meta := COALESCE(v_reg.allocation_metadata, '{}'::jsonb);
        IF (v_meta->p_slot_key->>'allocated_by') = 'fixed' THEN
            RAISE EXCEPTION 'Cannot manually override a fixed core course slot';
        END IF;

        EXECUTE format('SELECT ($1).%I', p_slot_key || '_course_id') USING v_reg INTO v_prev_course_id;

        -- Duplicate check across other slots
        IF (p_slot_key <> 'slot_1' AND v_reg.slot_1_course_id = p_course_id) OR
           (p_slot_key <> 'slot_2' AND v_reg.slot_2_course_id = p_course_id) OR
           (p_slot_key <> 'slot_3' AND v_reg.slot_3_course_id = p_course_id) OR
           (p_slot_key <> 'slot_4' AND v_reg.slot_4_course_id = p_course_id) OR
           (p_slot_key <> 'slot_5' AND v_reg.slot_5_course_id = p_course_id) OR
           (p_slot_key <> 'slot_6' AND v_reg.slot_6_course_id = p_course_id) OR
           (p_slot_key <> 'slot_7' AND v_reg.slot_7_course_id = p_course_id) OR
           (p_slot_key <> 'slot_8' AND v_reg.slot_8_course_id = p_course_id) THEN
            RAISE EXCEPTION 'Course % is already assigned to student in another slot', v_target_course.course_code;
        END IF;
    ELSE
        v_meta := '{}'::jsonb;
        v_prev_course_id := NULL;
    END IF;

    -- 5. Deterministically lock courses (R10)
    PERFORM id FROM courses
    WHERE id IN (v_prev_course_id, p_course_id)
    ORDER BY id
    FOR UPDATE;

    -- 6. Enforce global capacity across all campuses (R10)
    SELECT count(*) INTO v_enrolled_count
    FROM public.current_student_registrations
    WHERE academic_year = p_academic_year
      AND semester = p_semester
      AND student_id <> p_student_id
      AND (
          slot_1_course_id = p_course_id OR
          slot_2_course_id = p_course_id OR
          slot_3_course_id = p_course_id OR
          slot_4_course_id = p_course_id OR
          slot_5_course_id = p_course_id OR
          slot_6_course_id = p_course_id OR
          slot_7_course_id = p_course_id OR
          slot_8_course_id = p_course_id
      );

    IF v_enrolled_count >= COALESCE(v_target_course.seat_limit, 60) THEN
        RAISE EXCEPTION 'Course % has reached maximum capacity (%/% seats)',
            v_target_course.course_code, COALESCE(v_target_course.seat_limit, 60), COALESCE(v_target_course.seat_limit, 60);
    END IF;

    -- 7. Calculate credits across all slots 1..8 with the new course
    FOR v_slot_num IN 1..8
    LOOP
        IF ('slot_' || v_slot_num) = p_slot_key THEN
            v_c_id := p_course_id;
        ELSIF v_reg_exists THEN
            EXECUTE format('SELECT ($1).%I', 'slot_' || v_slot_num || '_course_id') USING v_reg INTO v_c_id;
        ELSE
            v_c_id := NULL;
        END IF;

        IF v_c_id IS NOT NULL THEN
            SELECT COALESCE(credits, 0) INTO v_c_credits FROM courses WHERE id = v_c_id;
            IF v_slot_num <= 6 THEN
                v_core_credits := v_core_credits + v_c_credits;
            ELSE
                v_add_credits := v_add_credits + v_c_credits;
            END IF;
        END IF;
    END LOOP;
    v_total_credits := v_core_credits + v_add_credits;

    -- 8. Prepare updated metadata (credit_breakdown in metadata, NOT table columns - R09)
    v_alloc_meta := jsonb_build_object(
        'allocated_by', p_allocated_by,
        'allocated_by_user_id', p_actor_id,
        'allocated_by_role', p_actor_role,
        'updated_at', now(),
        'course_id', p_course_id,
        'previous_course_id', v_prev_course_id
    );

    v_meta := jsonb_set(v_meta, ARRAY[p_slot_key], v_alloc_meta, true);
    v_meta := jsonb_set(v_meta, ARRAY['credit_breakdown'], jsonb_build_object(
        'core_credits', v_core_credits,
        'additional_credits', v_add_credits,
        'total_credits', v_total_credits
    ), true);

    -- 9. Upsert student_registrations without core_credits/additional_credits columns (R09)
    IF NOT v_reg_exists THEN
        INSERT INTO student_registrations (
            student_id, campus_id, semester, academic_year,
            total_credits, allocation_metadata, submitted_at,
            slot_1_course_id, slot_2_course_id, slot_3_course_id, slot_4_course_id,
            slot_5_course_id, slot_6_course_id, slot_7_course_id, slot_8_course_id
        )
        VALUES (
            p_student_id, p_campus_id, p_semester, p_academic_year,
            v_total_credits, v_meta, now(),
            CASE WHEN p_slot_key = 'slot_1' THEN p_course_id ELSE NULL END,
            CASE WHEN p_slot_key = 'slot_2' THEN p_course_id ELSE NULL END,
            CASE WHEN p_slot_key = 'slot_3' THEN p_course_id ELSE NULL END,
            CASE WHEN p_slot_key = 'slot_4' THEN p_course_id ELSE NULL END,
            CASE WHEN p_slot_key = 'slot_5' THEN p_course_id ELSE NULL END,
            CASE WHEN p_slot_key = 'slot_6' THEN p_course_id ELSE NULL END,
            CASE WHEN p_slot_key = 'slot_7' THEN p_course_id ELSE NULL END,
            CASE WHEN p_slot_key = 'slot_8' THEN p_course_id ELSE NULL END
        );
    ELSE
        EXECUTE format(
            'UPDATE student_registrations SET %I = $1, allocation_metadata = $2, total_credits = $3 WHERE id = $4',
            p_slot_key || '_course_id'
        ) USING p_course_id, v_meta, v_total_credits, v_reg.id;
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'message', format('Manually allocated %s (%s) to %s', v_target_course.course_code, v_target_course.title, p_slot_key),
        'slot_key', p_slot_key,
        'course_id', p_course_id,
        'core_credits', v_core_credits,
        'additional_credits', v_add_credits,
        'total_credits', v_total_credits,
        'course', jsonb_build_object(
            'id', v_target_course.id,
            'prerequisites', v_target_course.prerequisites,
            'course_code', v_target_course.course_code,
            'title', v_target_course.title,
            'credits', v_target_course.credits
        )
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.execute_student_course_change(p_student_id uuid, p_campus_id uuid, p_semester smallint, p_academic_year integer, p_slot_key text, p_new_course_id uuid, p_client_idempotency_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_deadline TIMESTAMPTZ;
    v_published_count INT;
    v_reg student_registrations%ROWTYPE;
    v_target_course RECORD;
    v_prev_course_id UUID;
    v_enrolled_count INT;
    v_meta JSONB;
    v_history JSONB;
    v_now_ms BIGINT;
    v_recent_count INT;
    v_window_ms BIGINT := 27 * 60 * 60 * 1000;
    v_new_history_entry JSONB;
    v_updated_credits NUMERIC;
    elem RECORD;
BEGIN
  PERFORM public.review_global_lock('execute_student_course_change');
    -- 1. Validate slot_key
    IF p_slot_key NOT IN ('slot_1', 'slot_2', 'slot_3', 'slot_4', 'slot_5', 'slot_6', 'slot_7', 'slot_8') THEN
        RAISE EXCEPTION 'Invalid slot_key: %', p_slot_key;
    END IF;

    -- 2. Verify registration window is open
    SELECT deadline INTO v_deadline
    FROM campus_settings
    WHERE campus_id = p_campus_id;

    IF v_deadline IS NULL OR now() >= v_deadline THEN
        RAISE EXCEPTION 'Registration window is closed for this campus';
    END IF;

    -- 3. Verify cohort timetable is unpublished
    SELECT count(*) INTO v_published_count
    FROM public.current_timetable_entries
    WHERE academic_year = p_academic_year
      AND semester = p_semester
      AND campus_id = p_campus_id
      AND status = 'published';

    IF v_published_count > 0 THEN
        RAISE EXCEPTION 'Timetable has already been published for this cohort. Course changes are locked.';
    END IF;

    -- 4. Fetch existing registration
    SELECT * INTO v_reg
    FROM public.current_student_registrations
    WHERE student_id = p_student_id AND campus_id = p_campus_id
      AND semester = p_semester
      AND academic_year = p_academic_year
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Student registration record not found';
    END IF;

    -- Ensure slot is not fixed
    v_meta := COALESCE(v_reg.allocation_metadata, '{}'::jsonb);
    IF (v_meta->p_slot_key->>'allocated_by') = 'fixed' THEN
        RAISE EXCEPTION 'Cannot modify a fixed core course slot';
    END IF;

    -- 5. Check idempotency key replay vs conflict (R11)
    v_history := COALESCE(v_meta->'slot_change_history', '[]'::jsonb);
    IF p_client_idempotency_key IS NOT NULL AND trim(p_client_idempotency_key) <> '' THEN
        FOR elem IN SELECT * FROM jsonb_array_elements(v_history)
        LOOP
            IF elem.value->>'idempotency_key' = p_client_idempotency_key THEN
                IF elem.value->>'slot_key' = p_slot_key AND (elem.value->>'new_course_id')::UUID = p_new_course_id THEN
                    -- Idempotent return of prior committed result
                    RETURN jsonb_build_object(
                        'success', true,
                        'message', format('Successfully updated %s to %s (idempotent replay)', p_slot_key, elem.value->>'course_code'),
                        'slot_key', p_slot_key,
                        'course_id', p_new_course_id,
                        'total_credits', v_reg.total_credits,
                        'idempotent_replay', true
                    );
                ELSE
                    RAISE EXCEPTION 'Idempotency key % already used for a different request payload', p_client_idempotency_key;
                END IF;
            END IF;
        END LOOP;
    END IF;

    -- Check if course is already assigned to this slot
    EXECUTE format('SELECT ($1).%I', p_slot_key || '_course_id') USING v_reg INTO v_prev_course_id;
    IF v_prev_course_id = p_new_course_id THEN
        RETURN jsonb_build_object(
            'success', true,
            'message', 'Course is already assigned to this slot',
            'course_id', p_new_course_id,
            'slot_key', p_slot_key,
            'total_credits', v_reg.total_credits
        );
    END IF;

    -- 6. Lock candidate courses in deterministic order
    PERFORM id FROM courses
    WHERE id IN (v_prev_course_id, p_new_course_id)
    ORDER BY id
    FOR UPDATE;

    -- 7. Fetch target course and verify semester
    SELECT id, course_code, title, credits, semester, seat_limit, prerequisites INTO v_target_course
    FROM courses
    WHERE id = p_new_course_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Target course not found';
    END IF;

    IF v_target_course.semester <> p_semester THEN
        RAISE EXCEPTION 'Course belongs to semester %, but student is in semester %', v_target_course.semester, p_semester;
    END IF;

    -- 8. Check distinct slot assignment for the student
    IF (p_slot_key <> 'slot_1' AND v_reg.slot_1_course_id = p_new_course_id) OR
       (p_slot_key <> 'slot_2' AND v_reg.slot_2_course_id = p_new_course_id) OR
       (p_slot_key <> 'slot_3' AND v_reg.slot_3_course_id = p_new_course_id) OR
       (p_slot_key <> 'slot_4' AND v_reg.slot_4_course_id = p_new_course_id) OR
       (p_slot_key <> 'slot_5' AND v_reg.slot_5_course_id = p_new_course_id) OR
       (p_slot_key <> 'slot_6' AND v_reg.slot_6_course_id = p_new_course_id) OR
       (p_slot_key <> 'slot_7' AND v_reg.slot_7_course_id = p_new_course_id) OR
       (p_slot_key <> 'slot_8' AND v_reg.slot_8_course_id = p_new_course_id) THEN
        RAISE EXCEPTION 'Course is already assigned in another paper for this student';
    END IF;

    -- 9. Enforce 3-per-27-hour rolling change quota
    v_now_ms := (EXTRACT(EPOCH FROM now()) * 1000)::BIGINT;
    v_recent_count := 0;

    SELECT count(*) INTO v_recent_count
    FROM jsonb_array_elements(v_history) AS h_elem
    WHERE (h_elem->>'at') IS NOT NULL
      AND (v_now_ms - (EXTRACT(EPOCH FROM (h_elem->>'at')::TIMESTAMPTZ) * 1000)::BIGINT) < v_window_ms;

    IF v_recent_count >= 3 THEN
        RAISE EXCEPTION 'Rate limit exceeded: maximum 3 course changes allowed per 27 hours';
    END IF;

    -- 10. Check global capacity across all campuses (R10)
    SELECT count(*) INTO v_enrolled_count
    FROM public.current_student_registrations
    WHERE academic_year = p_academic_year
      AND semester = p_semester
      AND student_id <> p_student_id
      AND (
          slot_1_course_id = p_new_course_id OR
          slot_2_course_id = p_new_course_id OR
          slot_3_course_id = p_new_course_id OR
          slot_4_course_id = p_new_course_id OR
          slot_5_course_id = p_new_course_id OR
          slot_6_course_id = p_new_course_id OR
          slot_7_course_id = p_new_course_id OR
          slot_8_course_id = p_new_course_id
      );

    IF v_enrolled_count >= COALESCE(v_target_course.seat_limit, 60) THEN
        RAISE EXCEPTION 'Course % has reached maximum capacity (%/% seats)',
            v_target_course.course_code, COALESCE(v_target_course.seat_limit, 60), COALESCE(v_target_course.seat_limit, 60);
    END IF;

    -- 11. Record change in metadata history
    v_new_history_entry := jsonb_build_object(
        'slot_key', p_slot_key,
        'previous_course_id', v_prev_course_id,
        'new_course_id', p_new_course_id,
        'course_code', v_target_course.course_code,
        'at', now(),
        'idempotency_key', p_client_idempotency_key
    );

    v_meta := jsonb_set(
        v_meta,
        ARRAY[p_slot_key],
        jsonb_build_object(
            'allocated_by', 'student_direct',
            'updated_at', now(),
            'previous_course_id', v_prev_course_id,
            'course_id', p_new_course_id
        ),
        true
    );
    v_meta := jsonb_set(v_meta, ARRAY['slot_change_history'], v_history || jsonb_build_array(v_new_history_entry), true);

    -- 12. Update registration slot and recalculate credits
    EXECUTE format(
        'UPDATE student_registrations SET %I = $1, allocation_metadata = $2 WHERE id = $3',
        p_slot_key || '_course_id'
    ) USING p_new_course_id, v_meta, v_reg.id;

    SELECT COALESCE(sum(COALESCE((snapshot.value->>'credits')::numeric,c.credits)),0) INTO v_updated_credits
    FROM public.current_student_registrations r CROSS JOIN LATERAL
      unnest(ARRAY[r.slot_1_course_id,r.slot_2_course_id,r.slot_3_course_id,r.slot_4_course_id,r.slot_5_course_id,r.slot_6_course_id,r.slot_7_course_id,r.slot_8_course_id]) selected(course_id)
    JOIN courses c ON c.id=selected.course_id LEFT JOIN LATERAL (
      SELECT value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.selections)='array' THEN r.selections ELSE '[]'::jsonb END)
      WHERE value->>'course_id'=c.id::text LIMIT 1) snapshot ON true WHERE r.id=v_reg.id;

    UPDATE student_registrations
    SET total_credits = v_updated_credits
    WHERE id = v_reg.id;

    RETURN jsonb_build_object(
        'success', true,
        'message', format('Successfully updated %s to %s - %s', p_slot_key, v_target_course.course_code, v_target_course.title),
        'slot_key', p_slot_key,
        'course_id', p_new_course_id,
        'total_credits', v_updated_credits,
        'slot_changes_remaining', GREATEST(0, 3 - (v_recent_count + 1)),
        'course', jsonb_build_object(
            'id', v_target_course.id,
            'prerequisites', v_target_course.prerequisites,
            'course_code', v_target_course.course_code,
            'title', v_target_course.title,
            'credits', v_target_course.credits
        )
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.finalize_research_cohort(p_campus uuid, p_year integer, p_semester integer, p_actor uuid, p_term integer, p_job uuid, p_fence uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE course_ids uuid[];
BEGIN
 PERFORM public.review_global_lock('finalize_research_cohort');
 IF NOT EXISTS(SELECT 1 FROM public.faculty WHERE id=p_actor AND campus_id=p_campus AND role='campus_director')
 OR NOT EXISTS(SELECT 1 FROM public.campus_settings WHERE campus_id=p_campus AND term_version=p_term AND academic_year=p_year AND deadline<=now())
 THEN RAISE EXCEPTION 'Current director and closed registration required' USING ERRCODE='P4030'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.current_system_logs WHERE log_type='allocation_run' AND campus_id=p_campus AND academic_year=p_year AND semester=p_semester AND status='completed')
 THEN RAISE EXCEPTION 'Completed allocation required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.current_system_logs WHERE id=p_job AND log_type='timetable_job' AND campus_id=p_campus
  AND academic_year=p_year AND semester=p_semester AND status='running' AND metadata->>'fencing_token'=p_fence::text
  AND updated_at>now()-(coalesce((metadata->>'lease_seconds')::int,600)*interval '1 second')) THEN RAISE EXCEPTION 'Stale worker'; END IF;
 SELECT array_agg(DISTINCT cid) INTO course_ids FROM public.current_student_registrations r
 CROSS JOIN LATERAL unnest(ARRAY[r.slot_1_course_id,r.slot_2_course_id,r.slot_3_course_id,r.slot_4_course_id,
  r.slot_5_course_id,r.slot_6_course_id,r.slot_7_course_id,r.slot_8_course_id]) cid
 WHERE r.campus_id=p_campus AND r.academic_year=p_year AND r.semester=p_semester AND cid IS NOT NULL;
 IF coalesce(cardinality(course_ids),0)=0 OR EXISTS(SELECT 1 FROM unnest(course_ids) AS selected(course_id) LEFT JOIN public.courses c ON c.id=selected.course_id
 WHERE c.id IS NULL OR c.theory_hours_per_week IS NULL OR c.practical_hours_per_week IS NULL
 OR c.theory_hours_per_week<>0 OR c.practical_hours_per_week<>0) THEN RAISE EXCEPTION 'Cohort contains classroom components or has no allocated courses'; END IF;
 IF EXISTS(SELECT 1 FROM public.current_timetable_entries WHERE campus_id=p_campus AND academic_year=p_year AND semester=p_semester)
 THEN RAISE EXCEPTION 'Cohort already contains timetable entries'; END IF;
 INSERT INTO public.cohort_schedule_outcomes VALUES(p_campus,p_year,p_semester,p_term,'not_required',p_actor,now());
 UPDATE public.system_logs SET status='completed',progress=100,completed_at=now(),updated_at=now(),
 metadata=metadata||jsonb_build_object('schedulingStatus','not_required','classroomTimetableRequired',false)
 WHERE id=p_job AND metadata->>'fencing_token'=p_fence::text;
 INSERT INTO public.system_logs(log_type,event_type,user_id,user_role,campus_id,academic_year,semester,action,status,metadata)
 VALUES('audit_event','research_schedule_finalized',p_actor,'campus_director',p_campus,p_year,p_semester,'finalized zero-contact cohort','success',jsonb_build_object('jobId',p_job));
 RETURN true;
END $function$;

CREATE OR REPLACE FUNCTION public.manual_dependency_vector(p_campus uuid, p_year integer, p_semester integer, p_term integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
 WITH regs AS (SELECT * FROM public.current_student_registrations WHERE campus_id=p_campus AND academic_year=p_year AND semester=p_semester),
 ids AS (SELECT DISTINCT unnest(ARRAY[slot_1_course_id,slot_2_course_id,slot_3_course_id,slot_4_course_id,slot_5_course_id,slot_6_course_id,slot_7_course_id,slot_8_course_id]) id FROM regs),
 teachers AS (SELECT DISTINCT teacher_id id FROM public.current_teacher_course_assignments WHERE campus_id=p_campus AND academic_year=p_year AND semester=p_semester),
 depts AS (SELECT department_id id FROM public.students WHERE id IN(SELECT student_id FROM regs) UNION SELECT department_id FROM public.courses WHERE id IN(SELECT id FROM ids)),
 keys AS (SELECT 'cohort:'||p_campus||':'||p_year||':'||p_semester||':'||p_term key UNION SELECT 'settings:'||p_campus UNION SELECT 'slots'
 UNION SELECT 'course:'||id FROM ids WHERE id IS NOT NULL UNION SELECT 'teacher:'||id FROM teachers WHERE id IS NOT NULL
 UNION SELECT 'student:'||student_id FROM regs UNION SELECT 'department:'||id FROM depts WHERE id IS NOT NULL
 UNION SELECT 'blueprint:'||id||':'||p_semester FROM depts WHERE id IS NOT NULL)
 SELECT coalesce(jsonb_object_agg(k.key,coalesce(r.revision,0) ORDER BY k.key),'{}'::jsonb) FROM keys k LEFT JOIN public.schedule_dependency_revisions r USING(key);
$function$;

CREATE OR REPLACE FUNCTION public.publish_timetable_cohort(p_campus_id uuid, p_academic_year integer, p_semester integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  draft_hash text;
  expected_hash text;
  expected_count int;
  changed_count int;
  saved_count int;
  generation_id uuid;
  published_time timestamptz := clock_timestamp();
BEGIN
  PERFORM public.review_global_lock('publish_timetable_cohort');
  IF p_campus_id IS NULL OR p_academic_year IS NULL OR p_academic_year NOT BETWEEN 2024 AND 2100
      OR p_semester IS NULL OR p_semester NOT BETWEEN 1 AND 10 THEN
    RAISE EXCEPTION 'An explicit campus, academic year and valid semester are required';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('timetable:published-teacher-occupancy'));
  PERFORM pg_advisory_xact_lock(hashtext('timetable:' || p_campus_id::text || ':' || p_academic_year::text || ':' || p_semester::text));

  IF EXISTS (SELECT 1 FROM public.current_system_logs WHERE log_type = 'timetable_job' AND campus_id = p_campus_id
    AND academic_year = p_academic_year AND semester = p_semester AND status IN ('queued','running')) THEN
    RAISE EXCEPTION 'Cannot publish while timetable generation is active';
  END IF;
  IF EXISTS (SELECT 1 FROM public.current_timetable_entries e LEFT JOIN public.departments d ON d.id = e.department_id
    WHERE COALESCE(e.campus_id, d.campus_id) = p_campus_id AND e.academic_year = p_academic_year
      AND e.semester = p_semester AND e.status = 'published') THEN
    RAISE EXCEPTION 'This campus timetable is already published for the selected year and semester';
  END IF;
  IF EXISTS (SELECT 1 FROM public.timetable_conflicts c LEFT JOIN public.courses co ON co.id = c.course_id
    LEFT JOIN public.departments d ON d.id = co.department_id
    WHERE c.academic_year = p_academic_year AND c.semester = p_semester AND NOT c.resolved
      AND (d.campus_id = p_campus_id OR d.campus_id IS NULL)) THEN
    RAISE EXCEPTION 'Resolve timetable conflicts before publication';
  END IF;

  PERFORM id FROM public.current_timetable_entries WHERE campus_id = p_campus_id AND academic_year = p_academic_year
    AND semester = p_semester AND status = 'draft' FOR UPDATE;
  SELECT count(*), md5(string_agg(e::text, ',' ORDER BY e.id)) INTO expected_count, draft_hash
    FROM public.current_timetable_entries e WHERE e.campus_id = p_campus_id AND e.academic_year = p_academic_year
      AND e.semester = p_semester AND e.status = 'draft';
  SELECT id, metadata->>'draft_hash' INTO generation_id, expected_hash FROM public.current_system_logs
    WHERE log_type = 'timetable_job' AND campus_id = p_campus_id AND academic_year = p_academic_year
      AND semester = p_semester AND status = 'completed' ORDER BY completed_at DESC LIMIT 1;
  IF expected_count = 0 OR draft_hash IS NULL OR draft_hash IS DISTINCT FROM expected_hash THEN
    RAISE EXCEPTION 'No verified current draft; generate a complete timetable before publication';
  END IF;
  IF EXISTS (SELECT 1 FROM public.current_timetable_entries draft JOIN public.current_timetable_entries occupied
    ON occupied.teacher_id = draft.teacher_id AND occupied.time_slot_id = draft.time_slot_id
      AND occupied.academic_year = draft.academic_year AND occupied.status = 'published'
    WHERE draft.campus_id = p_campus_id AND draft.academic_year = p_academic_year
      AND draft.semester = p_semester AND draft.status = 'draft' AND draft.teacher_id IS NOT NULL) THEN
    RAISE EXCEPTION 'An assigned teacher is already occupied in a published class';
  END IF;

  UPDATE public.timetable_entries SET status = 'published', published_at = published_time
    WHERE term_version=public.campus_term_version(campus_id) AND campus_id = p_campus_id AND academic_year = p_academic_year AND semester = p_semester AND status = 'draft';
  GET DIAGNOSTICS changed_count = ROW_COUNT;
  SELECT count(*) INTO saved_count FROM public.current_timetable_entries
    WHERE campus_id = p_campus_id AND academic_year = p_academic_year AND semester = p_semester
      AND status = 'published' AND published_at = published_time;
  IF changed_count <> expected_count OR saved_count <> expected_count
      OR EXISTS (SELECT 1 FROM public.current_timetable_entries WHERE campus_id = p_campus_id
        AND academic_year = p_academic_year AND semester = p_semester AND status = 'draft') THEN
    RAISE EXCEPTION 'Publication did not persist every verified session; the transaction was rolled back';
  END IF;
  UPDATE public.system_logs SET metadata = metadata || jsonb_build_object('publication',
    jsonb_build_object('published_at', published_time, 'published_count', saved_count)) WHERE id = generation_id;
  RETURN jsonb_build_object('success', true, 'published_count', saved_count, 'published_at', published_time);
END $function$;

CREATE OR REPLACE FUNCTION public.submit_student_registration(p_student_id uuid, p_campus_id uuid, p_semester smallint, p_academic_year integer, p_pathway_id text, p_preferences jsonb, p_allocation_metadata jsonb, p_fixed_assignments jsonb, p_total_credits numeric, p_submitted_at timestamp with time zone DEFAULT now())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE settings public.campus_settings%ROWTYPE; existing public.student_registrations%ROWTYPE;
 first_submission timestamptz; pending_metadata jsonb; had_prior_submission boolean;
BEGIN
 PERFORM public.review_global_lock('submit_student_registration');
 SELECT * INTO settings FROM public.campus_settings WHERE campus_id=p_campus_id FOR UPDATE;
 IF NOT FOUND OR settings.deadline IS NULL OR now()>=settings.deadline THEN
  RAISE EXCEPTION 'Registration window is closed for this campus'; END IF;
 IF settings.academic_year IS DISTINCT FROM p_academic_year THEN
  RAISE EXCEPTION 'Academic year changed; reload the portal' USING ERRCODE='P4090'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.students WHERE id=p_student_id AND campus_id=p_campus_id
   AND current_semester=p_semester AND current_semester BETWEEN 1 AND 10) THEN
  RAISE EXCEPTION 'Registration requires the student active semester' USING ERRCODE='P4090'; END IF;
 IF p_preferences IS NULL OR jsonb_typeof(p_preferences) NOT IN ('array','object') THEN
  RAISE EXCEPTION 'Invalid registration preferences'; END IF;
 IF EXISTS(SELECT 1 FROM public.current_system_logs WHERE campus_id=p_campus_id AND academic_year=p_academic_year
   AND semester=p_semester AND log_type='allocation_run' AND status IN ('queued','running','completed')) THEN
  RAISE EXCEPTION 'Course allocation has started or completed; preference submission is locked' USING ERRCODE='P4090'; END IF;
 IF EXISTS(SELECT 1 FROM public.current_timetable_entries WHERE campus_id=p_campus_id AND academic_year=p_academic_year
   AND semester=p_semester AND status='published') THEN
  RAISE EXCEPTION 'Timetable has already been published for this cohort. Registrations are locked.'; END IF;
 SELECT * INTO existing FROM public.current_student_registrations WHERE student_id=p_student_id
  AND campus_id=p_campus_id AND semester=p_semester AND academic_year=p_academic_year FOR UPDATE;
 IF existing.id IS NOT NULL AND EXISTS(SELECT 1 FROM unnest(ARRAY[existing.slot_1_course_id,existing.slot_2_course_id,
  existing.slot_3_course_id,existing.slot_4_course_id,existing.slot_5_course_id,existing.slot_6_course_id,
  existing.slot_7_course_id,existing.slot_8_course_id]) cid WHERE cid IS NOT NULL) THEN
  RAISE EXCEPTION 'Existing enrollment before allocation requires the scoped pending-registration repair; no records changed'
    USING ERRCODE='P4090'; END IF;
 SELECT submitted_at INTO first_submission FROM public.registration_preferences WHERE student_id=p_student_id
  AND semester=p_semester AND academic_year=p_academic_year;
 had_prior_submission:=first_submission IS NOT NULL OR existing.submitted_at IS NOT NULL;
 first_submission:=coalesce(first_submission,existing.submitted_at,p_submitted_at,now());
 pending_metadata:=jsonb_build_object('registration_state','pending_allocation','preference_credit_breakdown',
  coalesce(p_allocation_metadata->'preference_credit_breakdown',p_allocation_metadata->'credit_breakdown',
    jsonb_build_object('total_credits',p_total_credits)));
 INSERT INTO public.registration_preferences(student_id,campus_id,semester,academic_year,pathway_id,preferences,submitted_at,updated_at)
 VALUES(p_student_id,p_campus_id,p_semester,p_academic_year,p_pathway_id,p_preferences,first_submission,now())
 ON CONFLICT(student_id,semester,academic_year) DO UPDATE SET campus_id=EXCLUDED.campus_id,pathway_id=EXCLUDED.pathway_id,
  preferences=EXCLUDED.preferences,updated_at=now();
 -- An empty cohort anchor supports the existing allocation RPC. No paper is enrolled here.
 INSERT INTO public.student_registrations(student_id,campus_id,semester,academic_year,pathway_id,total_credits,
  allocation_metadata,submitted_at,slot_1_course_id,slot_2_course_id,slot_3_course_id,slot_4_course_id,
  slot_5_course_id,slot_6_course_id,slot_7_course_id,slot_8_course_id)
 VALUES(p_student_id,p_campus_id,p_semester,p_academic_year,p_pathway_id,0,pending_metadata,first_submission,
  NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)
 ON CONFLICT(student_id,semester,academic_year,term_version) DO UPDATE SET pathway_id=EXCLUDED.pathway_id,
  total_credits=0,allocation_metadata=pending_metadata;
 RETURN jsonb_build_object('success',true,'submitted_at',first_submission,'preserved_first_submission',
  had_prior_submission,'registration_state','pending_allocation');
END $function$;

CREATE OR REPLACE FUNCTION public.timetable_manual_context(p_campus_id uuid, p_academic_year integer, p_semester integer, p_actor_id uuid, p_expected_term integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
      DECLARE
        job public.system_logs;
        version integer;
        deadline timestamptz;
        year integer;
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
      END $function$;

CREATE OR REPLACE FUNCTION public.display_enrollment_counts(p_deliveries jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE result jsonb;
BEGIN
 IF jsonb_typeof(p_deliveries)<>'array' OR jsonb_array_length(p_deliveries)>200 THEN RAISE EXCEPTION 'Provide at most 200 delivery keys'; END IF;
 WITH deliveries AS (
  SELECT * FROM jsonb_to_recordset(p_deliveries) AS d(key text,course_id uuid,campus_id uuid,academic_year integer,semester integer,term_version integer)
 ), totals AS (
  SELECT d.key,count(DISTINCT r.id) AS enrolled FROM deliveries d
  LEFT JOIN public.current_student_registrations r ON r.academic_year=d.academic_year AND r.semester=d.semester
   AND (d.campus_id IS NULL OR r.campus_id=d.campus_id)
   AND (d.term_version IS NULL OR r.term_version=d.term_version)
   AND d.course_id=ANY(ARRAY[r.slot_1_course_id,r.slot_2_course_id,r.slot_3_course_id,r.slot_4_course_id,
     r.slot_5_course_id,r.slot_6_course_id,r.slot_7_course_id,r.slot_8_course_id])
  GROUP BY d.key
 ) SELECT coalesce(jsonb_object_agg(key,enrolled),'{}'::jsonb) INTO result FROM totals;
 RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION public.display_period_status(p_slots jsonb, p_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE result jsonb;
BEGIN
 IF jsonb_typeof(p_slots)<>'array' OR jsonb_array_length(p_slots)>200 THEN RAISE EXCEPTION 'Provide at most 200 slots'; END IF;
 WITH slots AS (
  SELECT * FROM jsonb_to_recordset(p_slots) AS d(id uuid,course_id uuid,campus_id uuid,academic_year integer,semester integer)
 ), deliveries AS (SELECT DISTINCT course_id,campus_id,academic_year,semester FROM slots), rosters AS (
  SELECT d.course_id,d.campus_id,d.academic_year,d.semester,count(DISTINCT s.id) AS total
  FROM deliveries d LEFT JOIN public.current_student_registrations r ON r.campus_id=d.campus_id
   AND r.academic_year=d.academic_year AND r.semester=d.semester
   AND d.course_id=ANY(ARRAY[r.slot_1_course_id,r.slot_2_course_id,r.slot_3_course_id,r.slot_4_course_id,
      r.slot_5_course_id,r.slot_6_course_id,r.slot_7_course_id,r.slot_8_course_id])
  LEFT JOIN public.students s ON s.id=r.student_id AND s.campus_id=d.campus_id
  GROUP BY d.course_id,d.campus_id,d.academic_year,d.semester
 ), marks AS (
  SELECT a.timetable_slot_id,count(*) FILTER(WHERE a.status='present') AS present,
   count(*) FILTER(WHERE a.status='absent') AS absent,count(*) AS total,max(a.marked_at) AS marked_at
  FROM public.period_attendance a JOIN slots d ON d.id=a.timetable_slot_id
  WHERE a.attendance_date=p_date GROUP BY a.timetable_slot_id
 ) SELECT coalesce(jsonb_object_agg(d.id,jsonb_build_object('total_enrolled',coalesce(r.total,0),
    'present',coalesce(m.present,0),'absent',coalesce(m.absent,0),'is_marked',coalesce(m.total,0)>0,
    'marked_at',m.marked_at,'revision',coalesce(s.revision,CASE WHEN coalesce(m.total,0)>0 THEN 1 ELSE 0 END),
    'revision_token',coalesce(s.revision_token,CASE WHEN coalesce(m.total,0)>0 THEN '1' ELSE '0' END))), '{}') INTO result
 FROM slots d LEFT JOIN rosters r USING(course_id,campus_id,academic_year,semester)
 LEFT JOIN marks m ON m.timetable_slot_id=d.id
 LEFT JOIN public.period_attendance_sessions s ON s.timetable_slot_id=d.id AND s.attendance_date=p_date;
 RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION public.guard_research_finalization()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
    DECLARE row_data jsonb; cid uuid; yr integer; sem integer; term integer;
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
      yr := (row_data ->> 'academic_year')::integer;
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
    END $function$;

CREATE OR REPLACE FUNCTION public.mutate_teacher_assignments(p_actor_id uuid, p_operation text, p_items jsonb DEFAULT '[]'::jsonb, p_assignment_id uuid DEFAULT NULL::uuid, p_entry_id uuid DEFAULT NULL::uuid, p_teacher_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  actor_role text; actor_department uuid; actor_campus uuid;
  old_assignment public.teacher_course_assignments;
  saved public.teacher_course_assignments;
  entry public.timetable_entries;
  item jsonb; items jsonb := p_items; results jsonb := '[]'::jsonb;
  course public.courses; target_teacher uuid; host_campus uuid; term integer; term_semester integer;
  old_teacher uuid; target_role text;
BEGIN
  PERFORM public.review_global_lock('mutate_teacher_assignments');
  PERFORM public.review_global_lock('mutate_teacher_assignments');
  IF EXISTS (SELECT 1 FROM public.admins WHERE id=p_actor_id) THEN actor_role := 'superadmin';
  ELSE
    SELECT role,department_id,campus_id INTO actor_role,actor_department,actor_campus
    FROM public.faculty WHERE id=p_actor_id FOR SHARE;
  END IF;
  IF actor_role IS NULL OR actor_role <> 'hod' THEN
    RAISE EXCEPTION 'Teacher administration is not permitted for this account' USING ERRCODE='P4030';
  END IF;
  IF actor_role='hod' AND (actor_department IS NULL OR actor_campus IS NULL) THEN
    RAISE EXCEPTION 'HOD affiliation is required' USING ERRCODE='P4030';
  END IF;
  IF p_operation NOT IN ('assign','batch','reassign','remove','substitute') OR p_operation IS NULL THEN
    RAISE EXCEPTION 'Invalid teacher operation' USING ERRCODE='22023';
  END IF;
  IF p_operation <> 'substitute' AND actor_role='campus_director' THEN
    RAISE EXCEPTION 'Only HODs and superadmins manage course assignments' USING ERRCODE='P4030';
  END IF;

  IF p_operation='substitute' THEN
    SELECT * INTO entry FROM public.current_timetable_entries WHERE id=p_entry_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Timetable entry not found' USING ERRCODE='P4040'; END IF;
    host_campus := COALESCE(entry.campus_id,(SELECT campus_id FROM public.departments WHERE id=entry.department_id));
    IF actor_role='campus_director' AND (actor_campus IS NULL OR host_campus IS DISTINCT FROM actor_campus) THEN
      RAISE EXCEPTION 'Entry is outside your campus' USING ERRCODE='P4030';
    END IF;
    IF actor_role='hod' AND entry.department_id IS DISTINCT FROM actor_department THEN
      RAISE EXCEPTION 'Entry is outside your department' USING ERRCODE='P4030';
    END IF;
    IF host_campus IS NULL THEN RAISE EXCEPTION 'Entry has no host campus' USING ERRCODE='23514'; END IF;
    old_teacher := entry.teacher_id;
    -- The row trigger validates the target role and clashes in this transaction.
    UPDATE public.timetable_entries SET teacher_id=p_teacher_id WHERE id=entry.id;
    IF p_teacher_id IS NOT NULL THEN
      INSERT INTO public.teacher_course_assignments (teacher_id,course_id,campus_id,academic_year,semester,assigned_by)
      VALUES (p_teacher_id,entry.course_id,host_campus,entry.academic_year,entry.semester,p_actor_id)
      ON CONFLICT (teacher_id,course_id,campus_id,academic_year,semester,term_version)
      DO UPDATE SET assigned_by=EXCLUDED.assigned_by,assigned_at=now();
    END IF;
    IF old_teacher IS NOT NULL AND old_teacher IS DISTINCT FROM p_teacher_id AND NOT EXISTS (
      SELECT 1 FROM public.current_timetable_entries e WHERE e.teacher_id=old_teacher AND e.course_id=entry.course_id
        AND e.campus_id IS NOT DISTINCT FROM entry.campus_id AND e.academic_year=entry.academic_year AND e.semester=entry.semester
    ) THEN
      DELETE FROM public.current_teacher_course_assignments WHERE teacher_id=old_teacher AND course_id=entry.course_id
        AND campus_id=host_campus AND academic_year=entry.academic_year AND semester=entry.semester AND term_version=entry.term_version;
    END IF;
    RETURN jsonb_build_object('success',true,'entryId',entry.id,'teacherId',p_teacher_id);
  END IF;

  IF p_operation IN ('reassign','remove') THEN
    SELECT * INTO old_assignment FROM public.current_teacher_course_assignments WHERE id=p_assignment_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Assignment not found' USING ERRCODE='P4040'; END IF;
    SELECT * INTO course FROM public.courses WHERE id=old_assignment.course_id;
    IF actor_role='hod' AND course.department_id IS DISTINCT FROM actor_department THEN
      RAISE EXCEPTION 'Assignment is outside your department' USING ERRCODE='P4030';
    END IF;
    IF p_operation='remove' THEN
      -- Existing deletion trigger revokes timetable authority in the same transaction.
      DELETE FROM public.current_teacher_course_assignments WHERE id=old_assignment.id;
      RETURN jsonb_build_object('success',true);
    END IF;
    items := jsonb_build_array(jsonb_build_object('teacher_id',p_teacher_id,'course_id',old_assignment.course_id,
      'campus_id',old_assignment.campus_id,'academic_year',old_assignment.academic_year,'semester',old_assignment.semester));
  END IF;
  IF jsonb_typeof(items) IS DISTINCT FROM 'array' OR jsonb_array_length(items) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Provide between 1 and 100 assignments' USING ERRCODE='22023';
  END IF;

  FOR item IN SELECT value FROM jsonb_array_elements(items) LOOP
    SELECT * INTO course FROM public.courses WHERE id=(item->>'course_id')::uuid FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Course not found' USING ERRCODE='P4040'; END IF;
    IF actor_role='hod' AND course.department_id IS DISTINCT FROM actor_department THEN
      RAISE EXCEPTION 'Course is outside your department' USING ERRCODE='P4030';
    END IF;
    target_teacher := (item->>'teacher_id')::uuid;
    SELECT role INTO target_role FROM public.faculty WHERE id=target_teacher FOR SHARE;
    IF target_role IS DISTINCT FROM 'teacher' THEN
      RAISE EXCEPTION 'Only faculty with the teacher role can instruct courses' USING ERRCODE='23514';
    END IF;
    host_campus := COALESCE((item->>'campus_id')::uuid,actor_campus);
    term := COALESCE(NULLIF(btrim(item->>'academic_year'),'')::integer,(SELECT academic_year FROM public.campus_settings WHERE campus_id=host_campus));
    term_semester := COALESCE((item->>'semester')::integer,course.semester);
    IF host_campus IS NULL OR term IS NULL OR term_semester IS DISTINCT FROM course.semester THEN
      RAISE EXCEPTION 'A valid host campus, academic year and course semester are required' USING ERRCODE='23514';
    END IF;
    IF p_operation='reassign' THEN
      UPDATE public.teacher_course_assignments SET teacher_id=target_teacher,assigned_by=p_actor_id,assigned_at=now()
        WHERE id=old_assignment.id RETURNING * INTO saved;
    ELSE
      INSERT INTO public.teacher_course_assignments (teacher_id,course_id,campus_id,academic_year,semester,assigned_by)
      VALUES (target_teacher,course.id,host_campus,term,term_semester,p_actor_id)
      ON CONFLICT (teacher_id,course_id,campus_id,academic_year,semester,term_version)
      DO UPDATE SET assigned_by=EXCLUDED.assigned_by,assigned_at=now() RETURNING * INTO saved;
    END IF;
    UPDATE public.timetable_entries SET teacher_id=target_teacher
      WHERE course_id=course.id AND campus_id=host_campus AND academic_year=term
        AND semester=term_semester AND term_version=public.campus_term_version(campus_id) AND status='published';
    results := results || jsonb_build_array(to_jsonb(saved));
  END LOOP;
  RETURN jsonb_build_object('success',true,'assignment',results->0,'assignments',results,'count',jsonb_array_length(results));
END $function$;

CREATE OR REPLACE FUNCTION public.run_current_term_operation(p_campus_id uuid, p_expected_term integer, p_operation text, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE version integer; p jsonb:=p_payload; result jsonb;
BEGIN
 PERFORM public.review_global_lock('run_current_term_operation');
 SELECT term_version INTO version FROM public.campus_settings WHERE campus_id=p_campus_id;
 IF version IS NULL OR p_expected_term IS DISTINCT FROM version THEN RAISE EXCEPTION 'Campus term changed; reload the portal' USING ERRCODE='P4090'; END IF;
 IF p ? 'p_campus_id' AND (p->>'p_campus_id')::uuid IS DISTINCT FROM p_campus_id THEN RAISE EXCEPTION 'Campus scope mismatch' USING ERRCODE='P4030'; END IF;
 CASE p_operation
 WHEN 'update_campus_settings' THEN
  IF NOT EXISTS(SELECT 1 FROM public.faculty WHERE id=(p->>'p_actor_id')::uuid AND campus_id=p_campus_id AND role='campus_director') THEN
   RAISE EXCEPTION 'Campus director required' USING ERRCODE='P4030'; END IF;
  UPDATE public.campus_settings SET
   deadline=CASE WHEN p?'deadline' THEN (p->>'deadline')::timestamptz ELSE deadline END,
   min_credits=CASE WHEN p?'min_credits' THEN (p->>'min_credits')::integer ELSE min_credits END,
   max_credits=CASE WHEN p?'max_credits' THEN (p->>'max_credits')::integer ELSE max_credits END,
   academic_year=CASE WHEN p?'academic_year' THEN (p->>'academic_year')::integer ELSE academic_year END
   WHERE campus_id=p_campus_id RETURNING to_jsonb(campus_settings) INTO result;
  result:=jsonb_build_array(result);
 WHEN 'insert_student' THEN
  IF NOT EXISTS(SELECT 1 FROM public.faculty WHERE id=(p->>'p_actor_id')::uuid AND campus_id=p_campus_id AND department_id=(p->>'department_id')::uuid AND role='hod')
   OR (p->>'current_semester')::int NOT BETWEEN 1 AND 10 THEN
   RAISE EXCEPTION 'HOD affiliation and an active student semester are required' USING ERRCODE='P4030'; END IF;
  INSERT INTO public.students(id,full_name,register_number,current_semester,academic_year_joined,department_id,campus_id,must_change_password)
   VALUES((p->>'id')::uuid,p->>'full_name',p->>'register_number',(p->>'current_semester')::int,(p->>'academic_year_joined')::integer,(p->>'department_id')::uuid,p_campus_id,true)
   RETURNING to_jsonb(students) INTO result;
 WHEN 'update_student' THEN
  IF NOT EXISTS(SELECT 1 FROM public.faculty WHERE id=(p->>'p_actor_id')::uuid AND campus_id=p_campus_id AND department_id=(p->>'department_id')::uuid AND role='hod') THEN
   RAISE EXCEPTION 'HOD affiliation required' USING ERRCODE='P4030'; END IF;
  UPDATE public.students SET full_name=p->>'full_name',current_semester=(p->>'current_semester')::int,
    register_number=coalesce(p->>'register_number',register_number)
   WHERE id=(p->>'id')::uuid AND campus_id=p_campus_id AND department_id=(p->>'department_id')::uuid
    AND current_semester=(p->>'expected_semester')::int RETURNING to_jsonb(students) INTO result;
  IF NOT FOUND THEN RAISE EXCEPTION 'Student changed; reload the student list' USING ERRCODE='P4090'; END IF;
 WHEN 'submit_student_registration' THEN
  result:=public.submit_student_registration((p->>'p_student_id')::uuid,p_campus_id,(p->>'p_semester')::smallint,(p->>'p_academic_year')::integer,p->>'p_pathway_id',p->'p_preferences',p->'p_allocation_metadata',p->'p_fixed_assignments',(p->>'p_total_credits')::numeric,coalesce((p->>'p_submitted_at')::timestamptz,now()));
 WHEN 'execute_student_course_change' THEN
  result:=public.execute_student_course_change((p->>'p_student_id')::uuid,p_campus_id,(p->>'p_semester')::smallint,(p->>'p_academic_year')::integer,p->>'p_slot_key',(p->>'p_new_course_id')::uuid,p->>'p_client_idempotency_key');
 WHEN 'execute_manual_course_allocation' THEN
  result:=public.execute_manual_course_allocation((p->>'p_student_id')::uuid,p_campus_id,(p->>'p_semester')::smallint,(p->>'p_academic_year')::integer,p->>'p_slot_key',(p->>'p_course_id')::uuid,(p->>'p_actor_id')::uuid,p->>'p_actor_role',coalesce(p->>'p_allocated_by','hod_override'));
 WHEN 'claim_allocation_run' THEN
  result:=to_jsonb(public.claim_allocation_run(p_campus_id,(p->>'p_academic_year')::integer,(p->>'p_semester')::smallint,(p->>'p_user_id')::uuid,coalesce((p->>'p_lease_seconds')::int,300),(p->>'p_fencing_token')::uuid));
 WHEN 'claim_timetable_generation_job' THEN
  result:=public.claim_timetable_generation_job(p_campus_id,(p->>'p_academic_year')::integer,(p->>'p_semester')::smallint,(p->>'p_user_id')::uuid,coalesce((p->>'p_lease_seconds')::int,600),(p->>'p_fencing_token')::uuid);
 WHEN 'publish_timetable_cohort' THEN
  result:=public.publish_timetable_cohort(p_campus_id,(p->>'p_academic_year')::integer,(p->>'p_semester')::int);
 WHEN 'mutate_teacher_assignments' THEN
  result:=public.mutate_teacher_assignments((p->>'p_actor_id')::uuid,p->>'p_operation',coalesce(p->'p_items','[]'::jsonb),(p->>'p_assignment_id')::uuid,(p->>'p_entry_id')::uuid,(p->>'p_teacher_id')::uuid);
 WHEN 'record_campus_sign_in' THEN
  INSERT INTO public.campus_sign_ins(student_id,campus_id,session_type,signed_in_at,location_accuracy_meters,status,source)
   VALUES((p->>'student_id')::uuid,p_campus_id,p->>'session_type',(p->>'signed_in_at')::timestamptz,(p->>'location_accuracy_meters')::numeric,p->>'status',p->>'source') RETURNING to_jsonb(campus_sign_ins) INTO result;
 ELSE RAISE EXCEPTION 'Unsupported term operation' USING ERRCODE='22023';
 END CASE;
 RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION public.bump_schedule_dependency()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE oldrow jsonb; newrow jsonb; r jsonb; keys text[]:=ARRAY[]::text[]; k text;
BEGIN
 IF TG_OP<>'INSERT' THEN oldrow:=to_jsonb(OLD); END IF;
 IF TG_OP<>'DELETE' THEN newrow:=to_jsonb(NEW); END IF;
 IF TG_TABLE_NAME='departments' AND TG_OP='UPDATE' AND (oldrow-ARRAY['name','updated_at'])=(newrow-ARRAY['name','updated_at']) THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='faculty' AND TG_OP='UPDATE' AND
  (oldrow-ARRAY['full_name','email','updated_at'])=(newrow-ARRAY['full_name','email','updated_at']) THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='students' AND TG_OP='UPDATE' AND
  oldrow->'campus_id'=newrow->'campus_id' AND oldrow->'department_id'=newrow->'department_id' AND oldrow->'current_semester'=newrow->'current_semester' THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='courses' AND TG_OP='UPDATE' AND
  (oldrow-ARRAY['title','prerequisites','updated_at'])=(newrow-ARRAY['title','prerequisites','updated_at']) THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='campus_settings' AND TG_OP='UPDATE' AND
  oldrow->'academic_year'=newrow->'academic_year' AND oldrow->'deadline' IS NOT DISTINCT FROM newrow->'deadline'
  AND oldrow->'term_version'=newrow->'term_version' THEN RETURN NEW; END IF;
 FOREACH r IN ARRAY ARRAY[oldrow,newrow] LOOP
  IF r IS NULL THEN CONTINUE; END IF;
  IF TG_TABLE_NAME IN('student_registrations','teacher_course_assignments','timetable_entries','system_logs') THEN
   IF TG_TABLE_NAME='system_logs' AND r->>'log_type' NOT IN('timetable_job','allocation_run') THEN CONTINUE; END IF;
   keys:=array_append(keys,'cohort:'||(r->>'campus_id')||':'||(r->>'academic_year')||':'||(r->>'semester')||':'||(r->>'term_version'));
  END IF;
  IF TG_TABLE_NAME IN('teacher_course_assignments','timetable_entries') THEN keys:=array_append(keys,'teacher:'||(r->>'teacher_id')); END IF;
  IF TG_TABLE_NAME='courses' THEN keys:=array_append(keys,'course:'||(r->>'id')); END IF;
  IF TG_TABLE_NAME='faculty' THEN keys:=array_append(keys,'teacher:'||(r->>'id')); END IF;
  IF TG_TABLE_NAME='students' THEN keys:=array_append(keys,'student:'||(r->>'id')); END IF;
  IF TG_TABLE_NAME='departments' THEN keys:=array_append(keys,'department:'||(r->>'id')); END IF;
  IF TG_TABLE_NAME='campus_settings' THEN keys:=array_append(keys,'settings:'||(r->>'campus_id')); END IF;
  IF TG_TABLE_NAME='time_slots' THEN keys:=array_append(keys,'slots'); END IF;
  IF TG_TABLE_NAME='semester_blueprints' THEN keys:=array_append(keys,'blueprint:'||(r->>'department_id')||':'||(r->>'semester')); END IF;
 END LOOP;
 FOR k IN SELECT DISTINCT x FROM unnest(keys) x WHERE x IS NOT NULL ORDER BY x LOOP
  INSERT INTO public.schedule_dependency_revisions VALUES(k,1) ON CONFLICT(key) DO UPDATE SET revision=schedule_dependency_revisions.revision+1;
 END LOOP;
 RETURN coalesce(NEW,OLD);
END $function$;

CREATE OR REPLACE FUNCTION public.trg_init_campus_settings()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
    INSERT INTO campus_settings (
        campus_id,
        academic_year,
        min_credits,
        max_credits
    )
    VALUES (
        NEW.id,
        EXTRACT(YEAR FROM (now() AT TIME ZONE 'Asia/Kolkata'))::integer,
        18,
        26
    )
    ON CONFLICT (campus_id) DO NOTHING;
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_timetable_worker(p_job_id uuid, p_fencing_token uuid, p_status text, p_progress integer, p_error text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_job system_logs%ROWTYPE;
BEGIN
    SELECT * INTO v_job FROM system_logs WHERE id = p_job_id AND log_type = 'timetable_job';
    IF NOT FOUND THEN RAISE EXCEPTION 'Missing worker claim'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('timetable:' || v_job.campus_id::text || ':' || v_job.academic_year::text || ':' || v_job.semester::text));
    IF p_status NOT IN ('running','failed') THEN RAISE EXCEPTION 'Invalid worker transition'; END IF;
    UPDATE system_logs SET status = p_status, progress = p_progress, error_message = p_error,
        updated_at = now(), completed_at = CASE WHEN p_status = 'failed' THEN now() ELSE NULL END
    WHERE id = p_job_id AND status IN ('queued','running')
        AND metadata->>'fencing_token' = p_fencing_token::text
        AND updated_at > now() - (COALESCE((metadata->>'lease_seconds')::int,600) * interval '1 second');
    IF NOT FOUND THEN RAISE EXCEPTION 'Stale or expired worker claim'; END IF;
    RETURN true;
END; $function$;

-- Update compatibility checks to require integer academic_year signatures and columns.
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
    ('public.review_worker_health()')
  ),
  missing AS (SELECT coalesce(jsonb_agg(name), '[]'::jsonb) names FROM signatures WHERE to_regprocedure(name) IS NULL)
  SELECT jsonb_build_object(
    'version', 1,
    'release', '2026-11-review',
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
      ) AS academic_year_ok
  )
  SELECT jsonb_build_object(
    'ready', (public.production_readiness_lifecycle()->>'ready')::boolean
      AND (base->>'compatible')::boolean AND assessment_ok AND register_ok AND academic_year_ok,
    'schema', base || jsonb_build_object(
      'compatible', (base->>'compatible')::boolean AND assessment_ok AND register_ok AND academic_year_ok,
      'assessmentVersion', CASE WHEN assessment_ok THEN 1 ELSE 0 END,
      'registerNumberVersion', CASE WHEN register_ok THEN 1 ELSE 0 END,
      'academicYearVersion', CASE WHEN academic_year_ok THEN 1 ELSE 0 END,
      'missing', (base->'missing')
        || CASE WHEN assessment_ok THEN '[]'::jsonb ELSE '["assessment_book_v1"]'::jsonb END
        || CASE WHEN register_ok THEN '[]'::jsonb ELSE '["register_number_v1"]'::jsonb END
        || CASE WHEN academic_year_ok THEN '[]'::jsonb ELSE '["academic_year_int_v1"]'::jsonb END
    )
  ) FROM capability;
$function$;

-- Re-apply least-privilege function grants on every recreated function.
REVOKE ALL ON FUNCTION public.apply_course_allocation(uuid,uuid,integer,smallint,jsonb,jsonb,jsonb,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_course_allocation(uuid,uuid,integer,smallint,jsonb,jsonb,jsonb,uuid) TO service_role;
REVOKE ALL ON FUNCTION public.atomic_replace_timetable_draft(uuid,integer,integer,jsonb,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.atomic_replace_timetable_draft(uuid,integer,integer,jsonb,uuid,uuid) TO service_role;
REVOKE ALL ON FUNCTION public.attendance_student_course_counts(uuid[],uuid,integer,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.attendance_student_course_counts(uuid[],uuid,integer,integer) TO service_role;
REVOKE ALL ON FUNCTION public.claim_allocation_run(uuid,integer,smallint,uuid,integer,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_allocation_run(uuid,integer,smallint,uuid,integer,uuid) TO service_role;
REVOKE ALL ON FUNCTION public.claim_timetable_generation_job(uuid,integer,smallint,uuid,integer,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_timetable_generation_job(uuid,integer,smallint,uuid,integer,uuid) TO service_role;
REVOKE ALL ON FUNCTION public.commit_manual_timetable(uuid,integer,integer,uuid,integer,text,jsonb,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.commit_manual_timetable(uuid,integer,integer,uuid,integer,text,jsonb,boolean) TO service_role;
REVOKE ALL ON FUNCTION public.course_enrollment_counts(uuid[],integer,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.course_enrollment_counts(uuid[],integer,integer) TO service_role;
REVOKE ALL ON FUNCTION public.enqueue_review_job(text,uuid,uuid,integer,integer,integer,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_review_job(text,uuid,uuid,integer,integer,integer,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.execute_manual_course_allocation(uuid,uuid,smallint,integer,text,uuid,uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.execute_manual_course_allocation(uuid,uuid,smallint,integer,text,uuid,uuid,text,text) TO service_role;
REVOKE ALL ON FUNCTION public.execute_student_course_change(uuid,uuid,smallint,integer,text,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.execute_student_course_change(uuid,uuid,smallint,integer,text,uuid,text) TO service_role;
REVOKE ALL ON FUNCTION public.finalize_research_cohort(uuid,integer,integer,uuid,integer,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_research_cohort(uuid,integer,integer,uuid,integer,uuid,uuid) TO service_role;
REVOKE ALL ON FUNCTION public.manual_dependency_vector(uuid,integer,integer,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.manual_dependency_vector(uuid,integer,integer,integer) TO service_role;
REVOKE ALL ON FUNCTION public.publish_timetable_cohort(uuid,integer,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.publish_timetable_cohort(uuid,integer,integer) TO service_role;
REVOKE ALL ON FUNCTION public.submit_student_registration(uuid,uuid,smallint,integer,text,jsonb,jsonb,jsonb,numeric,timestamp with time zone) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_student_registration(uuid,uuid,smallint,integer,text,jsonb,jsonb,jsonb,numeric,timestamp with time zone) TO service_role;
REVOKE ALL ON FUNCTION public.timetable_manual_context(uuid,integer,integer,uuid,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.timetable_manual_context(uuid,integer,integer,uuid,integer) TO service_role;
REVOKE ALL ON FUNCTION public.display_enrollment_counts(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.display_enrollment_counts(jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.display_period_status(jsonb,date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.display_period_status(jsonb,date) TO service_role;
REVOKE ALL ON FUNCTION public.guard_research_finalization() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_research_finalization() TO service_role;
REVOKE ALL ON FUNCTION public.mutate_teacher_assignments(uuid,text,jsonb,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mutate_teacher_assignments(uuid,text,jsonb,uuid,uuid,uuid) TO service_role;
REVOKE ALL ON FUNCTION public.run_current_term_operation(uuid,integer,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.run_current_term_operation(uuid,integer,text,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.bump_schedule_dependency() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bump_schedule_dependency() TO service_role;
REVOKE ALL ON FUNCTION public.trg_init_campus_settings() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trg_init_campus_settings() TO service_role;
REVOKE ALL ON FUNCTION public.update_timetable_worker(uuid,uuid,text,integer,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_timetable_worker(uuid,uuid,text,integer,text) TO service_role;
REVOKE ALL ON FUNCTION public.application_schema_compatibility() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.application_schema_compatibility() TO service_role;
REVOKE ALL ON FUNCTION public.production_readiness() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.production_readiness() TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
