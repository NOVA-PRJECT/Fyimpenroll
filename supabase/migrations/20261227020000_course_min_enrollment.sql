-- Owner-run migration: run this complete file once in the Supabase SQL Editor as postgres
-- AFTER 20261222162000_academic_year_integer.sql.
-- Non-destructive migration:
-- 1. Adds public.courses.enforce_min_enrollment (default true; one-time backfill sets false
--    for existing DSC/DSE courses and true for all other categories without overwriting later
--    manual HOD edits if re-run).
-- 2. Updates public.update_hod_course_guarded to persist enforce_min_enrollment edits.
-- 3. Updates public.apply_course_allocation so below_min_enrollment unallocated slots also
--    record their cancellation metadata in student_registrations.allocation_metadata[slot_key]
--    (leaving slot_k_course_id NULL).
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';
SELECT pg_advisory_xact_lock(76102618164035::bigint);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = to_regclass('public.courses')
      AND attname = 'enforce_min_enrollment'
      AND NOT attisdropped
  ) THEN
    ALTER TABLE public.courses
      ADD COLUMN enforce_min_enrollment boolean NOT NULL DEFAULT true;

    UPDATE public.courses
      SET enforce_min_enrollment = (upper(COALESCE(category, '')) NOT IN ('DSC', 'DSE'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.update_hod_course_guarded(p_id uuid, p_department_id uuid, p_patch jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE saved public.courses; destination int;
BEGIN
  PERFORM pg_advisory_xact_lock(76102618164035::bigint);
  SELECT * INTO saved FROM public.courses WHERE id = p_id AND department_id = p_department_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Course not found in your department' USING ERRCODE = 'P4040'; END IF;
  destination := coalesce((p_patch->>'semester')::int, saved.semester);
  IF destination NOT BETWEEN 1 AND 10 THEN RAISE EXCEPTION 'Semester must be between 1 and 10' USING ERRCODE='23514'; END IF;
  UPDATE public.courses SET
    course_code = coalesce(p_patch->>'course_code', saved.course_code), title = coalesce(p_patch->>'title', saved.title),
    credits = coalesce((p_patch->>'credits')::int, saved.credits), category = coalesce(p_patch->>'category', saved.category),
    theory_hours_per_week = coalesce((p_patch->>'theory_hours_per_week')::smallint, saved.theory_hours_per_week),
    practical_hours_per_week = coalesce((p_patch->>'practical_hours_per_week')::smallint, saved.practical_hours_per_week),
    seat_limit = coalesce((p_patch->>'seat_limit')::int, saved.seat_limit), semester = destination,
    enforce_min_enrollment = CASE
      WHEN p_patch ? 'enforce_min_enrollment' AND jsonb_typeof(p_patch->'enforce_min_enrollment') = 'boolean'
        THEN (p_patch->>'enforce_min_enrollment')::boolean
      ELSE saved.enforce_min_enrollment
    END,
    prerequisites = CASE WHEN p_patch ? 'prerequisites' THEN p_patch->'prerequisites' ELSE saved.prerequisites END
    WHERE id = p_id AND department_id = p_department_id RETURNING * INTO saved;
  RETURN jsonb_build_object('id',saved.id,'semester',saved.semester,'enforce_min_enrollment',saved.enforce_min_enrollment);
END $function$;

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

    -- 6b. Record minimum-enrollment cancellations on affected student_registrations rows
    FOR item IN SELECT value FROM jsonb_array_elements(p_unallocated)
    LOOP
        IF COALESCE(item.value->'metadata'->>'reason', '') = 'below_min_enrollment' THEN
            v_student_id := (item.value->>'student_id')::UUID;
            v_slot_key   := item.value->>'slot_key';
            IF v_slot_key IS NULL OR v_slot_key NOT IN ('slot_1', 'slot_2', 'slot_3', 'slot_4', 'slot_5', 'slot_6', 'slot_7', 'slot_8') THEN
                RAISE EXCEPTION 'Invalid slot_key: % in unallocated', v_slot_key;
            END IF;

            SELECT id, allocation_metadata INTO v_reg_id, v_meta
            FROM public.current_student_registrations
            WHERE student_id = v_student_id
              AND campus_id = p_campus_id
              AND academic_year = p_academic_year
              AND semester = p_semester;

            IF v_reg_id IS NOT NULL THEN
                v_meta := COALESCE(v_meta, '{}'::jsonb) || jsonb_build_object('registration_state', 'allocation_completed');
                v_meta := jsonb_set(
                    v_meta,
                    ARRAY[v_slot_key],
                    COALESCE(item.value->'metadata', '{}'::jsonb) || jsonb_build_object(
                        'allocated_by', 'unallocated',
                        'run_id', p_run_id,
                        'updated_at', now()
                    ),
                    true
                );
                UPDATE student_registrations SET allocation_metadata = v_meta WHERE id = v_reg_id;
            END IF;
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

REVOKE ALL ON FUNCTION public.update_hod_course_guarded(uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_hod_course_guarded(uuid,uuid,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.apply_course_allocation(uuid,uuid,integer,smallint,jsonb,jsonb,jsonb,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_course_allocation(uuid,uuid,integer,smallint,jsonb,jsonb,jsonb,uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
