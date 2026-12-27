-- A staff member registered with an email got an invitation, but accepting it never linked
-- the new login to their staff record: the teacher could sign in yet saw none of their own
-- leave, payslips or timetable, and the profile said "not linked". The invitation now remembers
-- the staff record it was issued for (kept when it is re-sent) and acceptance links them.

alter table public.tenant_invitation add column staff_id uuid references public.staff(id) on delete set null;
create index idx_tenant_invitation_staff on public.tenant_invitation (staff_id) where staff_id is not null;

CREATE OR REPLACE FUNCTION public.invite_user(p_email citext, p_role app_role, p_campus_ids uuid[] DEFAULT '{}'::uuid[])
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id uuid := app.auth_tenant_id();
  v_inviter   uuid;
  v_invite_id uuid;
  v_staff_id  uuid;
begin
  if v_tenant_id is null or app.auth_role() not in ('owner', 'principal', 'super_admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  -- A caller may only hand out roles at or below their own (see app.fn_can_grant_role).
  if not app.fn_can_grant_role(app.auth_role(), p_role::text) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'your role cannot grant that role';
  end if;

  select user_id into v_inviter from public.app_user where user_id = (select auth.uid());

  if p_campus_ids <> '{}' and exists (
    select 1 from unnest(p_campus_ids) c(id)
    where not exists (select 1 from public.campus where id = c.id and tenant_id = v_tenant_id)
  ) then
    raise exception 'CAMPUS_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- A new invitation supersedes any prior outstanding (unaccepted) one for
  -- the same email in this tenant, per FR-A07's acceptance criteria.
  select staff_id into v_staff_id from public.tenant_invitation
   where tenant_id = v_tenant_id and email = p_email and accepted_at is null and staff_id is not null
   limit 1;
  delete from public.tenant_invitation
   where tenant_id = v_tenant_id and email = p_email and accepted_at is null;

  insert into public.tenant_invitation (tenant_id, email, app_role, campus_ids, invited_by, staff_id)
  values (v_tenant_id, p_email, p_role, p_campus_ids, v_inviter, v_staff_id)
  returning id into v_invite_id;

  return v_invite_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.register_staff_member(p_campus_id uuid, p_full_name text, p_gender gender, p_id_document_type id_document_type DEFAULT 'cnic'::id_document_type, p_cnic text DEFAULT NULL::text, p_passport_no text DEFAULT NULL::text, p_full_name_ur text DEFAULT NULL::text, p_contract_type text DEFAULT 'permanent'::text, p_dob date DEFAULT NULL::date, p_doj date DEFAULT CURRENT_DATE, p_mobile text DEFAULT NULL::text, p_alt_mobile text DEFAULT NULL::text, p_address text DEFAULT NULL::text, p_emergency_contact text DEFAULT NULL::text, p_role app_role DEFAULT 'subject_teacher'::app_role, p_email citext DEFAULT NULL::citext, p_department_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id        uuid := app.auth_tenant_id();
  v_normalized_cnic  text;
  v_existing_code    text;
  v_employee_code    text;
  v_staff_id         uuid;
  v_invite_id        uuid := null;
  v_user_id          uuid := null;
begin
  if v_tenant_id is null or app.auth_role() not in ('super_admin', 'owner', 'principal', 'hr_manager') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if app.auth_role() not in ('super_admin', 'owner') and not (p_campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if not exists (select 1 from public.campus where id = p_campus_id and tenant_id = v_tenant_id) then
    raise exception 'CAMPUS_NOT_FOUND' using errcode = 'P0002';
  end if;

  if p_department_id is not null then
    if not exists (select 1 from public.department where id = p_department_id and tenant_id = v_tenant_id) then
      raise exception 'DEPARTMENT_NOT_FOUND' using errcode = 'P0002';
    end if;
  end if;

  -- Verify and normalize identification document
  if p_id_document_type = 'cnic' then
    if p_cnic is null or trim(p_cnic) = '' then
      raise exception 'CNIC_REQUIRED' using errcode = '23514';
    end if;
    v_normalized_cnic := app.fn_normalize_pk_id(p_cnic);

    select employee_code into v_existing_code
      from public.staff
     where tenant_id = v_tenant_id and cnic = v_normalized_cnic and employment_status = 'active'
     limit 1;
    if found then
      raise exception 'CNIC_CONFLICT' using errcode = '23505',
        detail = format('A staff member with this CNIC already exists with employee code %s', v_existing_code);
    end if;
  elsif p_passport_no is null or trim(p_passport_no) = '' then
    raise exception 'PASSPORT_REQUIRED' using errcode = '23514';
  end if;

  v_employee_code := app.fn_next_employee_code(p_campus_id);

  -- Insert into staff
  insert into public.staff (
    tenant_id, campus_id, employee_code, id_document_type, cnic, passport_no,
    gender, contract_type, dob, doj, department_id, full_name, full_name_ur
  ) values (
    v_tenant_id, p_campus_id, v_employee_code, p_id_document_type, v_normalized_cnic, p_passport_no,
    p_gender, coalesce(nullif(trim(p_contract_type), ''), 'permanent'), p_dob, coalesce(p_doj, current_date),
    p_department_id, trim(p_full_name), nullif(trim(p_full_name_ur), '')
  )
  returning id into v_staff_id;

  -- Link staff to campus
  insert into public.staff_campus (staff_id, campus_id)
  values (v_staff_id, p_campus_id)
  on conflict do nothing;

  -- Insert private contact details if provided
  if p_mobile is not null or p_address is not null or p_emergency_contact is not null or p_alt_mobile is not null then
    insert into public.staff_private_contact (
      staff_id, mobile, alt_mobile, address, emergency_contact
    ) values (
      v_staff_id,
      nullif(trim(p_mobile), ''),
      nullif(trim(p_alt_mobile), ''),
      nullif(trim(p_address), ''),
      nullif(trim(p_emergency_contact), '')
    )
    on conflict (staff_id) do update set
      mobile = excluded.mobile,
      alt_mobile = excluded.alt_mobile,
      address = excluded.address,
      emergency_contact = excluded.emergency_contact,
      updated_at = now();
  end if;

  -- If email provided, issue portal invitation or link existing account
  if p_email is not null and trim(p_email::text) <> '' then
    -- Check if user already exists in auth.users
    select u.id into v_user_id
      from auth.users u
     where lower(u.email) = lower(trim(p_email::text));

    if v_user_id is not null then
      update public.staff set user_id = v_user_id where id = v_staff_id;
    else
      -- Dispatch invitation
      v_invite_id := public.invite_user(p_email, p_role, array[p_campus_id]);
      update public.tenant_invitation set staff_id = v_staff_id where id = v_invite_id;
    end if;
  end if;

  return jsonb_build_object(
    'staff_id', v_staff_id,
    'employee_code', v_employee_code,
    'full_name', trim(p_full_name),
    'department_id', p_department_id,
    'invitation_id', v_invite_id
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.accept_invitation(p_token text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_invite  record;
  v_uid     uuid := (select auth.uid());
  v_email   public.citext;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED' using errcode = '28000';
  end if;

  select * into v_invite from public.tenant_invitation where token = p_token;
  if not found then
    raise exception 'INVITE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_invite.accepted_at is not null then
    raise exception 'INVITE_ALREADY_USED' using errcode = '55000';
  end if;
  if v_invite.expires_at <= now() then
    raise exception 'INVITE_EXPIRED' using errcode = '55000';
  end if;

  select email into v_email from auth.users where id = v_uid;
  if v_email is distinct from v_invite.email then
    raise exception 'INVITE_EMAIL_MISMATCH' using errcode = '55000';
  end if;

  -- Parents and students are never staff accounts; they come from guardian activation and the
  -- student portal. An invitation for one of those roles is not valid.
  if v_invite.app_role::text in ('parent', 'student') then
    raise exception 'INVITE_ROLE_INVALID' using errcode = '55000';
  end if;

  if exists (select 1 from public.app_user where user_id = v_uid) then
    raise exception 'ALREADY_A_MEMBER' using errcode = '55000';
  end if;

  insert into public.app_user (user_id, tenant_id, app_role, full_name)
  values (v_uid, v_invite.tenant_id, v_invite.app_role,
          coalesce(nullif(btrim((select raw_user_meta_data ->> 'full_name' from auth.users where id = v_uid)), ''), v_email::text, 'New user'));

  if v_invite.campus_ids <> '{}' then
    insert into public.user_campus (user_id, tenant_id, campus_id)
    select v_uid, v_invite.tenant_id, c.id from unnest(v_invite.campus_ids) c(id);
  end if;

  update public.tenant_invitation
     set accepted_at = now(), accepted_user_id = v_uid
   where id = v_invite.id;

  if v_invite.staff_id is not null then
    update public.staff set user_id = v_uid where id = v_invite.staff_id and user_id is null;
  end if;

  return v_invite.tenant_id;
end;
$function$;
