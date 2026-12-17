-- A login for one student, from the student's own page. Until now logins were only issued for a whole
-- campus from a class upward, so a student in Nursery or KG could not have one.
-- The app creates the auth user (it holds the password); this ties it to the student, and only accepts
-- the address that belongs to that student, so no other person's account can be attached.
set lock_timeout = '5s';

create function public.link_student_login(p_student_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student record;
begin
  if app.auth_tenant_id() is null or app.auth_role() not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select s.tenant_id, s.campus_id, s.status into v_student
    from public.student s
   where s.id = p_student_id and s.tenant_id = app.auth_tenant_id() and s.deleted_at is null;
  if not found or (app.auth_role() = 'principal' and not v_student.campus_id = any(coalesce(app.auth_campus_ids(), '{}'))) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_student.status <> 'active' or not exists (
    select 1 from public.enrolment e where e.student_id = p_student_id and e.status = 'active' and e.deleted_at is null
  ) then
    raise exception 'NOT_ENROLLED' using errcode = '22023';
  end if;
  if exists (select 1 from public.student_portal_account a where a.student_id = p_student_id) then
    raise exception 'LOGIN_EXISTS' using errcode = '23505';
  end if;
  if not exists (
    select 1 from auth.users u where u.id = p_user_id and u.email = 'student.' || p_student_id || '@student.seena.local'
  ) then
    raise exception 'ACCOUNT_NOT_LINKABLE' using errcode = '42501';
  end if;

  insert into public.student_portal_account (tenant_id, campus_id, student_id, user_id, status, must_change_password)
  values (v_student.tenant_id, v_student.campus_id, p_student_id, p_user_id, 'active', true);
end;
$$;

revoke execute on function public.link_student_login(uuid, uuid) from public, anon;
grant execute on function public.link_student_login(uuid, uuid) to authenticated;
