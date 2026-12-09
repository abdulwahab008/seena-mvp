-- A section's shift and medium can be changed after it is made. A section with lessons in a draft or
-- published timetable keeps its shift: those lessons sit on the old shift's timings.
create function public.set_section_shift_medium(p_section_id uuid, p_shift public.section_shift, p_medium public.section_medium)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_section public.class_section%rowtype;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_section from public.class_section where id = p_section_id and tenant_id = app.auth_tenant_id() for update;
  if not found then
    raise exception 'SECTION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner') and not (v_section.campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_shift <> v_section.shift and exists (
    select 1 from public.timetable_slot s join public.timetable_version v on v.id = s.timetable_version_id
     where s.section_id = p_section_id and v.status in ('DRAFT', 'PUBLISHED')
  ) then
    raise exception 'SECTION_HAS_LESSONS' using errcode = '23514';
  end if;
  update public.class_section set shift = p_shift, medium = p_medium where id = p_section_id;
end;
$$;
revoke all on function public.set_section_shift_medium(uuid, public.section_shift, public.section_medium) from public, anon;
grant execute on function public.set_section_shift_medium(uuid, public.section_shift, public.section_medium) to authenticated;
