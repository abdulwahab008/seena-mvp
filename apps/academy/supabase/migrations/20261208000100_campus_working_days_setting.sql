-- campus.working_days (ISO: 1 = Monday … 7 = Sunday) already drives timetable autofill, but nothing
-- could change it: every school was stuck on Monday–Saturday. Schools now pick their own days.

create or replace function public.set_campus_working_days(p_campus_id uuid, p_days smallint[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_days smallint[];
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if app.auth_role() not in ('super_admin', 'owner') and not (p_campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not exists (select 1 from public.campus where id = p_campus_id and tenant_id = app.auth_tenant_id()) then
    raise exception 'CAMPUS_NOT_FOUND' using errcode = 'P0002';
  end if;

  select array_agg(distinct d order by d) into v_days from unnest(p_days) d;
  if v_days is null or exists (select 1 from unnest(v_days) d where d is null or d not between 1 and 7) then
    raise exception 'WORKING_DAYS_INVALID' using errcode = '23514';
  end if;

  update public.campus set working_days = v_days where id = p_campus_id;
end;
$$;

revoke execute on function public.set_campus_working_days(uuid, smallint[]) from public, anon;
grant execute on function public.set_campus_working_days(uuid, smallint[]) to authenticated;
