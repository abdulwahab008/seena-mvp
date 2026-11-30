-- A guardian saved without a phone or CNIC could never be given one: there was no edit, and
-- linking them again made a second guardian with the same name in the same role. This fills
-- in the missing phone and CNIC of a guardian linked to the student. A guardian who has
-- already signed in to the parent portal keeps their phone, because it is their login.

create or replace function public.fill_guardian_contact(p_student_id uuid, p_guardian_id uuid, p_phone_e164 text default null, p_cnic text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cnic text := case when p_cnic is null then null else app.fn_normalize_pk_id(p_cnic) end;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'admissions_officer') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.student_guardian sg
     where sg.student_id = p_student_id and sg.guardian_id = p_guardian_id
       and sg.tenant_id = app.auth_tenant_id() and sg.to_date is null
  ) then
    raise exception 'GUARDIAN_NOT_LINKED' using errcode = 'P0002';
  end if;

  update public.guardian g
     set phone_e164 = case when g.phone_e164 is null and g.auth_user_id is null then coalesce(p_phone_e164, g.phone_e164) else g.phone_e164 end,
         cnic = coalesce(g.cnic, v_cnic)
   where g.id = p_guardian_id;
end;
$$;

revoke execute on function public.fill_guardian_contact(uuid, uuid, text, text) from public, anon;
grant execute on function public.fill_guardian_contact(uuid, uuid, text, text) to authenticated;
