-- Follow the course offering across changes to its assigned teachers.
create table public.assessment_components (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  campus_id uuid not null references public.campuses(id) on delete cascade,
  academic_year text not null,
  semester integer not null,
  term_version integer not null,
  name text not null check (length(trim(name)) between 1 and 100),
  type text not null check (length(trim(type)) between 1 and 60),
  maximum_marks numeric(8,2) not null check (maximum_marks > 0 and maximum_marks <= 999999.99),
  unique (course_id, campus_id, academic_year, semester, term_version, name),
  unique (id, course_id)
);

create table public.assessment_marks (
  component_id uuid not null,
  course_id uuid not null,
  student_id uuid not null references public.students(id) on delete cascade,
  marks_obtained numeric(8,2) not null check (marks_obtained >= 0),
  primary key (component_id, student_id),
  foreign key (component_id, course_id) references public.assessment_components(id, course_id) on delete cascade
);
create index assessment_marks_student_idx on public.assessment_marks(student_id);

create function public.check_assessment_mark() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.marks_obtained > (select maximum_marks from public.assessment_components where id = new.component_id) then
    raise exception 'Mark exceeds component maximum' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger assessment_mark_limit before insert or update on public.assessment_marks
for each row execute function public.check_assessment_mark();

alter table public.assessment_components enable row level security;
alter table public.assessment_marks enable row level security;
revoke all on public.assessment_components, public.assessment_marks from public, anon, authenticated, service_role;
revoke all on function public.check_assessment_mark() from public, anon, authenticated;
grant select on public.assessment_components, public.assessment_marks to service_role;

-- Serialize with FYIMP assignment, enrollment and term changes before checking authority.
create function public.write_assessment(p_actor uuid, p_course uuid, p_delivery uuid, p_input jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  a record;
  c public.assessment_components;
  affected integer;
begin
  perform pg_advisory_xact_lock(76102622134917::bigint);
  select d.* into a from public.current_teacher_course_assignments d
    join public.faculty f on f.id = d.teacher_id and f.role = 'teacher'
    where d.id = p_delivery and d.teacher_id = p_actor and d.course_id = p_course;
  if not found then
    raise exception 'Invalid teacher assignment' using errcode = 'P4030';
  end if;
  if p_input->>'action' = 'create' then
    insert into public.assessment_components(course_id,campus_id,academic_year,semester,term_version,name,type,maximum_marks)
      values(p_course,a.campus_id,a.academic_year,a.semester,a.term_version,
        p_input->>'name',p_input->>'type',(p_input->>'maximum_marks')::numeric)
      returning * into c;
    return jsonb_build_object('component', jsonb_build_object('id',c.id,'name',c.name,'type',c.type,'maximum_marks',c.maximum_marks));
  end if;
  if p_input->>'action' is distinct from 'save' then
    raise exception 'Unknown assessment operation' using errcode = '22023';
  end if;
  select * into c from public.assessment_components
    where id = (p_input->>'component_id')::uuid and course_id = p_course and campus_id = a.campus_id
      and academic_year = a.academic_year and semester = a.semester and term_version = a.term_version;
  if not found then
    raise exception 'Unknown component' using errcode = '22023';
  end if;
  insert into public.assessment_marks(component_id,course_id,student_id,marks_obtained)
    select c.id,p_course,m.student_id,m.marks_obtained
    from jsonb_to_recordset(p_input->'marks') m(student_id uuid,marks_obtained numeric)
    join public.students s on s.id = m.student_id and s.campus_id = a.campus_id and s.current_semester = a.semester
    join public.current_student_registrations r on r.student_id = s.id and r.campus_id = a.campus_id
      and r.academic_year = a.academic_year and r.semester = a.semester
    where p_course = any(array[r.slot_1_course_id,r.slot_2_course_id,r.slot_3_course_id,r.slot_4_course_id,
      r.slot_5_course_id,r.slot_6_course_id,r.slot_7_course_id,r.slot_8_course_id])
    on conflict (component_id,student_id) do update set marks_obtained = excluded.marks_obtained;
  get diagnostics affected = row_count;
  if affected = 0 or affected <> jsonb_array_length(p_input->'marks') then
    raise exception 'Roster changed' using errcode = 'P4090';
  end if;
  return jsonb_build_object('saved',affected);
end;
$$;
revoke all on function public.write_assessment(uuid,uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.write_assessment(uuid,uuid,uuid,jsonb) to service_role;
