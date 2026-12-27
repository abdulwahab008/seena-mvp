-- Each staff record remembers the role their login has, or will have. The role chosen when someone
-- was registered was only used if an email was given at the same time, so a teacher and an accountant
-- registered without one looked the same: the Teachers page listed both and offered "Subject Teacher".
--
-- login_role is set at registration and import, kept in step when a login invitation is sent, and
-- filled in below from the logins and invitations that already exist.

alter table public.staff add column if not exists login_role public.app_role;
-- staff is read column by column (CNIC and date of birth stay private); this one is not sensitive.
grant select (login_role) on public.staff to authenticated;

update public.staff s set login_role = u.app_role
  from public.app_user u
 where u.user_id = s.user_id and s.login_role is null;
update public.staff s set login_role = i.app_role
  from public.tenant_invitation i
 where i.staff_id = s.id and i.accepted_at is null and s.login_role is null;

-- Registration keeps its checks; the wrapper only records the role on the new record.
alter function public.register_staff_member(uuid, text, public.gender, public.id_document_type, text, text, text, text, date, date, text, text, text, text, public.app_role, public.citext, uuid)
  rename to register_staff_member_base;
revoke execute on function public.register_staff_member_base(uuid, text, public.gender, public.id_document_type, text, text, text, text, date, date, text, text, text, text, public.app_role, public.citext, uuid)
  from public, anon, authenticated;

create function public.register_staff_member(
  p_campus_id uuid, p_full_name text, p_gender public.gender, p_id_document_type public.id_document_type default 'cnic',
  p_cnic text default null, p_passport_no text default null, p_full_name_ur text default null, p_contract_type text default 'permanent',
  p_dob date default null, p_doj date default current_date, p_mobile text default null, p_alt_mobile text default null,
  p_address text default null, p_emergency_contact text default null, p_role public.app_role default 'subject_teacher',
  p_email public.citext default null, p_department_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  v_result := public.register_staff_member_base(
    p_campus_id, p_full_name, p_gender, p_id_document_type, p_cnic, p_passport_no, p_full_name_ur, p_contract_type,
    p_dob, p_doj, p_mobile, p_alt_mobile, p_address, p_emergency_contact, p_role, p_email, p_department_id
  );
  update public.staff set login_role = p_role where id = (v_result ->> 'staff_id')::uuid;
  return v_result;
end;
$$;
revoke execute on function public.register_staff_member(uuid, text, public.gender, public.id_document_type, text, text, text, text, date, date, text, text, text, text, public.app_role, public.citext, uuid) from public, anon;
grant execute on function public.register_staff_member(uuid, text, public.gender, public.id_document_type, text, text, text, text, date, date, text, text, text, text, public.app_role, public.citext, uuid) to authenticated;

-- Setting the role of someone who has no login yet (staff registered before this column existed).
create or replace function public.set_staff_login_role(p_staff_id uuid, p_role public.app_role)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'hr_manager') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_role::text in ('parent', 'student') then
    raise exception 'ROLE_INVALID' using errcode = '22023';
  end if;
  update public.staff set login_role = p_role
   where id = p_staff_id and tenant_id = app.auth_tenant_id() and user_id is null;
  if not found then
    raise exception 'STAFF_NOT_FOUND' using errcode = 'P0002';
  end if;
end;
$$;
revoke execute on function public.set_staff_login_role(uuid, public.app_role) from public, anon;
grant execute on function public.set_staff_login_role(uuid, public.app_role) to authenticated;

-- A login invitation for a record also records the role it was sent with.
create or replace function public.invite_staff_login(p_staff_id uuid, p_email public.citext, p_role public.app_role)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_staff     record;
  v_invite_id uuid;
begin
  if app.auth_role() not in ('owner', 'principal', 'super_admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select id, campus_id, user_id into v_staff from public.staff where id = p_staff_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'STAFF_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_staff.user_id is not null then
    raise exception 'STAFF_ALREADY_HAS_LOGIN' using errcode = '23505';
  end if;
  -- invite_user checks who may invite and which roles they may grant.
  v_invite_id := public.invite_user(p_email, p_role, array[v_staff.campus_id]);
  update public.tenant_invitation set staff_id = p_staff_id where id = v_invite_id;
  update public.staff set login_role = p_role where id = p_staff_id;
  return v_invite_id;
end;
$$;

-- The join screen shows the name already on the staff record, so a teacher does not retype it.
create or replace function public.invitation_staff_name(p_token text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select s.full_name
    from public.tenant_invitation i
    join public.staff s on s.id = i.staff_id
   where i.token = p_token and i.accepted_at is null and i.expires_at > now();
$$;
revoke execute on function public.invitation_staff_name(text) from public, anon, authenticated;
grant execute on function public.invitation_staff_name(text) to service_role;
