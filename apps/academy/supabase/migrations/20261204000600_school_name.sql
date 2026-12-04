-- The owner names their own school. Until now only the platform could change tenant.name (shown in the
-- app) and tenant.legal_name (printed on certificates, report cards and challans), so a school could not
-- fix a typo in its own name. One name sets both; the Urdu name is optional.
create or replace function public.set_school_name(p_name text, p_name_ur text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := nullif(trim(coalesce(p_name, '')), '');
begin
  if app.auth_role() not in ('super_admin', 'owner') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_name is null or length(v_name) > 150 then
    raise exception 'NAME_INVALID' using errcode = '22023';
  end if;
  update public.tenant
     set name = v_name, legal_name = v_name, name_ur = nullif(trim(coalesce(p_name_ur, '')), '')
   where id = app.auth_tenant_id();
end;
$$;
revoke execute on function public.set_school_name(text, text) from public, anon;
grant execute on function public.set_school_name(text, text) to authenticated;
