-- Managing a staff member from one place: edit their details, change their role (with or without a login),
-- change their sign-in username, and delete a record that was added by mistake. Suspending a login and
-- resetting a password already exist (set_user_account_active, the reset action).

create or replace function app.fn_assert_staff_manager(p_staff_id uuid, p_roles text[])
returns public.staff
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_staff public.staff;
begin
  if app.auth_role() is null or not (app.auth_role() = any (p_roles)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_staff from public.staff where id = p_staff_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'STAFF_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner') and not (v_staff.campus_id = any (app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return v_staff;
end;
$$;
revoke execute on function app.fn_assert_staff_manager(uuid, text[]) from public, anon;
grant execute on function app.fn_assert_staff_manager(uuid, text[]) to authenticated;

-- Everything on the record except the CNIC, which is how people are matched and kept unique.
create or replace function public.update_staff_details(
  p_staff_id uuid, p_full_name text, p_full_name_ur text, p_gender public.gender, p_dob date, p_doj date,
  p_contract_type text, p_designation_id uuid, p_department_id uuid,
  p_mobile text, p_alt_mobile text, p_address text, p_emergency_contact text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_staff public.staff := app.fn_assert_staff_manager(p_staff_id, array['super_admin', 'owner', 'principal', 'hr_manager']);
begin
  if nullif(trim(coalesce(p_full_name, '')), '') is null then
    raise exception 'NAME_REQUIRED' using errcode = '22023';
  end if;
  if p_contract_type not in ('permanent', 'contractual', 'visiting') then
    raise exception 'CONTRACT_TYPE_INVALID' using errcode = '22023';
  end if;
  if p_designation_id is not null and not exists (select 1 from public.designation where id = p_designation_id and tenant_id = v_staff.tenant_id) then
    raise exception 'DESIGNATION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_department_id is not null and not exists (select 1 from public.department where id = p_department_id and tenant_id = v_staff.tenant_id) then
    raise exception 'DEPARTMENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  update public.staff
     set full_name = trim(p_full_name), full_name_ur = nullif(trim(coalesce(p_full_name_ur, '')), ''), gender = p_gender,
         dob = p_dob, doj = coalesce(p_doj, doj), contract_type = p_contract_type,
         designation_id = p_designation_id, department_id = p_department_id
   where id = p_staff_id;

  insert into public.staff_private_contact (staff_id, mobile, alt_mobile, address, emergency_contact)
  values (p_staff_id, nullif(trim(coalesce(p_mobile, '')), ''), nullif(trim(coalesce(p_alt_mobile, '')), ''),
          nullif(trim(coalesce(p_address, '')), ''), nullif(trim(coalesce(p_emergency_contact, '')), ''))
  on conflict (staff_id) do update set
    mobile = excluded.mobile, alt_mobile = excluded.alt_mobile, address = excluded.address,
    emergency_contact = excluded.emergency_contact, updated_at = now();
end;
$$;
revoke execute on function public.update_staff_details(uuid, text, text, public.gender, date, date, text, uuid, uuid, text, text, text, text) from public, anon;
grant execute on function public.update_staff_details(uuid, text, text, public.gender, date, date, text, uuid, uuid, text, text, text, text) to authenticated;

-- One way to change a role: for someone who signs in, their login's role changes too (with the same rule
-- as User Accounts on who may grant what); for someone who does not yet, the role their login will get.
create or replace function public.set_staff_role(p_staff_id uuid, p_role public.app_role)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_staff public.staff := app.fn_assert_staff_manager(p_staff_id, array['super_admin', 'owner', 'principal', 'hr_manager']);
begin
  if p_role::text in ('parent', 'student') then
    raise exception 'ROLE_INVALID' using errcode = '22023';
  end if;
  if v_staff.user_id is not null then
    perform public.set_user_account_role(v_staff.user_id, p_role);
  end if;
  update public.staff set login_role = p_role where id = p_staff_id;
end;
$$;
revoke execute on function public.set_staff_role(uuid, public.app_role) from public, anon;
grant execute on function public.set_staff_role(uuid, public.app_role) to authenticated;

-- A new sign-in username for a username login. Returns the login and its new hidden address; the app
-- changes the address in Supabase Auth, and calls this again with the old username if that fails.
create or replace function public.set_staff_username(p_staff_id uuid, p_username text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_staff    public.staff := app.fn_assert_staff_manager(p_staff_id, array['super_admin', 'owner', 'principal']);
  v_username text := lower(trim(coalesce(p_username, '')));
  v_old      text;
  v_slug     text;
begin
  if v_staff.user_id is null then
    raise exception 'NO_LOGIN' using errcode = 'P0002';
  end if;
  select username::text into v_old from public.app_user where user_id = v_staff.user_id;
  if v_old is null then
    raise exception 'EMAIL_LOGIN' using errcode = '22023', hint = 'This person signs in with an email address.';
  end if;
  if v_username !~ '^[a-z0-9][a-z0-9._-]{2,31}$' then
    raise exception 'USERNAME_INVALID' using errcode = '22023';
  end if;
  if v_username <> v_old and exists (select 1 from public.app_user where tenant_id = v_staff.tenant_id and username = v_username::public.citext) then
    raise exception 'USERNAME_TAKEN' using errcode = '23505';
  end if;
  update public.app_user set username = v_username where user_id = v_staff.user_id;
  select slug into v_slug from public.tenant where id = v_staff.tenant_id;
  return jsonb_build_object('user_id', v_staff.user_id, 'email', app.fn_username_email(v_username, v_slug), 'old_username', v_old);
end;
$$;
revoke execute on function public.set_staff_username(uuid, text) from public, anon;
grant execute on function public.set_staff_username(uuid, text) to authenticated;

-- Rows that refer to p_id through a foreign key on p_table, outside the tables listed in p_ignore.
create or replace function app.fn_referencing_tables(p_table regclass, p_id uuid, p_ignore text[])
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_fk    record;
  v_found boolean;
  v_used  text[] := '{}';
begin
  for v_fk in
    select c.conrelid::regclass::text as tbl, a.attname as col
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.confrelid = p_table and c.contype = 'f' and array_length(c.conkey, 1) = 1
  loop
    continue when replace(v_fk.tbl, 'public.', '') = any (p_ignore);
    execute format('select exists (select 1 from %s where %I = $1)', v_fk.tbl, v_fk.col) into v_found using p_id;
    if v_found then
      v_used := v_used || replace(v_fk.tbl, 'public.', '');
    end if;
  end loop;
  return v_used;
end;
$$;
revoke execute on function app.fn_referencing_tables(regclass, uuid, text[]) from public, anon, authenticated;

-- A record added by mistake (a template example row, a duplicate) is removed with its login, but only
-- while nothing has been recorded against either: anyone with attendance, salary, classes or documents
-- leaves through the exit process instead, so their history stays. Returns the login to remove from Auth.
create or replace function public.delete_staff_added_by_mistake(p_staff_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_staff public.staff := app.fn_assert_staff_manager(p_staff_id, array['super_admin', 'owner', 'hr_manager']);
  v_used  text[];
begin
  v_used := app.fn_referencing_tables('public.staff'::regclass, p_staff_id,
    array['staff_campus', 'staff_private_contact', 'employee_salary_structure', 'staff_designation_history', 'tenant_invitation', 'staff']);
  if v_staff.user_id is not null then
    v_used := v_used || app.fn_referencing_tables('public.app_user'::regclass, v_staff.user_id,
      array['user_campus', 'user_notification', 'staff', 'tenant_invitation']);
  end if;
  if array_length(v_used, 1) > 0 then
    raise exception 'STAFF_HAS_RECORDS' using errcode = '23503', detail = array_to_string(v_used, ', ');
  end if;

  update public.tenant_invitation set staff_id = null where staff_id = p_staff_id;
  update public.staff set reports_to_staff_id = null where reports_to_staff_id = p_staff_id;
  delete from public.staff where id = p_staff_id;
  if v_staff.user_id is not null then
    delete from public.user_campus where user_id = v_staff.user_id;
    delete from public.user_notification where user_id = v_staff.user_id;
    delete from public.app_user where user_id = v_staff.user_id;
  end if;
  return jsonb_build_object('user_id', v_staff.user_id, 'full_name', v_staff.full_name);
end;
$$;
revoke execute on function public.delete_staff_added_by_mistake(uuid) from public, anon;
grant execute on function public.delete_staff_added_by_mistake(uuid) to authenticated;
