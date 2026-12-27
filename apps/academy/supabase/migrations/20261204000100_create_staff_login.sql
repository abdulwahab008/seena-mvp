-- A staff member can be given a username and temporary password instead of an email invitation: many
-- teachers have no email they check. The app creates the auth user (it needs the service role), and this
-- function turns it into the staff member's login: same checks as create_user_account(), with the role,
-- name and campus taken from the staff record, then the record is linked to it.
create or replace function public.create_staff_login(p_staff_id uuid, p_user_id uuid, p_username text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_staff record;
begin
  if app.auth_role() not in ('owner', 'principal', 'super_admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select id, full_name, campus_id, user_id, login_role into v_staff
    from public.staff where id = p_staff_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'STAFF_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_staff.user_id is not null then
    raise exception 'STAFF_ALREADY_HAS_LOGIN' using errcode = '23505';
  end if;
  if v_staff.login_role is null then
    raise exception 'ROLE_NOT_SET' using errcode = '22023';
  end if;
  if p_username is null then
    raise exception 'USERNAME_INVALID' using errcode = '22023';
  end if;

  -- Checks who may grant the role on that campus, that the auth user is new and unused, and that its
  -- hidden address matches the username.
  perform public.create_user_account(p_user_id, v_staff.full_name, v_staff.login_role, array[v_staff.campus_id], p_username);
  update public.staff set user_id = p_user_id where id = p_staff_id;
end;
$$;
revoke execute on function public.create_staff_login(uuid, uuid, text) from public, anon;
grant execute on function public.create_staff_login(uuid, uuid, text) to authenticated;
