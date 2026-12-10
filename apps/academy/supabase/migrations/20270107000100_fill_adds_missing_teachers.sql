-- "Fill all classes" also gives a teacher to lessons placed before one was assigned to the subject.
-- A lesson whose teacher is busy that period (or off that day) stays without one.
create or replace function public.fill_missing_teachers(p_version_id uuid, p_section_id uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_added int := 0;
  t record;
begin
  for t in
    select s.id, s.weekday, s.period_no, s.subject_id, s.room_id, s.elective_bucket, s.parallel_group_id, s.note, d.staff_id
      from public.timetable_slot s
      join public.timetable_version v on v.id = s.timetable_version_id and v.tenant_id = app.auth_tenant_id() and v.status = 'DRAFT'
      cross join lateral public.prefill_slot_defaults(s.section_id, s.subject_id) d
     where s.timetable_version_id = p_version_id and s.section_id = p_section_id
       and s.staff_id is null and d.staff_id is not null
       and not exists (select 1 from public.staff st
                        where st.user_id = d.staff_id and st.teaching_days is not null and not (s.weekday = any(st.teaching_days)))
  loop
    begin
      perform public.upsert_timetable_slot(p_version_id, p_section_id, t.weekday, t.period_no, t.subject_id, t.staff_id,
                                           t.room_id, t.elective_bucket, t.parallel_group_id, t.note);
      v_added := v_added + 1;
    exception
      when sqlstate '23514' then null; -- the teacher is busy this period
    end;
  end loop;
  return v_added;
end;
$$;
revoke execute on function public.fill_missing_teachers(uuid, uuid) from public, anon;
grant execute on function public.fill_missing_teachers(uuid, uuid) to authenticated;
