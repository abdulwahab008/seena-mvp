-- Clears a draft timetable's lessons in one go: one class (p_section_id), or every class when it is null,
-- so a principal can empty a class or refill the whole timetable without clearing period by period.
create function public.clear_section_timetable(p_version_id uuid, p_section_id uuid default null)
returns int
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_campus_id uuid;
  v_status    public.timetable_version_status;
  v_count     int;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'exam_controller') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select campus_id, status into v_campus_id, v_status
    from public.timetable_version where id = p_version_id and tenant_id = app.auth_tenant_id();
  if v_campus_id is null then
    raise exception 'VERSION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner') and not (v_campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_status <> 'DRAFT' then
    raise exception 'VERSION_IMMUTABLE' using errcode = '55000';
  end if;

  delete from public.timetable_room_capacity_warning w
   where w.timetable_version_id = p_version_id
     and exists (select 1 from public.timetable_slot s
                  where s.timetable_version_id = p_version_id and s.room_id = w.room_id
                    and s.weekday = w.weekday and s.period_no = w.period_no
                    and (p_section_id is null or s.section_id = p_section_id));
  delete from public.timetable_slot
   where timetable_version_id = p_version_id and (p_section_id is null or section_id = p_section_id);
  get diagnostics v_count = row_count;
  delete from public.timetable_parallel_group
   where timetable_version_id = p_version_id and (p_section_id is null or section_id = p_section_id);
  return v_count;
end;
$$;
revoke all on function public.clear_section_timetable(uuid, uuid) from public, anon;
grant execute on function public.clear_section_timetable(uuid, uuid) to authenticated;
