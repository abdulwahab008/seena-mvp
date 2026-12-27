-- Rename a section, and delete one that was made by mistake.
--
-- Delete is only for a section that has never had a student: 26 tables cascade from
-- class_section (attendance, marks, timetable ...), so removing a section that was ever used
-- would silently take its history with it. The remaining foreign keys without a cascade turn
-- any other use into SECTION_IN_USE rather than a raw error.

create or replace function public.rename_section(p_section_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_section public.class_section%rowtype;
  v_name    text := upper(btrim(coalesce(p_name, '')));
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

  if v_name = '' or length(v_name) > 10 then
    raise exception 'SECTION_NAME_INVALID' using errcode = '22023';
  end if;
  if v_name = v_section.name then
    return;
  end if;

  begin
    update public.class_section set name = v_name where id = p_section_id;
  exception
    when unique_violation then
      raise exception 'SECTION_NAME_DUPLICATE' using errcode = '23505';
  end;
end;
$$;
revoke execute on function public.rename_section(uuid, text) from public, anon;
grant execute on function public.rename_section(uuid, text) to authenticated;

create or replace function public.delete_section(p_section_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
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

  if exists (select 1 from public.enrolment where section_id = p_section_id) then
    raise exception 'SECTION_HAS_STUDENTS' using errcode = '23503';
  end if;

  begin
    delete from public.class_section where id = p_section_id;
  exception
    when foreign_key_violation then
      raise exception 'SECTION_IN_USE' using errcode = '23503';
  end;
end;
$$;
revoke execute on function public.delete_section(uuid) from public, anon;
grant execute on function public.delete_section(uuid) to authenticated;
