-- A section's seat capacity was fixed at creation: nothing could change it afterwards. The same people who create a
-- section (owner, principal on their campus) can now set it, between 1 and 200 and never below the students already
-- enrolled in it.

create or replace function public.set_section_capacity(p_section_id uuid, p_capacity int)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_section  public.class_section%rowtype;
  v_enrolled int;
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

  if p_capacity is null or p_capacity < 1 or p_capacity > 200 then
    raise exception 'CAPACITY_OUT_OF_RANGE' using errcode = '23514';
  end if;

  select count(*)::int into v_enrolled from public.enrolment
   where section_id = p_section_id and status = 'active' and deleted_at is null;
  if p_capacity < v_enrolled then
    raise exception 'CAPACITY_BELOW_ENROLMENT' using errcode = '23514', detail = format('enrolled=%s', v_enrolled);
  end if;

  update public.class_section set capacity = p_capacity where id = p_section_id;
end;
$$;

revoke execute on function public.set_section_capacity(uuid, int) from public, anon;
grant execute on function public.set_section_capacity(uuid, int) to authenticated;
