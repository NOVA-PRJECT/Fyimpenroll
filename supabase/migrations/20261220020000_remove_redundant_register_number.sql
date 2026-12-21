-- Only the original batch mark book rollout added this redundant column.
do $$
begin
  set local lock_timeout = '5s';
  lock table public.students in access exclusive mode;
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'students'
               and column_name = 'cap_application_number')
     and exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'students'
               and column_name = 'register_number') then
    if exists (select 1 from public.students where register_number is not null) then
      raise exception 'Cleanup stopped because students.register_number contains data';
    end if;
    alter table public.students drop column register_number restrict;
  end if;
end $$;
