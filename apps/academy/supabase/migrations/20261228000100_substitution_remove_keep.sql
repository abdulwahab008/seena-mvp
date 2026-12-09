-- A cover can be removed, and one flagged for review after a cancelled leave can be kept as it is.
create function public.set_substitution_outcome(p_id uuid, p_keep boolean)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_campus uuid;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select campus_id into v_campus from public.timetable_substitution where id = p_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'SUBSTITUTION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner') and not (v_campus = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_keep then
    update public.timetable_substitution set status = 'active' where id = p_id;
  else
    delete from public.timetable_substitution where id = p_id;
  end if;
end;
$$;
revoke all on function public.set_substitution_outcome(uuid, boolean) from public, anon;
grant execute on function public.set_substitution_outcome(uuid, boolean) to authenticated;
