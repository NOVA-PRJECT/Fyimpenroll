-- Upgrade the existing assessment tables. Register numbers are distinct from CAP applications.
begin;
alter table public.students add column if not exists register_number text;
alter table public.assessment_components add column revision integer not null default 0;

create function public.save_assessment_book(p_actor uuid, p_course uuid, p_delivery uuid, p_input jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  a record;
  versions jsonb;
  expected jsonb;
  kept uuid[];
  removed uuid[];
  changes jsonb := p_input->'marks';
  result jsonb;
begin
  perform pg_advisory_xact_lock(76102622134917::bigint);
  select d.* into a from public.current_teacher_course_assignments d
    join public.faculty f on f.id = d.teacher_id and f.role = 'teacher'
    where d.id = p_delivery and d.teacher_id = p_actor and d.course_id = p_course;
  if not found then
    raise exception 'Invalid teacher assignment' using errcode = 'P4030';
  end if;

  select coalesce(jsonb_object_agg(id,revision),'{}') into versions
    from public.assessment_components where course_id = p_course and campus_id = a.campus_id
      and academic_year = a.academic_year and semester = a.semester and term_version = a.term_version;
  select coalesce(jsonb_object_agg(id,revision) filter(where revision is not null),'{}'),
    coalesce(array_agg(id) filter(where not deleted),'{}'),
    coalesce(array_agg(id) filter(where deleted),'{}')
    into expected, kept, removed
    from jsonb_to_recordset(p_input->'components') c(id uuid,revision integer,deleted boolean);
  if versions is distinct from expected then
    raise exception 'Assessment changed' using errcode = 'P4090';
  end if;
  if exists (select from unnest(removed) id where not (versions ? id::text)) then
    raise exception 'Unknown component' using errcode = '22023';
  end if;

  delete from public.assessment_components where id = any(removed);
  -- Free existing names first so one save can exchange two component names.
  update public.assessment_components c set name = gen_random_uuid()::text
    from jsonb_to_recordset(p_input->'components') v(id uuid,name text)
    where c.id = v.id and versions ? c.id::text and c.name <> v.name;
  update public.assessment_components c set name = v.name, type = v.type,
    maximum_marks = v.maximum_marks, revision = c.revision + 1
    from jsonb_to_recordset(p_input->'components') v(id uuid,name text,type text,maximum_marks numeric)
    where c.id = v.id and versions ? c.id::text and (
      (c.name,c.type,c.maximum_marks) is distinct from (v.name,v.type,v.maximum_marks)
      or c.id in (select component_id from jsonb_to_recordset(changes) m(component_id uuid))
    );
  insert into public.assessment_components(id,course_id,campus_id,academic_year,semester,term_version,name,type,maximum_marks)
    select v.id,p_course,a.campus_id,a.academic_year,a.semester,a.term_version,v.name,v.type,v.maximum_marks
    from jsonb_to_recordset(p_input->'components') v(id uuid,name text,type text,maximum_marks numeric)
    where not (versions ? v.id::text);

  if (select count(*) from jsonb_to_recordset(changes) m(student_id uuid, component_id uuid)
      join public.students s on s.id = m.student_id and s.campus_id = a.campus_id and s.current_semester = a.semester
      join public.current_student_registrations r on r.student_id = s.id and r.campus_id = a.campus_id
        and r.academic_year = a.academic_year and r.semester = a.semester
      where m.component_id = any(kept) and p_course = any(array[r.slot_1_course_id,r.slot_2_course_id,
        r.slot_3_course_id,r.slot_4_course_id,r.slot_5_course_id,r.slot_6_course_id,r.slot_7_course_id,r.slot_8_course_id]))
      <> jsonb_array_length(changes) then
    raise exception 'Roster changed' using errcode = 'P4090';
  end if;
  delete from public.assessment_marks m using jsonb_to_recordset(changes)
    v(student_id uuid,component_id uuid,marks_obtained numeric)
    where m.student_id = v.student_id and m.component_id = v.component_id and v.marks_obtained is null;
  insert into public.assessment_marks(component_id,course_id,student_id,marks_obtained)
    select component_id,p_course,student_id,marks_obtained from jsonb_to_recordset(changes)
      v(student_id uuid,component_id uuid,marks_obtained numeric) where marks_obtained is not null
    on conflict (component_id,student_id) do update set marks_obtained = excluded.marks_obtained;

  if exists(select from public.assessment_marks m join public.assessment_components c on c.id = m.component_id
      where c.id = any(kept) and m.marks_obtained > c.maximum_marks) then
    raise exception 'A saved mark exceeds the new maximum' using errcode = '23514';
  end if;
  select coalesce(jsonb_object_agg(id,revision),'{}') into result from public.assessment_components where id = any(kept);
  return jsonb_build_object('revisions',result,'saved',jsonb_array_length(changes));
end;
$$;
revoke all on function public.save_assessment_book(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.save_assessment_book(uuid,uuid,uuid,jsonb) to service_role;
commit;
